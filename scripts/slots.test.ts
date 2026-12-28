// Slot identity: the blue/green pointer resolves the supervisor's state dir.
// Temp dirs under /tmp/opencode and scratch ports; nothing live is touched.

import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  readPidfile,
  supervisorDir,
  writePidfile,
} from "../server/src/pidfile";
import {
  ACTIVE_POINTER,
  activeStateDir,
  otherSlot,
  readActiveSlot,
  slotDir,
  slotsRoot,
  writeActiveSlot,
} from "../server/src/slots";

const repoRoot = join(import.meta.dir, "..");
const TEST_PREFIX = "/tmp/opencode/slots-test-";

function freePort(): number {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("ok") });
  const port = server.port;
  server.stop(true);
  if (port === undefined) throw new Error("Bun.serve did not assign a port.");
  return port;
}

async function deadPid(): Promise<number> {
  const child = Bun.spawn({ cmd: ["true"], stdout: "ignore", stderr: "ignore" });
  await child.exited;
  return child.pid;
}

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(TEST_PREFIX);
  if (!dir.startsWith(TEST_PREFIX)) {
    throw new Error(`Refusing to use "${dir}" as a test dir.`);
  }
  return dir;
}

test("legacy root, pointer, malformed pointer, and idempotent resolution", async () => {
  const dir = await tempDir();
  const previous = process.env.SUPERVISOR_DIR;
  process.env.SUPERVISOR_DIR = dir;
  try {
    // No pointer: the root itself is the state dir (pre-slots layout).
    expect(readActiveSlot()).toBeNull();
    expect(activeStateDir()).toBe(dir);
    expect(supervisorDir()).toBe(dir);

    // A pointer moves the state into the slot dir, atomically written.
    await writeActiveSlot("green");
    expect(await readFile(join(dir, ACTIVE_POINTER), "utf8")).toBe("green\n");
    expect(readActiveSlot()).toBe("green");
    expect(activeStateDir()).toBe(slotDir("green"));
    expect(supervisorDir()).toBe(slotDir("green"));

    // Idempotent: a slot dir has no nested pointer, so it resolves to itself.
    expect(activeStateDir(slotDir("green"))).toBe(slotDir("green"));

    // Malformed reads as absent, never as proof of a slot.
    await writeFile(join(dir, ACTIVE_POINTER), "purple\n");
    expect(readActiveSlot()).toBeNull();
    expect(activeStateDir()).toBe(dir);

    // The swap target.
    expect(otherSlot("green")).toBe("blue");
    expect(otherSlot("blue")).toBe("green");
  } finally {
    if (previous === undefined) delete process.env.SUPERVISOR_DIR;
    else process.env.SUPERVISOR_DIR = previous;
    await rm(dir, { recursive: true, force: true });
  }
});

test("unset SUPERVISOR_DIR anchors at the repo data/run regardless of cwd; explicit env still wins verbatim", async () => {
  const dir = await tempDir();
  const previousEnv = process.env.SUPERVISOR_DIR;
  const previousCwd = process.cwd();
  try {
    delete process.env.SUPERVISOR_DIR;
    process.chdir(dir);
    // The default no longer follows the cwd: the same checkout's
    // data/run from anywhere (lock locations unchanged for every
    // correctly-invoked flow, which resolves identically).
    expect(slotsRoot()).toBe(join(repoRoot, "data", "run"));
    // The state dir resolves through the live pointer under that
    // same root (slot name itself is deployment state, not pinned).
    expect(activeStateDir().startsWith(join(repoRoot, "data", "run"))).toBe(true);
    // Explicit env wins verbatim: absolute as-is, relative stays
    // cwd-relative (unchanged semantics for deliberate overrides).
    process.env.SUPERVISOR_DIR = dir;
    expect(slotsRoot()).toBe(dir);
    process.env.SUPERVISOR_DIR = "relative-root";
    expect(slotsRoot()).toBe(join(dir, "relative-root"));
  } finally {
    process.chdir(previousCwd);
    if (previousEnv === undefined) delete process.env.SUPERVISOR_DIR;
    else process.env.SUPERVISOR_DIR = previousEnv;
    await rm(dir, { recursive: true, force: true });
  }
});

test("the supervisor spawns pieces anchored at the repo root, not the invoker cwd", async () => {
  const supervisor = await readFile(
    join(import.meta.dir, "supervisor.ts"),
    "utf8",
  );
  expect(supervisor).toContain("cwd: REPO_ROOT");
  expect(supervisor).not.toContain("cwd: process.cwd()");
  expect(supervisor).toContain('resolve(import.meta.dir, "..")');
});

test("the pointer CLI sets the active slot", async () => {
  const dir = await tempDir();
  const run = (args: string[]) =>
    Bun.spawn({
      cmd: [process.execPath, join(import.meta.dir, "slots.ts"), ...args],
      cwd: repoRoot,
      env: { ...process.env, SUPERVISOR_DIR: dir },
      stdout: "pipe",
      stderr: "pipe",
    });
  try {
    const set = run(["set", "green"]);
    expect(await set.exited).toBe(0);
    expect(await readFile(join(dir, ACTIVE_POINTER), "utf8")).toBe("green\n");

    const status = run(["status"]);
    const out = await new Response(status.stdout).text();
    expect(await status.exited).toBe(0);
    expect(out).toContain(`active: green (state dir ${slotDir("green", dir)})`);

    const bad = run(["set", "purple"]);
    expect(await bad.exited).toBe(2);
    expect(await readFile(join(dir, ACTIVE_POINTER), "utf8")).toBe("green\n");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the supervisor reads the active slot's pidfiles", async () => {
  const dir = await tempDir();
  const bluePid = await deadPid();
  const greenPid = await deadPid();
  const port = freePort();
  try {
    await writeActiveSlot("blue", dir);
    await mkdir(join(dir, "blue"), { recursive: true });
    await mkdir(join(dir, "green"), { recursive: true });
    const record = (pid: number) =>
      JSON.stringify({
        piece: "main",
        pid,
        port,
        startedAt: new Date(0).toISOString(),
      });
    await writeFile(join(dir, "blue", "main.json"), record(bluePid));
    // A different record in the other slot proves which one was read.
    await writeFile(join(dir, "green", "main.json"), record(greenPid));

    const proc = Bun.spawn({
      cmd: [
        process.execPath,
        join(import.meta.dir, "supervisor.ts"),
        "status",
        "--json",
      ],
      cwd: repoRoot,
      env: {
        ...process.env,
        SUPERVISOR_DIR: dir,
        PORT: String(port),
        TERMINAL_PORT: String(freePort()),
        SIDECAR_PORT: String(freePort()),
        TERMINAL_SERVICE_URL: "",
        BRAIN_URL: "",
        OPENCODE_SERVICE_URL: "",
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    const report = JSON.parse(stdout) as {
      pidfiles: string;
      pieces: Array<{ piece: string; pid: number | null }>;
    };
    expect(report.pidfiles).toBe(join(dir, "blue"));
    expect(report.pieces.find((p) => p.piece === "main")?.pid).toBe(bluePid);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// The pointer write runs under the deploy lock: while a deploy (or any
// holder) holds it, `set` waits within its budget and then applies, or
// refuses past the budget without touching the pointer.
test("set queues behind the deploy lock and refuses past its wait budget", async () => {
  const dir = await tempDir();
  const holdingFile = join(dir, "holding");
  const holderScript = join(dir, "holder.ts");
  await writeFile(
    holderScript,
    `
    import { withDeployLock } from ${JSON.stringify(join(repoRoot, "scripts/deploy-lock.ts"))};
    await withDeployLock(async () => {
      await Bun.write(process.env.HOLDING!, "holding");
      await Bun.sleep(Number(process.env.HOLD_MS));
    }, { root: process.env.DEPLOY_ROOT!, waitMs: 30_000 });
    `,
  );
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const spawnHolder = (holdMs: number) => {
    const proc = Bun.spawn({
      cmd: [process.execPath, holderScript],
      cwd: repoRoot,
      env: {
        ...process.env,
        DEPLOY_ROOT: dir,
        HOLDING: holdingFile,
        HOLD_MS: String(holdMs),
      },
      stdout: "ignore",
      stderr: "ignore",
    });
    return proc;
  };
  const waitHolding = async () => {
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      try {
        await readFile(holdingFile, "utf8");
        return true;
      } catch {
        await sleep(50);
      }
    }
    return false;
  };
  const runSet = (waitMs: string) => {
    const proc = Bun.spawn({
      cmd: [process.execPath, join(import.meta.dir, "slots.ts"), "set", "green"],
      cwd: repoRoot,
      env: {
        ...process.env,
        SUPERVISOR_DIR: dir,
        DEPLOY_LOCK_WAIT_MS: waitMs,
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const out = Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
    ]).then(([a, b]) => a + b);
    return { code: proc.exited, out };
  };
  const holder = spawnHolder(60_000);
  let queuedHolder: ReturnType<typeof spawnHolder> | undefined;
  try {
    expect(await waitHolding()).toBe(true);

    // Past its budget, set refuses and the pointer is untouched.
    const refused = runSet("600");
    expect(await refused.code).toBe(1);
    expect(await refused.out).toContain("another deploy is running");
    expect(readActiveSlot(dir)).toBeNull();

    // Within its budget, set queues behind the holder and then applies.
    holder.kill("SIGKILL");
    await holder.exited;
    await rm(holdingFile, { force: true });
    queuedHolder = spawnHolder(1500);
    expect(await waitHolding()).toBe(true);
    const started = Date.now();
    const queued = runSet("10000");
    expect(await queued.code).toBe(0);
    expect(Date.now() - started).toBeGreaterThanOrEqual(1000);
    expect(readActiveSlot(dir)).toBe("green");
    await queuedHolder.exited;

    // Clear obeys the same lock: refused past budget while held, then
    // applies once free — and clearing with no pointer is idempotent.
    await rm(holdingFile, { force: true });
    const clearHolder = spawnHolder(60_000);
    try {
      expect(await waitHolding()).toBe(true);
      const runClear = (waitMs: string) => {
        const proc = Bun.spawn({
          cmd: [process.execPath, join(import.meta.dir, "slots.ts"), "clear"],
          cwd: repoRoot,
          env: {
            ...process.env,
            SUPERVISOR_DIR: dir,
            DEPLOY_LOCK_WAIT_MS: waitMs,
          },
          stdout: "pipe",
          stderr: "pipe",
        });
        const out = Promise.all([
          new Response(proc.stdout).text(),
          new Response(proc.stderr).text(),
        ]).then(([a, b]) => a + b);
        return { code: proc.exited, out };
      };
      const refusedClear = runClear("600");
      expect(await refusedClear.code).toBe(1);
      expect(await refusedClear.out).toContain("another deploy is running");
      expect(readActiveSlot(dir)).toBe("green");
      clearHolder.kill("SIGKILL");
      await clearHolder.exited;
      const cleared = runClear("10000");
      expect(await cleared.code).toBe(0);
      expect(readActiveSlot(dir)).toBeNull();
      expect(await runClear("10000").code).toBe(0);
    } finally {
      clearHolder.kill("SIGKILL");
      await clearHolder.exited.catch(() => {});
    }
  } finally {
    try {
      holder.kill("SIGKILL");
      queuedHolder?.kill("SIGKILL");
    } catch {}
    await rm(dir, { recursive: true, force: true });
  }
}, 120_000);

// Shared services keep their pidfiles at the slots root across flips:
// the terminal (like the front door) must not strand its identity in
// the previously-active slot dir when the pointer moves.
test("terminal and frontdoor pidfiles live at the root; main follows the pointer", async () => {
  const dir = await tempDir();
  const previous = process.env.SUPERVISOR_DIR;
  process.env.SUPERVISOR_DIR = dir;
  try {
    await writeActiveSlot("blue", dir);
    await writePidfile("terminal", 3001);
    await writePidfile("frontdoor", 3080);
    await writePidfile("main", 3010);
    expect(existsSync(join(dir, "terminal.json"))).toBe(true);
    expect(existsSync(join(dir, "frontdoor.json"))).toBe(true);
    expect(existsSync(join(dir, "blue", "main.json"))).toBe(true);
    expect(existsSync(join(dir, "blue", "terminal.json"))).toBe(false);
    expect((await readPidfile("terminal"))?.port).toBe(3001);
    expect((await readPidfile("main"))?.port).toBe(3010);
  } finally {
    if (previous === undefined) delete process.env.SUPERVISOR_DIR;
    else process.env.SUPERVISOR_DIR = previous;
    await rm(dir, { recursive: true, force: true });
  }
});

// Status must not imply the shared terminal is missing from the
// active slot: slot lines list slot-owned main only, and the shared
// root services (terminal, front door) get their own labeled line —
// in both the legacy and flipped layouts.
test("status separates slot-owned main from shared root services", async () => {
  const dir = await tempDir();
  const previous = process.env.SUPERVISOR_DIR;
  process.env.SUPERVISOR_DIR = dir;
  const runStatus = async () => {
    const proc = Bun.spawn({
      cmd: [process.execPath, join(import.meta.dir, "slots.ts"), "status"],
      cwd: repoRoot,
      env: { ...process.env, SUPERVISOR_DIR: dir },
      stdout: "pipe",
      stderr: "pipe",
    });
    const out = await new Response(proc.stdout).text();
    expect(await proc.exited).toBe(0);
    return out.split("\n");
  };
  const line = (lines: string[], prefix: string) =>
    lines.find((l) => l.trim().startsWith(prefix)) ?? "";
  try {
    // Legacy layout: root is the state dir, all pieces listed there.
    await writePidfile("main", 3000);
    await writePidfile("terminal", 3001);
    await writePidfile("frontdoor", 3080);
    const legacy = await runStatus();
    expect(line(legacy, "blue:")).toBe("  blue: main -");
    expect(line(legacy, "root (legacy state dir):")).toContain("main pid");
    expect(line(legacy, "root (legacy state dir):")).toContain("terminal pid");
    expect(line(legacy, "root (legacy state dir):")).toContain("frontdoor pid");

    // Flipped: blue's main sits in blue/, the shared services stay
    // visible on their own root line, and the legacy main is labeled
    // as the rollback copy — terminal is never shown absent.
    await writeActiveSlot("blue", dir);
    await writePidfile("main", 3010);
    const flipped = await runStatus();
    expect(line(flipped, "blue:")).toContain("main pid");
    expect(line(flipped, "blue:")).not.toContain("terminal");
    expect(line(flipped, "green:")).toBe("  green: main -");
    expect(line(flipped, "shared (root):")).toContain("terminal pid");
    expect(line(flipped, "shared (root):")).toContain("frontdoor pid");
    expect(line(flipped, "legacy root (rollback copy):")).toContain("main pid");
    expect(line(flipped, "legacy root (rollback copy):")).not.toContain("terminal");
  } finally {
    if (previous === undefined) delete process.env.SUPERVISOR_DIR;
    else process.env.SUPERVISOR_DIR = previous;
    await rm(dir, { recursive: true, force: true });
  }
});
