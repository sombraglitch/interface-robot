// Read-only status aggregator: composition of existing pieces only.
// Throwaway SUPERVISOR_DIR + scratch health server; the live services
// and data/run are never touched. Asserts the canary token never
// prints and the state dir is byte-identical before/after (the
// read-only proof).

import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  brainModelSource,
  brainUrlDisplay,
  extractNextSliceLines,
  parseDirtyFiles,
} from "./status";
import {
  argvMatchesPieceProgram,
  pidMatchesPieceProgram,
} from "./supervisor-contract";
import { BUILTIN_CAPABILITY_SPECS } from "../client/src/capability-catalog";
import { CONTROL_REGISTRY } from "../client/src/registry";

const repoRoot = join(import.meta.dir, "..");
const TEST_PREFIX = "/tmp/opencode/status-test-";
const CANARY = "CANARY-SECRET-TOKEN-DO-NOT-PRINT";

function freePort(): number {
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("ok") });
  const port = server.port;
  server.stop(true);
  if (port === undefined) throw new Error("Bun.serve did not assign a port.");
  return port;
}

async function snapshotDir(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  async function walk(rel: string): Promise<void> {
    for (const entry of await readdir(join(dir, rel), { withFileTypes: true })) {
      const child = rel ? join(rel, entry.name) : entry.name;
      if (entry.isDirectory()) await walk(child);
      else out[child] = await readFile(join(dir, child), "utf8");
    }
  }
  await walk("");
  return out;
}

test("brainModelSource precedence: process env, then .env, then unset", () => {
  const file = { OPENCODE_BRAIN_MODEL: "opencode/from-file" };
  expect(brainModelSource({}, file)).toEqual({
    model: "opencode/from-file",
    source: ".env",
  });
  expect(
    brainModelSource({ OPENCODE_BRAIN_MODEL: "opencode/from-env" }, file),
  ).toEqual({ model: "opencode/from-env", source: "process-env" });
  expect(brainModelSource({}, {})).toEqual({
    model: undefined,
    source: "unset",
  });
  // Empty strings count as unset on both sides.
  expect(
    brainModelSource({ OPENCODE_BRAIN_MODEL: "" }, { OPENCODE_BRAIN_MODEL: "" }),
  ).toEqual({ model: undefined, source: "unset" });
});

test("brainUrlDisplay shows host:port only, never credentials", () => {
  expect(brainUrlDisplay("http://user:pass@127.0.0.1:49374/api")).toBe(
    "127.0.0.1:49374",
  );
  expect(brainUrlDisplay(undefined)).toBe("unset");
  expect(brainUrlDisplay("not a url")).toBe("unparsable");
});

test("extractNextSliceLines takes the first bounded lines, else falls back", () => {
  const roadmap = [
    "# Roadmap",
    "",
    "## Next slices (2026-12-23 refresh)",
    "",
    "Status words: **implemented** (in main, tested), **partial** (a slice",
    "works, the piece is not finished), **planned** (decided, not built).",
    "",
    "- **Supervisor - partial.**",
  ].join("\n");
  expect(extractNextSliceLines(roadmap)).toEqual([
    "Status words: **implemented** (in main, tested), **partial** (a slice",
    "works, the piece is not finished), **planned** (decided, not built).",
    "- **Supervisor - partial.**",
  ]);
  expect(extractNextSliceLines("# No such section\n")).toEqual([]);
});

test("parseDirtyFiles maps porcelain lines to names", () => {
  expect(parseDirtyFiles(" M src/a.ts\n?? scripts/new.ts\n")).toEqual([
    "src/a.ts",
    "scripts/new.ts",
  ]);
  expect(parseDirtyFiles("")).toEqual([]);
});

test("status CLI composes the report read-only and never prints the token canary", async () => {
  const root = await mkdtemp(TEST_PREFIX);
  if (!root.startsWith(TEST_PREFIX)) {
    throw new Error(`Refusing to use "${root}" as a test dir.`);
  }
  const healthPort = freePort();
  const healthServer = Bun.serve({
    port: healthPort,
    hostname: "127.0.0.1",
    fetch: () => new Response(JSON.stringify({ ok: true })),
  });
  try {
    await mkdir(join(root, "green"), { recursive: true });
    await writeFile(join(root, "active"), "green\n", "utf8");
    await writeFile(
      join(root, "green", "main.json"),
      JSON.stringify({
        piece: "main",
        pid: process.pid,
        port: healthPort,
        startedAt: new Date().toISOString(),
      }),
      "utf8",
    );
    const before = await snapshotDir(root);

    const proc = Bun.spawn({
      cmd: [process.execPath, join(import.meta.dir, "status.ts")],
      cwd: repoRoot,
      env: {
        ...process.env,
        SUPERVISOR_DIR: root,
        OPENCODE_BRAIN_MODEL: "opencode/status-test-model",
        BRAIN_URL: `http://127.0.0.1:${healthPort}`,
        BRAIN_TOKEN: CANARY,
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const out = await new Response(proc.stdout).text();
    const err = await new Response(proc.stderr).text();
    expect(await proc.exited).toBe(0);

    expect(out).toContain("status (read-only)");
    expect(out).toMatch(/git: HEAD [0-9a-f]{40}/);
    expect(out).toContain("slots: active green");
    expect(out).toContain("rollback: blue: no pidfile");
    expect(out).toContain(
      "brain model: opencode/status-test-model (source: process-env)",
    );
    expect(out).toContain(
      `capabilities: ${BUILTIN_CAPABILITY_SPECS.length} descriptors / ${CONTROL_REGISTRY.length} registry controls`,
    );
    expect(out).toContain("roadmap next:");
    // Secrets: the canary token appears nowhere, stdout or stderr.
    expect(out).not.toContain(CANARY);
    expect(err).not.toContain(CANARY);
    expect(out).not.toContain("BRAIN_TOKEN");

    // Read-only proof: the throwaway state dir is byte-identical.
    expect(await snapshotDir(root)).toEqual(before);
  } finally {
    healthServer.stop(true);
    await rm(root, { recursive: true, force: true });
  }
});

test("argvMatchesPieceProgram: exact executable + script argument, never substrings", () => {
  // Genuine spawned forms (verified against the live pieces).
  expect(argvMatchesPieceProgram(["bun", "./server/src/server.ts"], "main")).toBe(true);
  expect(argvMatchesPieceProgram(["bun", "./server/src/terminal-service.ts"], "terminal")).toBe(true);
  expect(
    argvMatchesPieceProgram(["/opt/bun/bin/bun", "./scripts/front-door.ts"], "frontdoor"),
  ).toBe(true);
  expect(argvMatchesPieceProgram(["node", "/abs/path/server.ts"], "main")).toBe(true);
  // False matches: unrelated processes merely mentioning the program.
  expect(argvMatchesPieceProgram(["sleep", "server.ts"], "main")).toBe(false);
  expect(argvMatchesPieceProgram(["grep", "server.ts"], "main")).toBe(false);
  expect(argvMatchesPieceProgram(["bash", "-c", "sleep 30 # server.ts"], "main")).toBe(false);
  expect(argvMatchesPieceProgram(["bun", "-e", "import './server.ts'"], "main")).toBe(false);
  expect(argvMatchesPieceProgram(["bun", "-e", "setTimeout(()=>{},1)", "server.ts"], "main")).toBe(false);
  expect(argvMatchesPieceProgram(["bun", "./server/src/server.ts.bak"], "main")).toBe(false);
  expect(argvMatchesPieceProgram(["bun", "./server/src/not-server.ts"], "main")).toBe(false);
  // Wrong piece, wrong executable, degenerate argv.
  expect(argvMatchesPieceProgram(["bun", "./server/src/server.ts"], "terminal")).toBe(false);
  expect(argvMatchesPieceProgram(["deno", "./server/src/server.ts"], "main")).toBe(false);
  expect(argvMatchesPieceProgram([], "main")).toBe(false);
  expect(argvMatchesPieceProgram(["bun"], "main")).toBe(false);
});

test("pidMatchesPieceProgram rejects live false-match processes", async () => {
  const evalFake = Bun.spawn(
    [process.execPath, "-e", "setTimeout(()=>{},30000)", "server.ts"],
    { stdout: "ignore", stderr: "ignore" },
  );
  const bashFake = Bun.spawn(["bash", "-c", "sleep 30 # server.ts"], {
    stdout: "ignore",
    stderr: "ignore",
  });
  try {
    expect(await pidMatchesPieceProgram(evalFake.pid, "main")).toBe(false);
    expect(await pidMatchesPieceProgram(bashFake.pid, "main")).toBe(false);
  } finally {
    evalFake.kill("SIGKILL");
    bashFake.kill("SIGKILL");
    await evalFake.exited;
    await bashFake.exited;
  }
});

test("pidMatchesPieceProgram: only a genuine main process matches", async () => {
  // This test runner is alive but is not a main piece.
  expect(await pidMatchesPieceProgram(process.pid, "main")).toBe(false);

  // A reused/wrong PID: alive, wrong program.
  const sleeper = Bun.spawn(["sleep", "30"], {
    stdout: "ignore",
    stderr: "ignore",
  });
  // A genuine main-shaped process: a server.ts on a scratch port.
  const port = freePort();
  const dir = await mkdtemp(TEST_PREFIX);
  const genuine = Bun.spawn(
    [process.execPath, "-e", `Bun.serve({port:${port},hostname:"127.0.0.1",fetch:()=>new Response("ok")})`],
    { stdout: "ignore", stderr: "ignore" },
  );
  // The -e argv carries no server.ts; write a real file-shaped process instead.
  genuine.kill("SIGKILL");
  await genuine.exited;
  await writeFile(
    join(dir, "server.ts"),
    `Bun.serve({port:${port},hostname:"127.0.0.1",fetch:()=>new Response("ok")});\n`,
    "utf8",
  );
  const realMain = Bun.spawn([process.execPath, join(dir, "server.ts")], {
    stdout: "ignore",
    stderr: "ignore",
  });
  try {
    expect(await pidMatchesPieceProgram(sleeper.pid, "main")).toBe(false);
    expect(await pidMatchesPieceProgram(realMain.pid, "main")).toBe(true);
  } finally {
    sleeper.kill("SIGKILL");
    realMain.kill("SIGKILL");
    await sleeper.exited;
    await realMain.exited;
    await rm(dir, { recursive: true, force: true });
  }
  // Dead PID: cmdline unreadable → fail closed.
  expect(await pidMatchesPieceProgram(sleeper.pid, "main")).toBe(false);
});

test("rollback identity: a reused pid answering on the port never reads as the rollback copy", async () => {
  const root = await mkdtemp(TEST_PREFIX);
  if (!root.startsWith(TEST_PREFIX)) {
    throw new Error(`Refusing to use "${root}" as a test dir.`);
  }
  const healthPort = freePort();
  const healthServer = Bun.serve({
    port: healthPort,
    hostname: "127.0.0.1",
    fetch: () => new Response(JSON.stringify({ ok: true })),
  });
  const sleeper = Bun.spawn(["sleep", "30"], {
    stdout: "ignore",
    stderr: "ignore",
  });
  const runStatus = async () => {
    const proc = Bun.spawn({
      cmd: [process.execPath, join(import.meta.dir, "status.ts")],
      cwd: repoRoot,
      env: {
        ...process.env,
        SUPERVISOR_DIR: root,
        BRAIN_URL: `http://127.0.0.1:${healthPort}`,
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const out = await new Response(proc.stdout).text();
    await new Response(proc.stderr).text();
    expect(await proc.exited).toBe(0);
    return out;
  };
  try {
    await mkdir(join(root, "green"), { recursive: true });
    await writeFile(join(root, "active"), "blue\n", "utf8");
    // Wrong/reused PID recorded for the rollback slot, with a healthy
    // answer on the recorded port: alive + port-ok must NOT pass.
    await writeFile(
      join(root, "green", "main.json"),
      JSON.stringify({
        piece: "main",
        pid: sleeper.pid,
        port: healthPort,
        startedAt: new Date().toISOString(),
      }),
      "utf8",
    );
    const wrong = await runStatus();
    expect(wrong).toContain(
      `rollback: green: pid ${sleeper.pid} is not a main process (reused/wrong pid)`,
    );
    expect(wrong).not.toMatch(/rollback: green:.* ok$/m);

    // A genuine main-shaped process at the recorded pid/port passes.
    await writeFile(
      join(root, "server.ts"),
      `Bun.serve({port:${healthPort},hostname:"127.0.0.1",fetch:()=>new Response(JSON.stringify({ok:true}))});\n`,
      "utf8",
    );
    // Free the port from the placeholder server first.
    healthServer.stop(true);
    const genuine = Bun.spawn([process.execPath, join(root, "server.ts")], {
      stdout: "ignore",
      stderr: "ignore",
    });
    try {
      for (let i = 0; i < 50; i++) {
        try {
          if ((await fetch(`http://127.0.0.1:${healthPort}/health`)).ok) break;
        } catch {}
        await Bun.sleep(100);
      }
      await writeFile(
        join(root, "green", "main.json"),
        JSON.stringify({
          piece: "main",
          pid: genuine.pid,
          port: healthPort,
          startedAt: new Date().toISOString(),
        }),
        "utf8",
      );
      const right = await runStatus();
      expect(right).toContain(
        `rollback: green: pid ${genuine.pid} port ${healthPort} ok`,
      );
    } finally {
      genuine.kill("SIGKILL");
      await genuine.exited;
    }
  } finally {
    try {
      healthServer.stop(true);
    } catch {}
    sleeper.kill("SIGKILL");
    await sleeper.exited;
    await rm(root, { recursive: true, force: true });
  }
});
