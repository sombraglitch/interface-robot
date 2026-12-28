// Supervisor contract tests: one piece list, one health meaning, one
// report shape.
//
//   bun test scripts/supervisor-contract.test.ts
//
// The integration cases run the read-only status command against a
// throwaway SUPERVISOR_DIR under /tmp/opencode and scratch ports; they never
// touch data/run or the live services.

import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  isSupervisedPiece,
  SUPERVISED_PIECES,
} from "../server/src/pidfile";
import { writeActiveSlot } from "../server/src/slots";
import {
  classifyPiece,
  clearCrashHistory,
  CRASH_POLICY,
  decideCrashRestart,
  decideUnhealthyRestart,
  DEFAULT_UNHEALTHY_POLICY,
  EMPTY_CRASH_HISTORY,
  updateUnhealthySince,
  decidePieceSleep,
  decidePieceSleepWithHysteresis,
  healthFromReach,
  isSleepablePiece,
  piecesOk,
  recordCrashAttempt,
  defaultPortFor,
  sidecarPort,
  SLEEPABLE_PIECES,
  supervisorReportSchema,
  SUPERVISOR_EXIT,
  SUPERVISOR_REPORT_VERSION,
  TERMINAL_SLEEP_POLICY,
  updateIdleSince,
  withSupervisorLock,
  type Health,
  type SleepFacts,
  type SupervisorReport,
} from "./supervisor-contract";
import {
  logSupervisorEvent,
  SUPERVISOR_EVENT_VERSION,
} from "./supervisor-log";

const repoRoot = join(import.meta.dir, "..");
const TEST_PREFIX = "/tmp/opencode/supervisor-test-";

// ---------------------------------------------------------------------------
// Helpers

function freePort(): number {
  const server = Bun.serve({ port: 0, fetch: () => new Response("ok") });
  const port = server.port;
  server.stop(true);
  if (port === undefined) throw new Error("Bun.serve did not assign a port.");
  return port;
}

function listen(port: number) {
  return Bun.serve({
    port,
    hostname: "127.0.0.1",
    fetch: () => Response.json({ ok: true }),
  });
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

interface PidRecord {
  pid: number;
  port: number;
}

async function readPidRecord(dir: string, piece = "terminal"): Promise<PidRecord> {
  return JSON.parse(
    await readFile(join(dir, `${piece}.json`), "utf8"),
  ) as PidRecord;
}

/** Env for a throwaway service: temp SQLite DB and blobs, never data/. */
async function throwawayEnv(dir: string): Promise<Record<string, string>> {
  await mkdir(join(dir, "db"), { recursive: true });
  await mkdir(join(dir, "blobs"), { recursive: true });
  return {
    DATABASE_URL: `file:${join(dir, "db", "app.db")}`,
    BLOB_DIR: join(dir, "blobs"),
  };
}

/** Stop a throwaway service by its recorded PID (numeric, never a pattern
 *  kill), then wait for its port to stop answering. */
async function stopThrowawayService(dir: string, port: number): Promise<void> {
  try {
    process.kill((await readPidRecord(dir)).pid, "SIGTERM");
  } catch {}
  for (let i = 0; i < 60; i++) {
    try {
      await fetch(`http://127.0.0.1:${port}/health`, {
        signal: AbortSignal.timeout(300),
      });
    } catch {
      break;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
}

async function waitForFile(path: string, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      await stat(path);
      return;
    } catch {}
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`timed out waiting for ${path}`);
}

/** A separate process that holds the supervisor lock until killed. */
async function spawnLockHolder(dir: string, marker: string, holdMs: number) {
  const script = join(dir, "lock-holder.ts");
  await writeFile(
    script,
    `import { writeFileSync } from "node:fs";\n` +
      `import { withSupervisorLock } from ${JSON.stringify(join(import.meta.dir, "supervisor-contract.ts"))};\n` +
      `await withSupervisorLock(async () => {\n` +
      `  writeFileSync(process.env.MARKER!, "held");\n` +
      `  await new Promise((r) => setTimeout(r, ${holdMs}));\n` +
      `}, { dir: process.env.LOCK_DIR!, waitMs: 10000 });\n`,
  );
  return Bun.spawn({
    cmd: [process.execPath, script],
    env: { ...process.env, MARKER: marker, LOCK_DIR: dir },
    stdout: "ignore",
    stderr: "ignore",
  });
}

interface Ports {
  app: number;
  terminal: number;
  sidecar: number;
  frontdoor: number;
}

async function runSupervisor(
  args: string[],
  dir: string,
  ports: Ports,
  extraEnv: Record<string, string> = {},
) {
  // Async spawn, not spawnSync: a test listener in this process must stay
  // able to answer while the supervisor child probes it.
  const proc = Bun.spawn({
    cmd: [process.execPath, join(import.meta.dir, "supervisor.ts"), ...args],
    cwd: repoRoot,
    env: {
      ...process.env,
      SUPERVISOR_DIR: dir,
      PORT: String(ports.app),
      TERMINAL_PORT: String(ports.terminal),
      SIDECAR_PORT: String(ports.sidecar),
      FRONT_PORT: String(ports.frontdoor),
      // A throwaway terminal must never delegate to the live one.
      TERMINAL_SERVICE_URL: "",
      // Keep the probe offline and fast: the brain is optional here.
      BRAIN_URL: "",
      OPENCODE_SERVICE_URL: "",
      ...extraEnv,
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { code, stdout, stderr };
}

async function runStatus(dir: string, ports: Ports) {
  const result = await runSupervisor(["status", "--json"], dir, ports);
  return {
    code: result.code,
    stderr: result.stderr,
    json: result.stdout ? JSON.parse(result.stdout) : null,
  };
}

async function runRestart(dir: string, piece: string, ports: Ports) {
  return runSupervisor(["restart", piece], dir, ports, {
    // A restart that gets as far as spawning must run against the
    // throwaway DB, never the live one (the env spreads process.env,
    // which has no DATABASE_URL and would default to data/app.db).
    ...(await throwawayEnv(dir)),
    SUPERVISOR_LOG_DIR: join(dir, "logs"),
  });
}

async function runEnsure(
  dir: string,
  piece: string,
  ports: Ports,
  extraEnv: Record<string, string> = {},
) {
  return runSupervisor(["ensure", piece], dir, ports, {
    SUPERVISOR_LOG_DIR: join(dir, "logs"),
    ...extraEnv,
  });
}

async function runSleep(
  dir: string,
  piece: string,
  ports: Ports,
  extraEnv: Record<string, string> = {},
) {
  return runSupervisor(["sleep", piece], dir, ports, {
    SUPERVISOR_LOG_DIR: join(dir, "logs"),
    ...extraEnv,
  });
}

/** Run the cron tick from a deliberately wrong cwd: the script pins its own. */
async function runSleepTick(
  dir: string,
  ports: Ports,
  extraEnv: Record<string, string> = {},
) {
  const proc = Bun.spawn({
    cmd: [join(repoRoot, "scripts", "sleep-tick.sh")],
    cwd: "/",
    env: {
      ...process.env,
      SUPERVISOR_DIR: dir,
      PORT: String(ports.app),
      TERMINAL_PORT: String(ports.terminal),
      SIDECAR_PORT: String(ports.sidecar),
      FRONT_PORT: String(ports.frontdoor),
      TERMINAL_SERVICE_URL: "",
      BRAIN_URL: "",
      SUPERVISOR_LOG_DIR: join(dir, "logs"),
      ...extraEnv,
    },
    stdout: "ignore",
    stderr: "ignore",
  });
  const code = await proc.exited;
  const log = await readFile(join(dir, "sleep-tick.log"), "utf8").catch(
    () => "",
  );
  return { code, log };
}

function scratchPorts(): Ports {
  return {
    app: freePort(),
    terminal: freePort(),
    sidecar: freePort(),
    frontdoor: freePort(),
  };
}

async function writePid(
  dir: string,
  piece: "main" | "terminal",
  pid: number,
  port: number,
): Promise<void> {
  await writeFile(
    join(dir, `${piece}.json`),
    `${JSON.stringify({ piece, pid, port, startedAt: new Date(0).toISOString() })}\n`,
  );
}

const health = (ok: boolean, reachable = ok): Health => ({
  ok,
  reachable,
  label: ok ? "200" : "down",
});

// ---------------------------------------------------------------------------
// One piece list

test("the piece list is the single source for the type and the guard", () => {
  expect([...SUPERVISED_PIECES]).toEqual(["main", "terminal", "frontdoor"]);
  for (const piece of SUPERVISED_PIECES) {
    expect(isSupervisedPiece(piece)).toBe(true);
  }
  expect(isSupervisedPiece("brain")).toBe(false);
  expect(isSupervisedPiece("")).toBe(false);
});

// ---------------------------------------------------------------------------
// One health meaning

test("health means HTTP 200, not merely an answer", () => {
  expect(healthFromReach({ url: "u", reachable: true, status: 200 })).toEqual({
    ok: true,
    reachable: true,
    label: "200",
  });
  const answered = healthFromReach({ url: "u", reachable: true, status: 500 });
  expect(answered.reachable).toBe(true);
  expect(answered.ok).toBe(false);
  expect(
    healthFromReach({ url: "u", reachable: false, error: "refused" }),
  ).toEqual({ ok: false, reachable: false, label: "refused" });
});

// ---------------------------------------------------------------------------
// Classification

test("every piece state is classified from the same facts", () => {
  const cases: Array<
    [Parameters<typeof classifyPiece>[0], ReturnType<typeof classifyPiece>]
  > = [
    [
      { hasRecord: true, alive: true, cmdlineMismatch: true, health: health(true) },
      "pid-mismatch",
    ],
    [
      { hasRecord: true, alive: true, cmdlineMismatch: false, health: health(true) },
      "ok",
    ],
    [
      { hasRecord: true, alive: false, cmdlineMismatch: false, health: health(false, true) },
      "stale+orphan",
    ],
    [
      { hasRecord: true, alive: false, cmdlineMismatch: false, health: health(false, false) },
      "stale",
    ],
    [
      { hasRecord: true, alive: true, cmdlineMismatch: false, health: health(false, true) },
      "unhealthy",
    ],
    [
      { hasRecord: false, alive: false, cmdlineMismatch: false, health: health(false, true) },
      "orphan",
    ],
    [
      { hasRecord: false, alive: false, cmdlineMismatch: false, health: health(false, false) },
      "down",
    ],
    // An intentional stop: marker present, nothing running, port silent.
    [
      { hasRecord: false, alive: false, cmdlineMismatch: false, health: health(false, false), asleep: true },
      "asleep",
    ],
    // The marker never outranks a real signal: an answering port, a leftover
    // pidfile (a crash), or a piece that may not sleep.
    [
      { hasRecord: false, alive: false, cmdlineMismatch: false, health: health(false, true), asleep: true },
      "orphan",
    ],
    [
      { hasRecord: true, alive: false, cmdlineMismatch: false, health: health(false, false), asleep: true },
      "stale",
    ],
    [
      { hasRecord: false, alive: false, cmdlineMismatch: false, health: health(false, false), asleep: true, canSleep: false },
      "down",
    ],
  ];
  for (const [input, expected] of cases) {
    expect(classifyPiece(input)).toBe(expected);
  }
});

test("a report is ok with pieces healthy or asleep, and a healthy sidecar", () => {
  expect(piecesOk(["ok", "asleep"], true)).toBe(true);
  expect(piecesOk(["ok", "down"], true)).toBe(false);
  expect(piecesOk(["ok", "asleep"], false)).toBe(false);
});

// ---------------------------------------------------------------------------
// One report shape

const pieceRow = {
  piece: "main" as const,
  pid: 123,
  port: 3000,
  alive: true,
  state: "ok" as const,
  health: { url: "http://127.0.0.1:3000/health", reachable: true, status: 200 },
};

const sampleReport: SupervisorReport = {
  version: SUPERVISOR_REPORT_VERSION,
  pidfiles: "/tmp/opencode/supervisor-test",
  ok: true,
  pieces: [pieceRow],
  sidecar: { url: "http://127.0.0.1:3002/api/health", reachable: true, status: 200 },
  brain: { configured: false },
};

test("the report schema accepts the contract and rejects drift", () => {
  expect(supervisorReportSchema.safeParse(sampleReport).success).toBe(true);
  expect(
    supervisorReportSchema.safeParse({ ...sampleReport, version: 2 }).success,
  ).toBe(false);
  expect(
    supervisorReportSchema.safeParse({
      ...sampleReport,
      pieces: [{ ...pieceRow, state: "asleep" }],
    }).success,
  ).toBe(true);
  expect(
    supervisorReportSchema.safeParse({
      ...sampleReport,
      pieces: [{ ...pieceRow, state: "sleeping" }],
    }).success,
  ).toBe(false);
  expect(
    supervisorReportSchema.safeParse({
      ...sampleReport,
      pieces: [{ ...pieceRow, piece: "brain" }],
    }).success,
  ).toBe(false);
});

// ---------------------------------------------------------------------------
// The status command against a throwaway dir

test("status: no pidfiles -> every piece down, exit 1", async () => {
  const dir = await tempDir();
  try {
    const { code, json } = await runStatus(dir, scratchPorts());
    expect(code).toBe(SUPERVISOR_EXIT.unhealthy);
    const doc = supervisorReportSchema.parse(json);
    expect(doc.version).toBe(SUPERVISOR_REPORT_VERSION);
    expect(doc.pieces.map((p) => p.state)).toEqual(["down", "down", "down"]);
    expect(doc.ok).toBe(false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("status: a stale pidfile (dead pid, free port) reads stale", async () => {
  const dir = await tempDir();
  try {
    const ports = scratchPorts();
    await writePid(dir, "main", await deadPid(), ports.app);
    const { code, json } = await runStatus(dir, ports);
    expect(code).toBe(SUPERVISOR_EXIT.unhealthy);
    const doc = supervisorReportSchema.parse(json);
    expect(doc.pieces.find((p) => p.piece === "main")?.state).toBe("stale");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("status: an occupied port without a pidfile reads orphan", async () => {
  const dir = await tempDir();
  const ports = scratchPorts();
  const server = listen(ports.terminal);
  try {
    const { json } = await runStatus(dir, ports);
    const doc = supervisorReportSchema.parse(json);
    expect(doc.pieces.find((p) => p.piece === "terminal")?.state).toBe(
      "orphan",
    );
  } finally {
    server.stop(true);
    await rm(dir, { recursive: true, force: true });
  }
});

test("status: a live pid with the wrong program reads pid-mismatch", async () => {
  const dir = await tempDir();
  try {
    const ports = scratchPorts();
    await writePid(dir, "main", process.pid, ports.app);
    const { json } = await runStatus(dir, ports);
    const doc = supervisorReportSchema.parse(json);
    // This test process is alive, but it is not server.ts.
    expect(doc.pieces.find((p) => p.piece === "main")?.state).toBe(
      "pid-mismatch",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Restart safety (throwaway dir + scratch ports)

test("status: an asleep marker with nothing running reads asleep", async () => {
  const dir = await tempDir();
  try {
    const ports = scratchPorts();
    await writeFile(
      join(dir, "terminal.asleep.json"),
      JSON.stringify({ piece: "terminal", since: new Date().toISOString() }),
    );
    const { json } = await runStatus(dir, ports);
    const doc = supervisorReportSchema.parse(json);
    expect(doc.pieces.find((p) => p.piece === "terminal")?.state).toBe(
      "asleep",
    );
    // main is still down, so the report as a whole is not ok yet.
    expect(doc.ok).toBe(false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("status: a marker beside a live port is not believed", async () => {
  const dir = await tempDir();
  const ports = scratchPorts();
  const server = listen(ports.terminal);
  try {
    await writeFile(
      join(dir, "terminal.asleep.json"),
      JSON.stringify({ piece: "terminal", since: new Date().toISOString() }),
    );
    const { json } = await runStatus(dir, ports);
    const doc = supervisorReportSchema.parse(json);
    expect(doc.pieces.find((p) => p.piece === "terminal")?.state).toBe(
      "orphan",
    );
  } finally {
    server.stop(true);
    await rm(dir, { recursive: true, force: true });
  }
});

test("restart refuses to kill a live PID that is not the piece", async () => {
  const dir = await tempDir();
  const child = Bun.spawn({
    cmd: ["sleep", "30"],
    stdout: "ignore",
    stderr: "ignore",
  });
  try {
    const ports = scratchPorts();
    await writePid(dir, "main", child.pid, ports.app);
    const res = await runRestart(dir, "main", ports);
    expect(res.code).toBe(SUPERVISOR_EXIT.unhealthy);
    expect(res.stderr).toContain("refusing to kill");
    expect(child.exitCode).toBeNull();
  } finally {
    if (child.exitCode === null) child.kill();
    await child.exited;
    await rm(dir, { recursive: true, force: true });
  }
});

test("restart aborts instead of starting a second copy while the port answers", async () => {
  const dir = await tempDir();
  const ports = scratchPorts();
  // Identity passes genuinely (a real server.ts script process) but
  // the listener stands in for a port that will not release.
  const fake = fakePiece("server.ts");
  const server = listen(ports.app);
  try {
    await writePid(dir, "main", fake.pid, ports.app);
    const res = await runRestart(dir, "main", ports);
    expect(res.code).toBe(SUPERVISOR_EXIT.unhealthy);
    expect(res.stderr).toContain("still answer");
    const record = JSON.parse(
      await readFile(join(dir, "main.json"), "utf8"),
    ) as { pid: number };
    // The abort leaves no new owner behind.
    expect(record.pid).toBe(fake.pid);
  } finally {
    server.stop(true);
    try {
      fake.kill();
    } catch {}
    await fake.exited;
    await rm(dir, { recursive: true, force: true });
  }
});

// A piece that ignores SIGTERM is escalated to SIGKILL — but only after
// the program check passes again at escalation time — and the restart
// then proceeds under a fresh pid.
test("restart escalates to SIGKILL (program re-verified) when SIGTERM is ignored", async () => {
  const dir = await tempDir();
  const ports = scratchPorts();
  const stubborn = fakePieceScript(
    "server.ts",
    "process.on('SIGTERM', () => {}); setTimeout(() => {}, 60000);\n",
  );
  try {
    await writePid(dir, "main", stubborn.pid, ports.app);
    const res = await runRestart(dir, "main", ports);
    expect(res.code).toBe(SUPERVISOR_EXIT.ok);
    expect(res.stdout + res.stderr).toContain("escalating to SIGKILL");
    // The stubborn process is dead (SIGKILL lands, it cannot be caught);
    // our spawn handle may lag the supervisor's own exit wait by a tick.
    const exited = await Promise.race([
      stubborn.exited.then(() => true),
      new Promise<false>((r) => setTimeout(() => r(false), 5000)),
    ]);
    expect(exited).toBe(true);
    // Signal deaths report signalCode, not exitCode — and it must be
    // SIGKILL, proving the escalation (not the ignored SIGTERM) landed.
    expect(stubborn.signalCode).toBe("SIGKILL");
    // A fresh copy owns the pidfile now.
    const record = JSON.parse(
      await readFile(join(dir, "main.json"), "utf8"),
    ) as { pid: number };
    expect(record.pid).not.toBe(stubborn.pid);
    expect((await fetch(`http://127.0.0.1:${ports.app}/health`)).status).toBe(200);
  } finally {
    try {
      await stopThrowawayService(dir, ports.app);
    } catch {}
    try {
      stubborn.kill();
    } catch {}
    await rm(dir, { recursive: true, force: true });
  }
}, 120_000);

// A new copy that crashes on startup (here: DATABASE_URL points at a
// directory, so migration throws before the server can serve) is
// retried once immediately instead of leaving the piece down until
// the tick's crash-restart backoff. The watcher replaces the obstacle
// with a real empty DB file once the first crash hits the service
// log — well before the first spawn's wait deadline expires.
test("restart retries once when the new copy crashes on startup", async () => {
  const dir = await tempDir();
  const ports = scratchPorts();
  const fake = fakePiece("server.ts");
  await mkdir(join(dir, "db", "app.db"), { recursive: true });
  const watcher = Bun.spawn({
    cmd: [
      process.execPath,
      "-e",
      `
      const { readFile, rm, writeFile } = await import("node:fs/promises");
      const deadline = Date.now() + 60000;
      let seen = "";
      while (Date.now() < deadline) {
        try {
          seen = await readFile(process.env.WATCH_LOG, "utf8");
          if (seen.includes("Unable to open connection")) break;
        } catch {}
        await Bun.sleep(100);
      }
      await rm(process.env.WATCH_DB, { recursive: true, force: true });
      await writeFile(process.env.WATCH_DB, "");
      `,
    ],
    env: {
      ...process.env,
      WATCH_LOG: join(dir, "logs", "ir-server.log"),
      WATCH_DB: join(dir, "db", "app.db"),
    },
    stdout: "ignore",
    stderr: "ignore",
  });
  try {
    await writePid(dir, "main", fake.pid, ports.app);
    const res = await runRestart(dir, "main", ports);
    expect(res.code).toBe(SUPERVISOR_EXIT.ok);
    expect(res.stdout + res.stderr).toContain("crashed on startup; retrying once");
    expect((await fetch(`http://127.0.0.1:${ports.app}/health`)).status).toBe(200);
  } finally {
    watcher.kill();
    try {
      await stopThrowawayService(dir, ports.app);
    } catch {}
    try {
      fake.kill();
    } catch {}
    await rm(dir, { recursive: true, force: true });
  }
}, 120_000);

// Regression (first found live after the first flip): a plain
// `restart main` on the active blue slot spawned the new copy with NO
// SIDECAR_PORT, so its sidecar defaulted to legacy 3002 — colliding
// with the still-running legacy copy and leaving blue sidecar-less
// while the app itself came up healthy. The spawn must inject the
// slot convention port (3012 for blue) when SIDECAR_PORT is unset.
test("restart on the blue slot spawns the sidecar on the slot port without env", async () => {
  const dir = await tempDir();
  const ports = scratchPorts();
  const fake = fakePiece("server.ts");
  const blueDir = join(dir, "blue");
  await mkdir(blueDir, { recursive: true });
  await writeActiveSlot("blue", dir);
  const savedEnv = {
    SIDECAR_PORT: process.env.SIDECAR_PORT,
    BLUE_SIDECAR_PORT: process.env.BLUE_SIDECAR_PORT,
  };
  delete process.env.SIDECAR_PORT;
  // Pin the convention override to a scratch port: the real 3012 may be
  // occupied by a live copy on this machine, which would answer the
  // probe and mask a missing injection.
  process.env.BLUE_SIDECAR_PORT = String(ports.sidecar);
  let newPid: number | null = null;
  try {
    await writeFile(
      join(blueDir, "main.json"),
      `${JSON.stringify({ piece: "main", pid: fake.pid, port: ports.app, startedAt: new Date(0).toISOString() })}\n`,
    );
    // Invoke the supervisor as a plain operator shell would: no
    // SIDECAR_PORT (runSupervisor normally injects the scratch one,
    // which masked this bug — the spawn must inject it itself from
    // the slot convention instead).
    const res = await runSupervisor(["restart", "main"], dir, ports, {
      ...(await throwawayEnv(dir)),
      SUPERVISOR_LOG_DIR: join(dir, "logs"),
      SIDECAR_PORT: "",
    });
    expect(res.code).toBe(SUPERVISOR_EXIT.ok);
    // The sidecar came up on blue's convention port (pinned to the
    // scratch override above), not legacy 3002.
    expect(
      (await fetch(`http://127.0.0.1:${ports.sidecar}/api/health`)).status,
    ).toBe(200);
    const record = JSON.parse(
      await readFile(join(blueDir, "main.json"), "utf8"),
    ) as { pid: number };
    newPid = record.pid;
    expect(record.pid).not.toBe(fake.pid);
  } finally {
    if (savedEnv.SIDECAR_PORT === undefined) delete process.env.SIDECAR_PORT;
    else process.env.SIDECAR_PORT = savedEnv.SIDECAR_PORT;
    if (savedEnv.BLUE_SIDECAR_PORT === undefined)
      delete process.env.BLUE_SIDECAR_PORT;
    else process.env.BLUE_SIDECAR_PORT = savedEnv.BLUE_SIDECAR_PORT;
    try {
      const pid =
        newPid ??
        (
          JSON.parse(await readFile(join(blueDir, "main.json"), "utf8")) as {
            pid: number;
          }
        ).pid;
      process.kill(pid, "SIGTERM");
    } catch {}
    try {
      fake.kill();
    } catch {}
    await rm(dir, { recursive: true, force: true });
  }
}, 120_000);

// ---------------------------------------------------------------------------
// Ensure: start only when absent, refuse everything else, under one lock

// A genuine-shaped fake: a real script FILE named for the program,
// run as `bun <file>` — the exact argv identity the supervisor now
// requires. (The old `bun -e … <program>` trailing-arg trick only
// ever satisfied substring matching, which is exactly the false
// match the exact validation exists to reject.)
const fakePieceDirs: string[] = [];
afterAll(async () => {
  for (const dir of fakePieceDirs) {
    await rm(dir, { recursive: true, force: true });
  }
});
function fakeScriptFile(program: string, body: string): string {
  const dir = mkdtempSync(join(tmpdir(), "fake-piece-"));
  fakePieceDirs.push(dir);
  const script = join(dir, program);
  writeFileSync(script, body);
  return script;
}
function fakePiece(program: string) {
  return Bun.spawn({
    cmd: [
      process.execPath,
      fakeScriptFile(program, "setTimeout(() => {}, 60000);\n"),
    ],
    stdout: "ignore",
    stderr: "ignore",
  });
}
function fakePieceScript(program: string, body: string) {
  return Bun.spawn({
    cmd: [process.execPath, fakeScriptFile(program, body)],
    stdout: "ignore",
    stderr: "ignore",
  });
}

test("ensure: a healthy owned piece is a no-op", async () => {
  const dir = await tempDir();
  const ports = scratchPorts();
  const fake = fakePiece("server.ts");
  const app = listen(ports.app);
  const sidecar = listen(ports.sidecar);
  try {
    await writePid(dir, "main", fake.pid, ports.app);
    const res = await runEnsure(dir, "main", ports);
    expect(res.code).toBe(SUPERVISOR_EXIT.ok);
    expect(res.stdout).toContain("ok pid");
    const record = JSON.parse(
      await readFile(join(dir, "main.json"), "utf8"),
    ) as { pid: number };
    expect(record.pid).toBe(fake.pid);
    expect(fake.exitCode).toBeNull();
  } finally {
    app.stop(true);
    sidecar.stop(true);
    try {
      fake.kill();
    } catch {}
    await fake.exited;
    await rm(dir, { recursive: true, force: true });
  }
});

test("ensure: refuses an orphan port", async () => {
  const dir = await tempDir();
  const ports = scratchPorts();
  const app = listen(ports.app);
  try {
    const res = await runEnsure(dir, "main", ports);
    expect(res.code).toBe(SUPERVISOR_EXIT.unhealthy);
    expect(res.stderr).toContain("refusing to adopt");
    await expect(readFile(join(dir, "main.json"), "utf8")).rejects.toThrow();
  } finally {
    app.stop(true);
    await rm(dir, { recursive: true, force: true });
  }
});

test("ensure: refuses a stale pidfile with an occupied port", async () => {
  const dir = await tempDir();
  const ports = scratchPorts();
  const app = listen(ports.app);
  try {
    await writePid(dir, "main", await deadPid(), ports.app);
    const res = await runEnsure(dir, "main", ports);
    expect(res.code).toBe(SUPERVISOR_EXIT.unhealthy);
    expect(res.stderr).toContain("refusing to adopt");
  } finally {
    app.stop(true);
    await rm(dir, { recursive: true, force: true });
  }
});

test("ensure: refuses a pidfile naming another program", async () => {
  const dir = await tempDir();
  const ports = scratchPorts();
  const child = Bun.spawn({
    cmd: ["sleep", "30"],
    stdout: "ignore",
    stderr: "ignore",
  });
  try {
    await writePid(dir, "main", child.pid, ports.app);
    const res = await runEnsure(dir, "main", ports);
    expect(res.code).toBe(SUPERVISOR_EXIT.unhealthy);
    expect(res.stderr).toContain("refusing to adopt");
    expect(child.exitCode).toBeNull();
  } finally {
    if (child.exitCode === null) child.kill();
    await child.exited;
    await rm(dir, { recursive: true, force: true });
  }
});

test("ensure: refuses an unhealthy running piece without killing it", async () => {
  const dir = await tempDir();
  const ports = scratchPorts();
  const fake = fakePiece("server.ts");
  try {
    await writePid(dir, "main", fake.pid, ports.app);
    const res = await runEnsure(dir, "main", ports);
    expect(res.code).toBe(SUPERVISOR_EXIT.unhealthy);
    expect(res.stderr).toContain("unhealthy");
    expect(fake.exitCode).toBeNull();
  } finally {
    try {
      fake.kill();
    } catch {}
    await fake.exited;
    await rm(dir, { recursive: true, force: true });
  }
});

test("ensure: starts a down piece once, then no-ops (throwaway service)", async () => {
  const dir = await tempDir();
  const ports = scratchPorts();
  const extraEnv = await throwawayEnv(dir);
  try {
    const first = await runEnsure(dir, "terminal", ports, extraEnv);
    expect(first.code).toBe(SUPERVISOR_EXIT.ok);
    expect(first.stdout).toContain("starting on");
    const started = await readPidRecord(dir);
    expect(started.port).toBe(ports.terminal);
    const health = await fetch(`http://127.0.0.1:${ports.terminal}/health`);
    expect(health.status).toBe(200);
    // The log dir did not exist before: proving the mkdir fix end-to-end.
    expect(
      (await stat(join(dir, "logs", "terminal-service.log"))).isFile(),
    ).toBe(true);

    const second = await runEnsure(dir, "terminal", ports, extraEnv);
    expect(second.code).toBe(SUPERVISOR_EXIT.ok);
    expect(second.stdout).toContain("ok pid");
    expect((await readPidRecord(dir)).pid).toBe(started.pid);
  } finally {
    await stopThrowawayService(dir, ports.terminal);
    await rm(dir, { recursive: true, force: true });
  }
});

test("ensure: an asleep marker starts the piece and clears the marker", async () => {
  const dir = await tempDir();
  const ports = scratchPorts();
  const extraEnv = await throwawayEnv(dir);
  try {
    await writeFile(
      join(dir, "terminal.asleep.json"),
      JSON.stringify({ piece: "terminal", since: new Date().toISOString() }),
    );
    const res = await runEnsure(dir, "terminal", ports, extraEnv);
    expect(res.code).toBe(SUPERVISOR_EXIT.ok);
    expect(res.stdout).toContain("asleep since");
    expect(
      (await fetch(`http://127.0.0.1:${ports.terminal}/health`)).status,
    ).toBe(200);
    await expect(stat(join(dir, "terminal.asleep.json"))).rejects.toThrow();
  } finally {
    await stopThrowawayService(dir, ports.terminal);
    await rm(dir, { recursive: true, force: true });
  }
});

test("sleep: main never sleeps", async () => {
  const dir = await tempDir();
  try {
    const res = await runSleep(dir, "main", scratchPorts());
    expect(res.code).toBe(SUPERVISOR_EXIT.unhealthy);
    expect(res.stderr).toContain("never sleeps");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("sleep: strict rule refuses a live session, sleeps an idle piece, ensure wakes it", async () => {
  const dir = await tempDir();
  const ports = scratchPorts();
  const base = `http://127.0.0.1:${ports.terminal}`;
  // Zero grace so the idle path is reachable in a test; the strict
  // zero-live rule is unchanged.
  const extraEnv = {
    ...(await throwawayEnv(dir)),
    SUPERVISOR_SLEEP_GRACE_MS: "0",
  };
  const post = async (action: string, args: unknown) => {
    const res = await fetch(`${base}/actions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action, args }),
    });
    expect(res.status).toBe(200);
    return (await res.json()) as { session: { id: string } };
  };
  try {
    expect(
      (await runEnsure(dir, "terminal", ports, extraEnv)).code,
    ).toBe(SUPERVISOR_EXIT.ok);

    // A live shell session keeps the piece awake.
    const opened = await post("openTerminalSession", {
      title: "Sleep",
      command: "shell",
    });
    const kept = await runSleep(dir, "terminal", ports, extraEnv);
    expect(kept.code).toBe(SUPERVISOR_EXIT.ok);
    expect(kept.stdout).toContain("staying awake");
    expect((await fetch(`${base}/health`)).status).toBe(200);

    // Generate activity deterministically: attach a socket and send
    // input (the input path always marks activity), then wait until
    // the facts record it. Shell-prompt output alone is timing-
    // dependent under CI load — the sleep rule correctly refuses as
    // unknown-activity while lastActivityAt is null, which is exactly
    // how this test used to flake twice.
    const ws = new WebSocket(
      `ws://127.0.0.1:${ports.terminal}/terminal/${opened.session.id}`,
    );
    ws.binaryType = "arraybuffer";
    ws.onmessage = () => {};
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onerror = () => reject(new Error("terminal socket failed"));
    });
    ws.send(new TextEncoder().encode("echo sleep-test\r"));
    const factsOf = async () => {
      const res = await fetch(`${base}/internal/terminal/facts`).catch(
        () => null,
      );
      if (!res?.ok) return null;
      const body = (await res.json()) as {
        facts?: {
          liveSessions: number;
          attachedSockets: number;
          lastActivityAt: string | null;
        };
      };
      return body.facts ?? null;
    };
    const waitFacts = async (
      pred: (f: NonNullable<Awaited<ReturnType<typeof factsOf>>>) => boolean,
    ) => {
      const deadline = Date.now() + 30_000;
      while (Date.now() < deadline) {
        const facts = await factsOf();
        if (facts && pred(facts)) return true;
        await new Promise((r) => setTimeout(r, 100));
      }
      return false;
    };
    expect(await waitFacts((f) => f.lastActivityAt !== null)).toBe(true);
    ws.close();

    // With no sessions and no sockets, the strict rule allows the stop.
    await post("closeTerminalSession", { id: opened.session.id });
    expect(
      await waitFacts(
        (f) => f.liveSessions === 0 && f.attachedSockets === 0,
      ),
    ).toBe(true);
    const slept = await runSleep(dir, "terminal", ports, extraEnv);
    expect(slept.code).toBe(SUPERVISOR_EXIT.ok);
    expect(slept.stdout).toContain("asleep on");
    expect((await stat(join(dir, "terminal.asleep.json"))).isFile()).toBe(true);

    const status = await runStatus(dir, ports);
    expect(
      status.json.pieces.find(
        (p: { piece: string }) => p.piece === "terminal",
      ).state,
    ).toBe("asleep");

    // Ensure is the wake: the marker goes away and the port answers again.
    expect(
      (await runEnsure(dir, "terminal", ports, extraEnv)).code,
    ).toBe(SUPERVISOR_EXIT.ok);
    expect((await fetch(`${base}/health`)).status).toBe(200);
    await expect(stat(join(dir, "terminal.asleep.json"))).rejects.toThrow();
  } finally {
    try {
      await stopThrowawayService(dir, ports.terminal);
    } catch {}
    await rm(dir, { recursive: true, force: true });
  }
}, 120_000);

test("sleep: a remembered exited tab relaunches after wake", async () => {
  const dir = await tempDir();
  const ports = scratchPorts();
  const base = `http://127.0.0.1:${ports.terminal}`;
  const extraEnv = {
    ...(await throwawayEnv(dir)),
    SUPERVISOR_SLEEP_GRACE_MS: "0",
  };
  const post = async (action: string, args: unknown) => {
    const res = await fetch(`${base}/actions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action, args }),
    });
    expect(res.status).toBe(200);
    return (await res.json()) as Record<string, unknown>;
  };
  let ws: WebSocket | null = null;
  try {
    expect((await runEnsure(dir, "terminal", ports, extraEnv)).code).toBe(
      SUPERVISOR_EXIT.ok,
    );
    const opened = await post("openTerminalSession", {
      title: "Remembered",
      command: "shell",
    });
    const id = (opened.session as { id: string }).id;

    // End the shell: the tab is remembered as exited. Then detach so the
    // strict rule sees no attached socket.
    ws = new WebSocket(`ws://127.0.0.1:${ports.terminal}/terminal/${id}`);
    ws.binaryType = "arraybuffer";
    ws.onmessage = () => {};
    await new Promise<void>((resolve, reject) => {
      ws!.onopen = () => resolve();
      ws!.onerror = () => reject(new Error("terminal socket failed"));
    });
    ws.send(new TextEncoder().encode("exit\r"));
    const deadline = Date.now() + 8000;
    let state = "";
    while (Date.now() < deadline) {
      const list = await post("listTerminalSessions", {});
      state =
        (list.sessions as Array<{ id: string; state: string }>).find(
          (s) => s.id === id,
        )?.state ?? "";
      if (state === "exited") break;
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(state).toBe("exited");
    ws.close();
    ws = null;
    await new Promise((r) => setTimeout(r, 300));

    const slept = await runSleep(dir, "terminal", ports, extraEnv);
    expect(slept.code).toBe(SUPERVISOR_EXIT.ok);
    expect(slept.stdout).toContain("parked 1 remembered tab(s)");
    expect(slept.stdout).toContain("asleep on");
    const silent = await (async () => {
      try {
        await fetch(`${base}/health`, { signal: AbortSignal.timeout(300) });
        return false;
      } catch {
        return true;
      }
    })();
    expect(silent).toBe(true);

    expect((await runEnsure(dir, "terminal", ports, extraEnv)).code).toBe(
      SUPERVISOR_EXIT.ok,
    );

    // The wake attach relaunches the parked tab instead of closing 4404.
    const back = new WebSocket(
      `ws://127.0.0.1:${ports.terminal}/terminal/${id}`,
    );
    back.binaryType = "arraybuffer";
    const strings: string[] = [];
    back.onmessage = (e) => {
      if (typeof e.data === "string") strings.push(e.data);
    };
    await new Promise<void>((resolve, reject) => {
      back.onopen = () => resolve();
      back.onerror = () => reject(new Error("wake socket failed"));
    });
    await new Promise((r) => setTimeout(r, 800));
    expect(strings[0]).toBe(JSON.stringify({ type: "replay-start" }));
    expect(strings.some((s) => s.includes('"state":"running"'))).toBe(true);
    back.close();
  } finally {
    try {
      ws?.close();
    } catch {}
    try {
      await stopThrowawayService(dir, ports.terminal);
    } catch {}
    await rm(dir, { recursive: true, force: true });
  }
});

test("cron tick: pinned cwd, logged, idempotent sleep", async () => {
  const dir = await tempDir();
  const ports = scratchPorts();
  const base = `http://127.0.0.1:${ports.terminal}`;
  const extraEnv = {
    ...(await throwawayEnv(dir)),
    SUPERVISOR_SLEEP_GRACE_MS: "0",
  };
  try {
    expect((await runEnsure(dir, "terminal", ports, extraEnv)).code).toBe(
      SUPERVISOR_EXIT.ok,
    );
    const opened = await fetch(`${base}/actions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "openTerminalSession",
        args: { title: "Tick", command: "shell" },
      }),
    });
    const id = ((await opened.json()) as { session: { id: string } }).session.id;

    // A live session: the tick logs a keep and leaves the service up.
    const busy = await runSleepTick(dir, ports, extraEnv);
    expect(busy.code).toBe(0);
    expect(busy.log).toContain(`tick (cwd ${repoRoot})`);
    expect(busy.log).toContain("staying awake");
    expect((await fetch(`${base}/health`)).status).toBe(200);

    await fetch(`${base}/actions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "closeTerminalSession",
        args: { id },
      }),
    });

    // Idle: the first tick sleeps, the second is a logged no-op.
    const first = await runSleepTick(dir, ports, extraEnv);
    expect(first.code).toBe(0);
    expect(first.log).toContain("asleep on");
    const second = await runSleepTick(dir, ports, extraEnv);
    expect(second.code).toBe(0);
    expect(second.log).toContain("already asleep");
    expect((await stat(join(dir, "terminal.asleep.json"))).isFile()).toBe(true);
  } finally {
    try {
      await stopThrowawayService(dir, ports.terminal);
    } catch {}
    await rm(dir, { recursive: true, force: true });
  }
});

test("cron tick: hysteresis needs continuous idle across ticks", async () => {
  const dir = await tempDir();
  const ports = scratchPorts();
  const base = `http://127.0.0.1:${ports.terminal}`;
  const graceMs = 400;
  const extraEnv = {
    ...(await throwawayEnv(dir)),
    SUPERVISOR_SLEEP_GRACE_MS: String(graceMs),
  };
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const idleState = async () =>
    JSON.parse(await readFile(join(dir, "idle-state.json"), "utf8")) as {
      pieces: { terminal?: { zeroLiveSince: string | null } };
    };
  try {
    expect((await runEnsure(dir, "terminal", ports, extraEnv)).code).toBe(
      SUPERVISOR_EXIT.ok,
    );
    const opened = await fetch(`${base}/actions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "openTerminalSession",
        args: { title: "Hysteresis", command: "shell" },
      }),
    });
    const id = ((await opened.json()) as { session: { id: string } }).session.id;
    // Real activity: attach and type, so lastActivityAt is known. Then
    // close the tab so the strict rule sees zero live sessions.
    const ws = new WebSocket(`ws://127.0.0.1:${ports.terminal}/terminal/${id}`);
    ws.binaryType = "arraybuffer";
    ws.onmessage = () => {};
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onerror = () => reject(new Error("terminal socket failed"));
    });
    ws.send(new TextEncoder().encode("true\r"));
    await wait(100);
    ws.close();
    await wait(100);
    await fetch(`${base}/actions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "closeTerminalSession", args: { id } }),
    });

    // Past the activity window, but the idle clock has never run: the first
    // tick starts it and must still keep the piece awake.
    await wait(graceMs + 300);
    const first = await runSleepTick(dir, ports, extraEnv);
    expect(first.code).toBe(0);
    expect(first.log).toContain("hysteresis");
    expect(typeof (await idleState()).pieces.terminal?.zeroLiveSince).toBe(
      "string",
    );

    // The persisted clock has now also aged past the window: sleep.
    await wait(graceMs + 300);
    const second = await runSleepTick(dir, ports, extraEnv);
    expect(second.code).toBe(0);
    expect(second.log).toContain("asleep on");
    expect((await idleState()).pieces.terminal?.zeroLiveSince).toBeNull();
  } finally {
    try {
      await stopThrowawayService(dir, ports.terminal);
    } catch {}
    await rm(dir, { recursive: true, force: true });
  }
});

test("drain gate: idempotent begin, demand cancels, bounded timeout", async () => {
  const dir = await tempDir();
  const ports = scratchPorts();
  const base = `http://127.0.0.1:${ports.terminal}`;
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const drain = async (body: Record<string, unknown>) => {
    const res = await fetch(`${base}/internal/terminal/drain`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    expect(res.status).toBe(200);
    return (await res.json()) as { draining: boolean; epoch: number | null };
  };
  try {
    expect(
      (await runEnsure(dir, "terminal", ports, await throwawayEnv(dir))).code,
    ).toBe(SUPERVISOR_EXIT.ok);

    const first = await drain({ op: "begin", timeoutMs: 5000 });
    expect(first.draining).toBe(true);
    // Idempotent: a second begin keeps the same epoch.
    expect((await drain({ op: "begin", timeoutMs: 5000 })).epoch).toBe(
      first.epoch,
    );

    // Demand cancels: opening a tab is the user coming back.
    const opened = await fetch(`${base}/actions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "openTerminalSession",
        args: { title: "Drain", command: "shell" },
      }),
    });
    const id = ((await opened.json()) as { session: { id: string } }).session.id;
    expect((await drain({ op: "status" })).draining).toBe(false);

    // Demand also cancels through a socket attach.
    expect((await drain({ op: "begin", timeoutMs: 5000 })).draining).toBe(true);
    const ws = new WebSocket(
      `ws://127.0.0.1:${ports.terminal}/terminal/${id}`,
    );
    ws.binaryType = "arraybuffer";
    ws.onmessage = () => {};
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onerror = () => reject(new Error("terminal socket failed"));
    });
    expect((await drain({ op: "status" })).draining).toBe(false);
    ws.close();

    // Bounded (the service clamps to a 500 ms minimum): a crashed
    // supervisor cannot leave the gate stuck.
    expect((await drain({ op: "begin", timeoutMs: 500 })).draining).toBe(true);
    await wait(700);
    expect((await drain({ op: "status" })).draining).toBe(false);

    await fetch(`${base}/actions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "closeTerminalSession", args: { id } }),
    });
  } finally {
    try {
      await stopThrowawayService(dir, ports.terminal);
    } catch {}
    await rm(dir, { recursive: true, force: true });
  }
});

test("event log: JSON lines, allowlisted fields, size-capped", async () => {
  const dir = await tempDir();
  const previous = process.env.SUPERVISOR_DIR;
  process.env.SUPERVISOR_DIR = dir;
  const path = join(dir, "supervisor-events.log");
  try {
    logSupervisorEvent({ event: "keep", piece: "terminal", reason: "grace", live: 0 });
    logSupervisorEvent({ event: "refusal", piece: "main", reason: "not-sleepable" });
    const lines = (await readFile(path, "utf8")).trim().split("\n");
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      const rec = JSON.parse(line) as Record<string, unknown>;
      expect(rec.v).toBe(SUPERVISOR_EVENT_VERSION);
      expect(typeof rec.ts).toBe("string");
      expect(["keep", "sleep", "wake", "restart", "refusal"]).toContain(
        rec.event as string,
      );
      expect(typeof rec.piece).toBe("string");
    }
    expect(JSON.parse(lines[0] ?? "{}")).toMatchObject({
      event: "keep",
      piece: "terminal",
      reason: "grace",
      live: 0,
    });

    // No secrets: the environment is never serialized.
    process.env.SUPER_LOG_SENTINEL = "do-not-log-this-sentinel";
    logSupervisorEvent({ event: "wake", piece: "terminal" });
    expect(await readFile(path, "utf8")).not.toContain(
      "do-not-log-this-sentinel",
    );

    // Size cap: rotate to whole lines and stay under the limit.
    const seeded = JSON.stringify({
      v: 1,
      ts: new Date().toISOString(),
      event: "keep",
      piece: "terminal",
      pad: "x".repeat(300),
    });
    await writeFile(path, `${seeded}\n`.repeat(3000));
    logSupervisorEvent({ event: "sleep", piece: "terminal" }, { maxBytes: 1000 });
    const capped = await readFile(path, "utf8");
    expect(capped.length).toBeLessThanOrEqual(1000);
    for (const line of capped.split("\n").filter(Boolean)) {
      expect(() => JSON.parse(line)).not.toThrow();
    }
  } finally {
    if (previous === undefined) delete process.env.SUPERVISOR_DIR;
    else process.env.SUPERVISOR_DIR = previous;
    delete process.env.SUPER_LOG_SENTINEL;
    await rm(dir, { recursive: true, force: true });
  }
});

test("event log: keep, sleep, wake, restart, refusal from real commands", async () => {
  const dir = await tempDir();
  const ports = scratchPorts();
  const base = `http://127.0.0.1:${ports.terminal}`;
  const extraEnv = {
    ...(await throwawayEnv(dir)),
    SUPERVISOR_SLEEP_GRACE_MS: "0",
  };
  try {
    expect((await runEnsure(dir, "terminal", ports, extraEnv)).code).toBe(
      SUPERVISOR_EXIT.ok,
    );
    const opened = await fetch(`${base}/actions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        action: "openTerminalSession",
        args: { title: "Events", command: "shell" },
      }),
    });
    const id = ((await opened.json()) as { session: { id: string } }).session.id;
    // A live session: keep.
    expect((await runSleep(dir, "terminal", ports, extraEnv)).code).toBe(
      SUPERVISOR_EXIT.ok,
    );
    await fetch(`${base}/actions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "closeTerminalSession", args: { id } }),
    });
    // Idle: sleep, then wake, then restart, then a refusal.
    expect((await runSleep(dir, "terminal", ports, extraEnv)).code).toBe(
      SUPERVISOR_EXIT.ok,
    );
    expect((await runEnsure(dir, "terminal", ports, extraEnv)).code).toBe(
      SUPERVISOR_EXIT.ok,
    );
    expect(
      (
        await runSupervisor(["restart", "terminal"], dir, ports, {
          SUPERVISOR_LOG_DIR: join(dir, "logs"),
          ...extraEnv,
        })
      ).code,
    ).toBe(SUPERVISOR_EXIT.ok);
    expect((await runSleep(dir, "main", ports, extraEnv)).code).toBe(
      SUPERVISOR_EXIT.unhealthy,
    );

    const events = (await readFile(join(dir, "supervisor-events.log"), "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    const names = new Set(events.map((e) => e.event));
    for (const name of ["keep", "sleep", "wake", "restart", "refusal"]) {
      expect(names.has(name)).toBe(true);
    }
    for (const event of events) {
      expect(event.v).toBe(SUPERVISOR_EVENT_VERSION);
      expect(typeof event.ts).toBe("string");
      expect(typeof event.piece).toBe("string");
    }
  } finally {
    try {
      await stopThrowawayService(dir, ports.terminal);
    } catch {}
    await rm(dir, { recursive: true, force: true });
  }
});

test("tick: restarts a stale piece once, persists the attempt, then holds", async () => {
  const dir = await tempDir();
  const ports = scratchPorts();
  const extraEnv = {
    ...(await throwawayEnv(dir)),
    SUPERVISOR_SLEEP_GRACE_MS: "0",
  };
  try {
    const dead = await deadPid();
    await writePid(dir, "terminal", dead, ports.terminal);
    const first = await runSupervisor(["tick"], dir, ports, {
      SUPERVISOR_LOG_DIR: join(dir, "logs"),
      ...extraEnv,
    });
    expect(first.code).toBe(SUPERVISOR_EXIT.ok);
    expect(first.stdout).toContain("restarting (attempt 1)");
    expect((await fetch(`http://127.0.0.1:${ports.terminal}/health`)).status).toBe(200);
    const started = await readPidRecord(dir);
    expect(started.pid).not.toBe(dead);
    const crash = JSON.parse(
      await readFile(join(dir, "crash-state.json"), "utf8"),
    ) as { pieces: { terminal?: { attempts: number } } };
    expect(crash.pieces.terminal?.attempts).toBe(1);

    // Healthy now: a second tick restarts nothing and the streak is untouched.
    const second = await runSupervisor(["tick"], dir, ports, {
      SUPERVISOR_LOG_DIR: join(dir, "logs"),
      ...extraEnv,
    });
    expect(second.code).toBe(SUPERVISOR_EXIT.ok);
    expect(second.stdout).not.toContain("restarting (attempt");
    expect((await readPidRecord(dir)).pid).toBe(started.pid);
    const events = (await readFile(join(dir, "supervisor-events.log"), "utf8"))
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as { event: string });
    expect(events.some((e) => e.event === "restart")).toBe(true);
  } finally {
    try {
      await stopThrowawayService(dir, ports.terminal);
    } catch {}
    await rm(dir, { recursive: true, force: true });
  }
});

// The tick's stale-restart shares the manual restart's startup
// retry: a copy that crashes on startup (here the DB path is a
// directory, so migration throws before the service can serve) is
// retried once immediately instead of waiting out backoff ticks.
// The watcher swaps in a real DB file once the crash hits the log.
test("tick: a stale piece that crashes on startup is retried immediately", async () => {
  const dir = await tempDir();
  const ports = scratchPorts();
  const extraEnv = {
    ...(await throwawayEnv(dir)),
    SUPERVISOR_SLEEP_GRACE_MS: "0",
  };
  await mkdir(join(dir, "db", "app.db"), { recursive: true });
  const watcher = Bun.spawn({
    cmd: [
      process.execPath,
      "-e",
      `
      const { readFile, rm, writeFile } = await import("node:fs/promises");
      const deadline = Date.now() + 60000;
      let seen = "";
      while (Date.now() < deadline) {
        try {
          seen = await readFile(process.env.WATCH_LOG, "utf8");
          if (seen.includes("Unable to open connection")) break;
        } catch {}
        await Bun.sleep(100);
      }
      await rm(process.env.WATCH_DB, { recursive: true, force: true });
      await writeFile(process.env.WATCH_DB, "");
      `,
    ],
    env: {
      ...process.env,
      WATCH_LOG: join(dir, "logs", "terminal-service.log"),
      WATCH_DB: join(dir, "db", "app.db"),
    },
    stdout: "ignore",
    stderr: "ignore",
  });
  try {
    const dead = await deadPid();
    await writePid(dir, "terminal", dead, ports.terminal);
    const res = await runSupervisor(["tick"], dir, ports, {
      SUPERVISOR_LOG_DIR: join(dir, "logs"),
      ...extraEnv,
    });
    expect(res.code).toBe(SUPERVISOR_EXIT.ok);
    expect(res.stdout).toContain("restarting (attempt 1)");
    expect(res.stdout + res.stderr).toContain("crashed on startup; retrying once");
    expect((await fetch(`http://127.0.0.1:${ports.terminal}/health`)).status).toBe(200);
    const started = await readPidRecord(dir);
    expect(started.pid).not.toBe(dead);
  } finally {
    watcher.kill();
    try {
      await stopThrowawayService(dir, ports.terminal);
    } catch {}
    await rm(dir, { recursive: true, force: true });
  }
}, 120_000);

test("tick: restarts an alive-but-unanswering piece past grace, not before", async () => {
  const dir = await tempDir();
  const ports = scratchPorts();
  const extraEnv = await throwawayEnv(dir);
  // A hung look-alike: its command line names the terminal program (so the
  // PID is trusted) but it never answers health.
  const script = join(dir, "terminal-service.ts");
  await writeFile(script, "setInterval(() => {}, 1000);\n");
  const hung = Bun.spawn({
    cmd: [process.execPath, script],
    cwd: dir,
    stdout: "ignore",
    stderr: "ignore",
  });
  const stillHung = () => {
    try {
      process.kill(hung.pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  try {
    await writePid(dir, "terminal", hung.pid, ports.terminal);
    const env = {
      SUPERVISOR_LOG_DIR: join(dir, "logs"),
      SUPERVISOR_UNHEALTHY_GRACE_MS: "60000",
      ...extraEnv,
    };
    // First unhealthy observation: the clock starts, nothing restarts.
    const early = await runSupervisor(["tick"], dir, ports, env);
    expect(early.code).toBe(SUPERVISOR_EXIT.ok);
    expect(early.stdout).toContain("unhealthy since");
    expect(stillHung()).toBe(true);
    expect((await readPidRecord(dir)).pid).toBe(hung.pid);
    const clock = JSON.parse(
      await readFile(join(dir, "unhealthy-state.json"), "utf8"),
    ) as { pieces: { terminal?: { unhealthySince: string | null } } };
    expect(clock.pieces.terminal?.unhealthySince).not.toBeNull();

    // Past the grace: the tick restarts it through the guarded path and
    // counts the attempt on the shared crash streak.
    await writeFile(
      join(dir, "unhealthy-state.json"),
      JSON.stringify({
        version: 1,
        pieces: {
          terminal: {
            unhealthySince: new Date(Date.now() - 120_000).toISOString(),
          },
        },
      }),
    );
    const restarted = await runSupervisor(["tick"], dir, ports, env);
    expect(restarted.code).toBe(SUPERVISOR_EXIT.ok);
    expect(restarted.stdout).toContain("alive but unanswering");
    expect(restarted.stdout).toContain("restarting (attempt 1)");
    expect(stillHung()).toBe(false);
    expect(
      (await fetch(`http://127.0.0.1:${ports.terminal}/health`)).status,
    ).toBe(200);
    const started = await readPidRecord(dir);
    expect(started.pid).not.toBe(hung.pid);
    const crash = JSON.parse(
      await readFile(join(dir, "crash-state.json"), "utf8"),
    ) as { pieces: { terminal?: { attempts: number } } };
    expect(crash.pieces.terminal?.attempts).toBe(1);
    const cleared = JSON.parse(
      await readFile(join(dir, "unhealthy-state.json"), "utf8"),
    ) as { pieces: { terminal?: { unhealthySince: string | null } } };
    expect(cleared.pieces.terminal?.unhealthySince).toBeNull();
  } finally {
    try {
      process.kill(hung.pid, "SIGTERM");
    } catch {}
    try {
      await stopThrowawayService(dir, ports.terminal);
    } catch {}
    await rm(dir, { recursive: true, force: true });
  }
});

test("tick: never restarts an asleep piece, and the breaker holds a loop", async () => {
  const dir = await tempDir();
  const ports = scratchPorts();
  const extraEnv = await throwawayEnv(dir);
  try {
    // Asleep: a marker, no pidfile. The tick must leave the port silent.
    await writeFile(
      join(dir, "terminal.asleep.json"),
      JSON.stringify({ piece: "terminal", since: new Date().toISOString() }),
    );
    const asleep = await runSupervisor(["tick"], dir, ports, extraEnv);
    expect(asleep.code).toBe(SUPERVISOR_EXIT.ok);
    await expect(readPidRecord(dir)).rejects.toThrow();
    await expect(
      fetch(`http://127.0.0.1:${ports.terminal}/health`, {
        signal: AbortSignal.timeout(300),
      }),
    ).rejects.toThrow();

    // Breaker: a stale pidfile with a full streak must not restart.
    const dead = await deadPid();
    await writePid(dir, "terminal", dead, ports.terminal);
    await rm(join(dir, "terminal.asleep.json"), { force: true });
    await writeFile(
      join(dir, "crash-state.json"),
      JSON.stringify({
        version: 1,
        pieces: {
          terminal: {
            attempts: CRASH_POLICY.limit,
            lastAttemptAt: new Date().toISOString(),
            streakStartedAt: new Date().toISOString(),
          },
        },
      }),
    );
    const held = await runSupervisor(["tick"], dir, ports, extraEnv);
    expect(held.code).toBe(SUPERVISOR_EXIT.ok);
    expect(held.stdout).toContain("crash restart held (breaker)");
    expect((await readPidRecord(dir)).pid).toBe(dead);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("frontdoor: root pidfile under a slot pointer, ensure no-ops, tick restarts it", async () => {
  const dir = await tempDir();
  const ports = scratchPorts();
  const extraEnv = {
    ...(await throwawayEnv(dir)),
    SUPERVISOR_LOG_DIR: join(dir, "logs"),
  };
  let doorPid: number | null = null;
  try {
    // An active slot pointer: the door is slot-agnostic, so its
    // pidfile must land at the slots ROOT, never inside blue/.
    await writeFile(join(dir, "active"), "blue\n");
    const first = await runEnsure(dir, "frontdoor", ports, extraEnv);
    expect(first.code).toBe(SUPERVISOR_EXIT.ok);
    expect(first.stdout).toContain("starting on");
    const record = JSON.parse(
      await readFile(join(dir, "frontdoor.json"), "utf8"),
    ) as { pid: number; port: number; piece: string };
    doorPid = record.pid;
    expect(record.piece).toBe("frontdoor");
    expect(record.port).toBe(ports.frontdoor);
    await expect(
      readFile(join(dir, "blue", "frontdoor.json"), "utf8"),
    ).rejects.toThrow();

    // Native healthz answers with no backend running at all.
    const hz = await fetch(`http://127.0.0.1:${ports.frontdoor}/healthz`);
    expect(hz.status).toBe(200);
    await expect(hz.json()).resolves.toMatchObject({ ok: true, target: null });

    // Second ensure is a healthy no-op on the same pid.
    const second = await runEnsure(dir, "frontdoor", ports, extraEnv);
    expect(second.code).toBe(SUPERVISOR_EXIT.ok);
    expect(
      JSON.parse(await readFile(join(dir, "frontdoor.json"), "utf8")).pid,
    ).toBe(doorPid);

    // The typed report sees it ok (its own healthz, not a backend).
    const status = await runStatus(dir, ports);
    const piece = (status.json?.pieces ?? []).find(
      (p: { piece: string }) => p.piece === "frontdoor",
    );
    expect(piece?.state).toBe("ok");

    // Crash it (SIGKILL: no clean-shutdown pidfile removal, so the
    // stale pidfile is what the tick's crash restart keys on).
    process.kill(doorPid, "SIGKILL");
    await Bun.sleep(600);
    const ticked = await runSupervisor(["tick"], dir, ports, extraEnv);
    expect(ticked.code).toBe(SUPERVISOR_EXIT.ok);
    const revived = JSON.parse(
      await readFile(join(dir, "frontdoor.json"), "utf8"),
    ) as { pid: number };
    expect(revived.pid).not.toBe(doorPid);
    doorPid = revived.pid;
    const hz2 = await fetch(`http://127.0.0.1:${ports.frontdoor}/healthz`);
    expect(hz2.status).toBe(200);
  } finally {
    if (doorPid !== null) {
      try {
        process.kill(doorPid, "SIGTERM");
      } catch {}
    }
    await rm(dir, { recursive: true, force: true });
  }
}, 120_000);

test("concurrent ensures start a piece exactly once", async () => {
  const dir = await tempDir();
  const ports = scratchPorts();
  const extraEnv = await throwawayEnv(dir);
  try {
    const [a, b] = await Promise.all([
      runEnsure(dir, "terminal", ports, extraEnv),
      runEnsure(dir, "terminal", ports, extraEnv),
    ]);
    expect(a.code).toBe(SUPERVISOR_EXIT.ok);
    expect(b.code).toBe(SUPERVISOR_EXIT.ok);
    const starts = [a, b].filter((r) =>
      r.stdout.includes("starting on"),
    ).length;
    expect(starts).toBe(1);
    const record = await readPidRecord(dir);
    expect(record.port).toBe(ports.terminal);
    expect(
      (await fetch(`http://127.0.0.1:${ports.terminal}/health`)).status,
    ).toBe(200);
  } finally {
    await stopThrowawayService(dir, ports.terminal);
    await rm(dir, { recursive: true, force: true });
  }
});

test("restart and ensure serialize on the same lock", async () => {
  const dir = await tempDir();
  const ports = scratchPorts();
  const extraEnv = await throwawayEnv(dir);
  try {
    const started = await runEnsure(dir, "terminal", ports, extraEnv);
    expect(started.code).toBe(SUPERVISOR_EXIT.ok);
    const before = await readPidRecord(dir);
    const [restart, ensure] = await Promise.all([
      runRestart(dir, "terminal", ports),
      runEnsure(dir, "terminal", ports, extraEnv),
    ]);
    expect(restart.code).toBe(SUPERVISOR_EXIT.ok);
    expect(ensure.code).toBe(SUPERVISOR_EXIT.ok);
    const after = await readPidRecord(dir);
    // Whichever got the lock first, restart ran exactly once and the
    // ensure never started a second copy.
    expect(after.pid).not.toBe(before.pid);
    expect(
      (await fetch(`http://127.0.0.1:${ports.terminal}/health`)).status,
    ).toBe(200);
  } finally {
    await stopThrowawayService(dir, ports.terminal);
    await rm(dir, { recursive: true, force: true });
  }
});

test("sleep and ensure serialize: a queued wake never double-starts", async () => {
  const dir = await tempDir();
  const ports = scratchPorts();
  const base = `http://127.0.0.1:${ports.terminal}`;
  const extraEnv = {
    ...(await throwawayEnv(dir)),
    SUPERVISOR_SLEEP_GRACE_MS: "0",
  };
  const post = async (action: string, args: unknown) => {
    const res = await fetch(`${base}/actions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action, args }),
    });
    expect(res.status).toBe(200);
    return (await res.json()) as { session: { id: string } };
  };
  // The sleep command's gate, read-only: true while a sleep holds the lock
  // and has opened its drain.
  const draining = async (): Promise<boolean> => {
    try {
      const res = await fetch(`${base}/internal/terminal/drain`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ op: "status" }),
        signal: AbortSignal.timeout(500),
      });
      return ((await res.json()) as { draining?: boolean }).draining === true;
    } catch {
      return false;
    }
  };
  const spawnCommand = (args: string[]) =>
    Bun.spawn({
      cmd: [process.execPath, join(import.meta.dir, "supervisor.ts"), ...args],
      cwd: repoRoot,
      env: {
        ...process.env,
        SUPERVISOR_DIR: dir,
        PORT: String(ports.app),
        TERMINAL_PORT: String(ports.terminal),
        SIDECAR_PORT: String(ports.sidecar),
        TERMINAL_SERVICE_URL: "",
        BRAIN_URL: "",
        OPENCODE_SERVICE_URL: "",
        SUPERVISOR_LOG_DIR: join(dir, "logs"),
        ...extraEnv,
      },
      stdout: "pipe",
      stderr: "pipe",
    });
  const collect = async (proc: ReturnType<typeof Bun.spawn>) => {
    const [stdout, stderr, code] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ]);
    return { code, stdout, stderr };
  };
  try {
    expect(
      (await runEnsure(dir, "terminal", ports, extraEnv)).code,
    ).toBe(SUPERVISOR_EXIT.ok);
    // Give the sleep rule real activity to measure, with no live session:
    // a real PTY shell emits its prompt shortly after opening.
    const opened = await post("openTerminalSession", {
      title: "Race",
      command: "shell",
    });
    const activityDeadline = Date.now() + 5_000;
    const active = async (): Promise<boolean> => {
      try {
        const res = await fetch(`${base}/internal/terminal/facts`, {
          signal: AbortSignal.timeout(500),
        });
        const body = (await res.json()) as {
          facts?: { lastActivityAt?: string | null };
        };
        return !!body.facts?.lastActivityAt;
      } catch {
        return false;
      }
    };
    while (Date.now() < activityDeadline && !(await active())) {
      await new Promise((r) => setTimeout(r, 50));
    }
    await post("closeTerminalSession", { id: opened.session.id });
    const before = await readPidRecord(dir);

    // Sleep first, and wait until it owns the lock and opened its drain;
    // the ensure then queues behind it. The ensure child never attaches a
    // socket, so it cannot cancel the drain: the sleep finishes its stop.
    const sleeper = spawnCommand(["sleep", "terminal"]);
    const deadline = Date.now() + 20_000;
    while (
      Date.now() < deadline &&
      sleeper.exitCode === null &&
      !(await draining())
    ) {
      await new Promise((r) => setTimeout(r, 50));
    }
    const ensurer = spawnCommand(["ensure", "terminal"]);
    const [slept, woken] = await Promise.all([
      collect(sleeper),
      collect(ensurer),
    ]);

    expect(slept.code).toBe(SUPERVISOR_EXIT.ok);
    expect(slept.stdout).toContain("asleep on");
    // The queued demand wakes it exactly once after the sleep released, and
    // the wake leaves no marker behind a live service.
    expect(woken.code).toBe(SUPERVISOR_EXIT.ok);
    expect(woken.stdout.split("starting on").length - 1).toBe(1);
    const after = await readPidRecord(dir);
    expect(after.pid).not.toBe(before.pid);
    expect((await fetch(`${base}/health`)).status).toBe(200);
    await expect(stat(join(dir, "terminal.asleep.json"))).rejects.toThrow();
  } finally {
    await stopThrowawayService(dir, ports.terminal);
    await rm(dir, { recursive: true, force: true });
  }
});

test("the lock releases on success and on throw", async () => {
  const dir = await tempDir();
  try {
    expect(await withSupervisorLock(async () => "ran", { dir })).toBe("ran");
    await expect(
      withSupervisorLock(
        async () => {
          throw new Error("boom");
        },
        { dir },
      ),
    ).rejects.toThrow("boom");
    expect(await withSupervisorLock(async () => "again", { dir })).toBe(
      "again",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the lock is exclusive across processes", async () => {
  const dir = await tempDir();
  const marker = join(dir, "held");
  const holder = await spawnLockHolder(dir, marker, 1_200);
  try {
    await waitForFile(marker);
    // A short wait fails loudly instead of racing the holder.
    let ran = false;
    await expect(
      withSupervisorLock(
        async () => {
          ran = true;
        },
        { dir, waitMs: 100 },
      ),
    ).rejects.toThrow("busy");
    expect(ran).toBe(false);
    // A patient waiter gets it after the holder finishes.
    const started = Date.now();
    expect(
      await withSupervisorLock(async () => "after", { dir, waitMs: 5_000 }),
    ).toBe("after");
    expect(Date.now() - started).toBeGreaterThanOrEqual(500);
  } finally {
    try {
      holder.kill();
    } catch {}
    await holder.exited;
    await rm(dir, { recursive: true, force: true });
  }
});

test("the lock is released when its holder is killed", async () => {
  const dir = await tempDir();
  const marker = join(dir, "held");
  const holder = await spawnLockHolder(dir, marker, 60_000);
  try {
    await waitForFile(marker);
    holder.kill(9);
    await holder.exited;
    expect(
      await withSupervisorLock(async () => "recovered", {
        dir,
        waitMs: 5_000,
      }),
    ).toBe("recovered");
  } finally {
    if (holder.exitCode === null) holder.kill(9);
    await holder.exited;
    await rm(dir, { recursive: true, force: true });
  }
});

test("an unknown piece is a usage error (exit 2)", () => {
  const proc = Bun.spawnSync({
    cmd: [
      process.execPath,
      join(import.meta.dir, "supervisor.ts"),
      "restart",
      "brain",
    ],
    cwd: repoRoot,
    stdout: "pipe",
    stderr: "pipe",
  });
  expect(proc.exitCode).toBe(SUPERVISOR_EXIT.usage);
});

// ---------------------------------------------------------------------------
// Sleep decision (pure; nothing acts on it yet)

const NOW = Date.parse("2026-12-22T12:00:00.000Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();
/** Fully idle facts, one millisecond past the default grace window. */
const idle = (over: Partial<SleepFacts> = {}): SleepFacts => ({
  liveSessions: 0,
  attachedSockets: 0,
  lastActivityAt: ago(TERMINAL_SLEEP_POLICY.graceMs + 1),
  ...over,
});

test("sleep: only pieces allowed to sleep are ever considered", () => {
  expect(SLEEPABLE_PIECES).not.toContain("main");
  expect(isSleepablePiece("terminal")).toBe(true);
  expect(isSleepablePiece("main")).toBe(false);
  expect(decidePieceSleep("main", idle(), NOW)).toEqual({
    action: "keep",
    reason: "not-sleepable",
  });
});

test("sleep: any live session or attached socket keeps the piece awake", () => {
  expect(decidePieceSleep("terminal", idle({ liveSessions: 1 }), NOW)).toEqual({
    action: "keep",
    reason: "live-sessions",
  });
  expect(decidePieceSleep("terminal", idle({ attachedSockets: 1 }), NOW)).toEqual({
    action: "keep",
    reason: "attached-sockets",
  });
  // A bad count is never read as zero.
  expect(
    decidePieceSleep("terminal", idle({ liveSessions: Number.NaN }), NOW),
  ).toEqual({ action: "keep", reason: "live-sessions" });
});

test("sleep: unknown activity never sleeps", () => {
  expect(decidePieceSleep("terminal", idle({ lastActivityAt: null }), NOW)).toEqual({
    action: "keep",
    reason: "unknown-activity",
  });
  expect(
    decidePieceSleep("terminal", idle({ lastActivityAt: "not a date" }), NOW),
  ).toEqual({ action: "keep", reason: "unknown-activity" });
});

test("sleep: grace window, its boundary, and clock skew", () => {
  const grace = TERMINAL_SLEEP_POLICY.graceMs;
  expect(
    decidePieceSleep("terminal", idle({ lastActivityAt: ago(grace - 1) }), NOW),
  ).toEqual({ action: "keep", reason: "grace" });
  expect(
    decidePieceSleep("terminal", idle({ lastActivityAt: ago(grace) }), NOW),
  ).toEqual({ action: "sleep", reason: "idle" });
  // A future timestamp (clock skew) is not proof of idleness.
  expect(
    decidePieceSleep(
      "terminal",
      idle({ lastActivityAt: new Date(NOW + 5_000).toISOString() }),
      NOW,
    ),
  ).toEqual({ action: "keep", reason: "grace" });
  expect(decidePieceSleep("terminal", idle(), Number.NaN)).toEqual({
    action: "keep",
    reason: "grace",
  });
});

test("sleep: an unusable policy keeps the piece awake", () => {
  expect(
    decidePieceSleep("terminal", idle(), NOW, { graceMs: Number.NaN }),
  ).toEqual({ action: "keep", reason: "grace" });
  expect(decidePieceSleep("terminal", idle(), NOW, { graceMs: -1 })).toEqual({
    action: "keep",
    reason: "grace",
  });
});

test("idle hysteresis: the zero-live clock starts, holds, and clears on demand", () => {
  const zero = {
    liveSessions: 0,
    attachedSockets: 0,
    lastActivityAt: new Date(NOW - 1).toISOString(),
  };
  expect(updateIdleSince(null, zero, NOW)).toBe(new Date(NOW).toISOString());
  const since = new Date(NOW - 5_000).toISOString();
  expect(updateIdleSince(since, zero, NOW)).toBe(since);
  expect(updateIdleSince(since, { ...zero, liveSessions: 1 }, NOW)).toBeNull();
  expect(updateIdleSince(since, { ...zero, attachedSockets: 1 }, NOW)).toBeNull();
  // A corrupt or future timestamp restarts the clock, never trusts it.
  expect(updateIdleSince("not a date", zero, NOW)).toBe(
    new Date(NOW).toISOString(),
  );
  expect(updateIdleSince(new Date(NOW + 1_000).toISOString(), zero, NOW)).toBe(
    new Date(NOW).toISOString(),
  );
});

test("sleep needs both a quiet window and continuous zero-live", () => {
  const grace = 60_000;
  const policy = { graceMs: grace };
  const facts = {
    liveSessions: 0,
    attachedSockets: 0,
    lastActivityAt: new Date(NOW - grace - 1).toISOString(),
  };
  expect(
    decidePieceSleepWithHysteresis(
      "terminal",
      facts,
      new Date(NOW - 1_000).toISOString(),
      NOW,
      policy,
    ),
  ).toEqual({ action: "keep", reason: "hysteresis" });
  expect(
    decidePieceSleepWithHysteresis(
      "terminal",
      facts,
      new Date(NOW - grace).toISOString(),
      NOW,
      policy,
    ),
  ).toEqual({ action: "sleep", reason: "idle" });
  expect(decidePieceSleepWithHysteresis("terminal", facts, null, NOW, policy)).toEqual(
    { action: "keep", reason: "hysteresis" },
  );
  // The base rule still wins over a long idle window.
  expect(
    decidePieceSleepWithHysteresis(
      "terminal",
      { ...facts, liveSessions: 1 },
      new Date(NOW - grace * 2).toISOString(),
      NOW,
      policy,
    ),
  ).toEqual({ action: "keep", reason: "live-sessions" });
});

// ---------------------------------------------------------------------------
// Crash restart (pure; nothing acts on it yet)

test("crash restart: only a stale pidfile is ever restarted", () => {
  for (const state of [
    "ok",
    "down",
    "asleep",
    "orphan",
    "unhealthy",
    "pid-mismatch",
    "stale+orphan",
  ] as const) {
    expect(decideCrashRestart(state, EMPTY_CRASH_HISTORY, NOW)).toEqual({
      action: "hold",
      reason: state,
    });
  }
  expect(decideCrashRestart("stale", EMPTY_CRASH_HISTORY, NOW)).toEqual({
    action: "restart",
    attempt: 1,
    reason: "crashed",
  });
});

test("crash restart: exponential backoff, capped", () => {
  const at = (attempts: number, elapsed: number) => ({
    attempts,
    lastAttemptAt: new Date(NOW - elapsed).toISOString(),
    streakStartedAt: new Date(NOW - elapsed - 1_000).toISOString(),
  });
  const base = CRASH_POLICY.backoffBaseMs;
  // The first attempt is immediate; the next waits one base interval.
  expect(decideCrashRestart("stale", at(1, 0), NOW)).toEqual({
    action: "wait",
    attempt: 2,
    waitMs: base,
    reason: "backoff",
  });
  expect(decideCrashRestart("stale", at(1, base / 2), NOW)).toEqual({
    action: "wait",
    attempt: 2,
    waitMs: base / 2,
    reason: "backoff",
  });
  expect(decideCrashRestart("stale", at(1, base), NOW)).toEqual({
    action: "restart",
    attempt: 2,
    reason: "crashed",
  });
  // Each further attempt doubles the wait...
  expect(decideCrashRestart("stale", at(2, 0), NOW)).toMatchObject({
    waitMs: base * 2,
  });
  expect(decideCrashRestart("stale", at(3, 0), NOW)).toMatchObject({
    waitMs: base * 4,
  });
  // ...up to the cap (a wide policy so the breaker doesn't mask it).
  const wide = { ...CRASH_POLICY, limit: 20 };
  expect(decideCrashRestart("stale", at(10, 0), NOW, wide)).toMatchObject({
    waitMs: CRASH_POLICY.backoffMaxMs,
  });
});

test("crash restart: the breaker holds a loop and retires after the window", () => {
  const atLimit = {
    attempts: CRASH_POLICY.limit,
    lastAttemptAt: new Date(NOW - 1_000).toISOString(),
    streakStartedAt: new Date(NOW - 5_000).toISOString(),
  };
  expect(decideCrashRestart("stale", atLimit, NOW)).toEqual({
    action: "hold",
    reason: "breaker",
  });
  // Quiet past the window: one fresh attempt is allowed again.
  expect(
    decideCrashRestart(
      "stale",
      {
        ...atLimit,
        lastAttemptAt: new Date(NOW - CRASH_POLICY.windowMs - 1).toISOString(),
      },
      NOW,
    ),
  ).toEqual({ action: "restart", attempt: 1, reason: "crashed" });
});

test("crash restart: attempts grow the streak; a start clears it", () => {
  let history = { ...EMPTY_CRASH_HISTORY };
  history = recordCrashAttempt(history, NOW);
  expect(history).toEqual({
    attempts: 1,
    lastAttemptAt: new Date(NOW).toISOString(),
    streakStartedAt: new Date(NOW).toISOString(),
  });
  history = recordCrashAttempt(history, NOW + 1_000);
  expect(history.attempts).toBe(2);
  expect(history.streakStartedAt).toBe(new Date(NOW).toISOString());
  // After the window a new streak starts at one.
  const later = NOW + CRASH_POLICY.windowMs + 2_000;
  history = recordCrashAttempt(history, later);
  expect(history.attempts).toBe(1);
  expect(history.streakStartedAt).toBe(new Date(later).toISOString());
  expect(clearCrashHistory()).toEqual(EMPTY_CRASH_HISTORY);
});

// ---------------------------------------------------------------------------
// Alive-but-unanswering restart (pure)

test("unhealthy restart: only unhealthy, only past the whole grace", () => {
  const grace = DEFAULT_UNHEALTHY_POLICY.graceMs;
  const since = (ago: number) => new Date(NOW - ago).toISOString();
  // No other state ever restarts here, however long it has lasted.
  for (const state of [
    "ok",
    "down",
    "asleep",
    "orphan",
    "stale",
    "stale+orphan",
    "pid-mismatch",
  ] as const) {
    expect(
      decideUnhealthyRestart(state, since(grace * 10), EMPTY_CRASH_HISTORY, NOW),
    ).toEqual({ action: "hold", reason: state });
  }
  // No clock yet, a future clock, or a clock inside the grace: wait.
  expect(
    decideUnhealthyRestart("unhealthy", null, EMPTY_CRASH_HISTORY, NOW),
  ).toEqual({ action: "wait", attempt: 1, waitMs: grace, reason: "grace" });
  expect(
    decideUnhealthyRestart("unhealthy", since(-1_000), EMPTY_CRASH_HISTORY, NOW),
  ).toMatchObject({ action: "wait", waitMs: grace, reason: "grace" });
  expect(
    decideUnhealthyRestart("unhealthy", since(1_000), EMPTY_CRASH_HISTORY, NOW),
  ).toEqual({
    action: "wait",
    attempt: 1,
    waitMs: grace - 1_000,
    reason: "grace",
  });
  // The whole grace elapsed: restart.
  expect(
    decideUnhealthyRestart("unhealthy", since(grace), EMPTY_CRASH_HISTORY, NOW),
  ).toEqual({ action: "restart", attempt: 1, reason: "unhealthy" });
  // An unusable policy holds, never restarts.
  expect(
    decideUnhealthyRestart("unhealthy", since(grace * 2), EMPTY_CRASH_HISTORY, NOW, {
      graceMs: Number.NaN,
    }),
  ).toEqual({ action: "hold", reason: "grace" });
});

test("unhealthy restart: shares the crash backoff and breaker", () => {
  const grace = DEFAULT_UNHEALTHY_POLICY.graceMs;
  const since = new Date(NOW - grace * 2).toISOString();
  const at = (attempts: number, elapsed: number) => ({
    attempts,
    lastAttemptAt: new Date(NOW - elapsed).toISOString(),
    streakStartedAt: new Date(NOW - elapsed - 1_000).toISOString(),
  });
  expect(decideUnhealthyRestart("unhealthy", since, at(1, 0), NOW)).toEqual({
    action: "wait",
    attempt: 2,
    waitMs: CRASH_POLICY.backoffBaseMs,
    reason: "backoff",
  });
  expect(
    decideUnhealthyRestart(
      "unhealthy",
      since,
      at(1, CRASH_POLICY.backoffBaseMs),
      NOW,
    ),
  ).toEqual({ action: "restart", attempt: 2, reason: "unhealthy" });
  expect(
    decideUnhealthyRestart("unhealthy", since, at(CRASH_POLICY.limit, 0), NOW),
  ).toEqual({ action: "hold", reason: "breaker" });
});

test("unhealthy clock: starts, holds, and clears on any other state", () => {
  const started = updateUnhealthySince(null, "unhealthy", NOW);
  expect(started).toBe(new Date(NOW).toISOString());
  // It holds while unhealthy continues...
  expect(updateUnhealthySince(started, "unhealthy", NOW + 5_000)).toBe(started);
  // ...and clears the moment the piece is anything else (recovered, dead,
  // asleep) so a later illness starts a fresh grace.
  for (const state of ["ok", "stale", "asleep", "down"] as const) {
    expect(updateUnhealthySince(started, state, NOW + 5_000)).toBeNull();
  }
  // A corrupt or future timestamp restarts the clock, never trusts it.
  expect(updateUnhealthySince("junk", "unhealthy", NOW)).toBe(
    new Date(NOW).toISOString(),
  );
  expect(
    updateUnhealthySince(new Date(NOW + 1_000).toISOString(), "unhealthy", NOW),
  ).toBe(new Date(NOW).toISOString());
});

// sidecarPort: explicit SIDECAR_PORT wins (deploy sets it per slot);
// otherwise the active slot's convention (blue 3012 / green 3022,
// legacy 3002) — an env-only probe kept answering on the legacy
// sidecar forever after a flip.
test("sidecarPort follows the active slot convention unless SIDECAR_PORT is set", async () => {
  const dir = await tempDir();
  const keys = [
    "SUPERVISOR_DIR",
    "SIDECAR_PORT",
    "BLUE_SIDECAR_PORT",
    "GREEN_SIDECAR_PORT",
  ] as const;
  const saved = new Map(keys.map((k) => [k, process.env[k]]));
  try {
    process.env.SUPERVISOR_DIR = dir;
    delete process.env.SIDECAR_PORT;
    delete process.env.BLUE_SIDECAR_PORT;
    delete process.env.GREEN_SIDECAR_PORT;
    expect(sidecarPort()).toBe(3002);
    await writeActiveSlot("blue", dir);
    expect(sidecarPort()).toBe(3012);
    process.env.BLUE_SIDECAR_PORT = "4012";
    expect(sidecarPort()).toBe(4012);
    delete process.env.BLUE_SIDECAR_PORT;
    await writeActiveSlot("green", dir);
    expect(sidecarPort()).toBe(3022);
    process.env.GREEN_SIDECAR_PORT = "4022";
    expect(sidecarPort()).toBe(4022);
    process.env.SIDECAR_PORT = "3456";
    expect(sidecarPort()).toBe(3456);
    delete process.env.SIDECAR_PORT;
    // Slot-dir env (a slot main/supervisor process: SUPERVISOR_DIR
    // points INTO green/, pointer lives at the parent root): the
    // convention still resolves — regression for the post-flip
    // restart abort where portsFor probed legacy 3002.
    process.env.SUPERVISOR_DIR = join(dir, "green");
    expect(sidecarPort()).toBe(4022);
    process.env.SUPERVISOR_DIR = join(dir, "blue");
    expect(sidecarPort()).toBe(3012);
    process.env.BLUE_SIDECAR_PORT = "4012";
    expect(sidecarPort()).toBe(4012);
  } finally {
    for (const k of keys) {
      const v = saved.get(k);
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await rm(dir, { recursive: true, force: true });
  }
});

// defaultPortFor("main"): with no pidfile record (e.g. after a machine
// reboot), a plain ensure must spawn the ACTIVE slot's main on its
// convention port — env PORT wins, then blue 3010 / green 3020 by
// state-dir basename (root env resolves through the pointer; slot-dir
// env names it directly), legacy 3000 otherwise.
test("defaultPortFor main follows the active slot convention", async () => {
  const dir = await tempDir();
  const keys = [
    "SUPERVISOR_DIR",
    "PORT",
    "BLUE_APP_PORT",
    "GREEN_APP_PORT",
  ] as const;
  const saved = new Map(keys.map((k) => [k, process.env[k]]));
  try {
    process.env.SUPERVISOR_DIR = dir;
    delete process.env.PORT;
    delete process.env.BLUE_APP_PORT;
    delete process.env.GREEN_APP_PORT;
    expect(defaultPortFor("main")).toBe(3000);
    await writeActiveSlot("blue", dir);
    expect(defaultPortFor("main")).toBe(3010);
    process.env.BLUE_APP_PORT = "4010";
    expect(defaultPortFor("main")).toBe(4010);
    delete process.env.BLUE_APP_PORT;
    await writeActiveSlot("green", dir);
    expect(defaultPortFor("main")).toBe(3020);
    // Slot-dir env (the post-reboot ensure shape).
    process.env.SUPERVISOR_DIR = join(dir, "green");
    expect(defaultPortFor("main")).toBe(3020);
    process.env.PORT = "3456";
    expect(defaultPortFor("main")).toBe(3456);
    // Terminal/frontdoor defaults are convention-free and unchanged.
    expect(defaultPortFor("terminal")).toBe(3001);
    expect(defaultPortFor("frontdoor")).toBe(3080);
  } finally {
    for (const k of keys) {
      const v = saved.get(k);
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await rm(dir, { recursive: true, force: true });
  }
});
