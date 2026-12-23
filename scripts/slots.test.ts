// Slot identity: the blue/green pointer resolves the supervisor's state dir.
// Temp dirs under /tmp/opencode and scratch ports; nothing live is touched.

import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { supervisorDir } from "../server/src/pidfile";
import {
  ACTIVE_POINTER,
  activeStateDir,
  otherSlot,
  readActiveSlot,
  slotDir,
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
