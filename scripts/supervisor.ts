// The supervisor CLI: read-only status, and one restartable piece.
//
//   bun ./scripts/supervisor.ts status [--json]
//   bun ./scripts/supervisor.ts restart terminal
//
// `status` is docs/supervisor-detachment-audit.md Slice A (pidfiles +
// connectivity probe). `restart terminal` is Slice B for exactly one piece:
// it stops the recorded terminal service, starts it again detached, and
// waits for its health endpoint before reporting. It never touches the main
// server, the sidecar, or the brain.
//
// A terminal restart ends its live PTY sessions; the remembered tabs relaunch
// when a terminal view reconnects. That is stated before it happens.

import { spawn } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { join } from "node:path";
import { isPidAlive, readPidfile, supervisorDir } from "../server/src/pidfile";
import { reach } from "./connectivity";

const STOP_TIMEOUT_MS = 8000;
const START_TIMEOUT_MS = 15000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitForExit(pid: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isPidAlive(pid)) return true;
    await sleep(100);
  }
  return !isPidAlive(pid);
}

async function restartTerminal(): Promise<boolean> {
  const record = await readPidfile("terminal");
  if (!record) {
    console.error(
      `supervisor: no terminal pidfile in ${supervisorDir()} — start the terminal service once first.`,
    );
    return false;
  }
  if (!isPidAlive(record.pid)) {
    console.error(
      `supervisor: terminal pidfile names ${record.pid}, which is not running; refusing to guess.`,
    );
    return false;
  }
  const port = record.port;
  const healthUrl = `http://127.0.0.1:${port}/health`;
  const before = await reach(healthUrl);
  console.log(
    `terminal: pid ${record.pid} on :${port} (health ${before.status ?? before.error ?? "down"})`,
  );
  console.log(
    "terminal: restarting ends its live PTY sessions; remembered tabs relaunch when a terminal view reconnects.",
  );

  try {
    process.kill(record.pid, "SIGTERM");
  } catch (err) {
    console.error(
      `supervisor: could not stop ${record.pid}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return false;
  }
  if (!(await waitForExit(record.pid, STOP_TIMEOUT_MS))) {
    console.error(
      `supervisor: terminal pid ${record.pid} did not stop within ${STOP_TIMEOUT_MS}ms; not starting a second copy.`,
    );
    return false;
  }

  // Let the old listener release the port before starting the new one.
  for (let i = 0; i < 20; i++) {
    if (!(await reach(healthUrl, 300)).reachable) break;
    await sleep(150);
  }

  const logFile = join(
    process.env.SUPERVISOR_LOG_DIR ?? "/tmp/opencode",
    "terminal-service.log",
  );
  const logFd = openSync(logFile, "a");
  const child = spawn(process.execPath, ["run", "terminal"], {
    cwd: process.cwd(),
    detached: true,
    stdio: ["ignore", logFd, logFd],
    env: {
      ...process.env,
      SUPERVISOR_DIR: supervisorDir(),
      TERMINAL_PORT: String(port),
    },
  });
  child.unref();
  closeSync(logFd);

  const deadline = Date.now() + START_TIMEOUT_MS;
  let next = null;
  let after = null;
  while (Date.now() < deadline) {
    next = await readPidfile("terminal");
    if (next && next.pid !== record.pid) {
      after = await reach(healthUrl);
      if (after.reachable && after.status === 200) break;
    }
    await sleep(200);
  }
  after ??= await reach(healthUrl);
  const ok =
    !!next &&
    next.pid !== record.pid &&
    !!after &&
    after.reachable &&
    after.status === 200;
  console.log(
    `terminal: ${ok ? "ok" : "FAILED"} pid ${next?.pid ?? "?"} on :${port} (health ${
      after?.status ?? after?.error ?? "down"
    })`,
  );
  return ok;
}

const [command, piece] = process.argv.slice(2);

if (command === "status") {
  await import("./supervisor-status");
} else if (command === "restart") {
  if (piece !== "terminal") {
    console.error("supervisor: restart supports only 'terminal'.");
    process.exit(2);
  }
  process.exit((await restartTerminal()) ? 0 : 1);
} else {
  console.error(
    "usage: supervisor.ts status [--json] | supervisor.ts restart terminal",
  );
  process.exit(2);
}
