// The supervisor CLI: read-only status, and restartable pieces.
//
//   bun ./scripts/supervisor.ts status [--json]
//   bun ./scripts/supervisor.ts restart terminal
//   bun ./scripts/supervisor.ts restart main
//
// `status` is docs/supervisor-detachment-audit.md Slice A (pidfiles +
// connectivity probe). `restart <piece>` is Slice B: it stops the recorded
// process, starts it again detached, and waits for health before reporting.
// It restarts exactly one piece:
//   - terminal: the PTY service. Its live sessions end; remembered tabs
//     relaunch when a terminal view reconnects.
//   - main: the app server and its in-process sidecar. In-flight passes are
//     interrupted; the terminal service (a separate process) is untouched.
// The warning is printed before anything stops.

import { spawn } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { join } from "node:path";
import {
  isPidAlive,
  readPidfile,
  supervisorDir,
  type SupervisedPiece,
} from "../server/src/pidfile";
import { reach } from "./connectivity";

const STOP_TIMEOUT_MS = 8000;
const START_TIMEOUT_MS = 15000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Health {
  ok: boolean;
  label: string;
}

interface PieceConfig {
  piece: SupervisedPiece;
  /** Arguments to this Bun binary, e.g. ["run", "start"]. */
  command: string[];
  logFile: string;
  warning: string;
  health: (port: number) => Promise<Health>;
}

async function httpHealth(url: string): Promise<Health> {
  const r = await reach(url);
  return {
    ok: r.reachable && r.status === 200,
    label: String(r.status ?? r.error ?? "down"),
  };
}

async function terminalHealth(port: number): Promise<Health> {
  const h = await httpHealth(`http://127.0.0.1:${port}/health`);
  return { ok: h.ok, label: `health ${h.label}` };
}

async function mainHealth(port: number): Promise<Health> {
  const sidecarPort = Number(process.env.SIDECAR_PORT ?? 3002);
  const [app, sidecar] = await Promise.all([
    httpHealth(`http://127.0.0.1:${port}/health`),
    httpHealth(`http://127.0.0.1:${sidecarPort}/api/health`),
  ]);
  return {
    ok: app.ok && sidecar.ok,
    label: `app ${app.label} · sidecar ${sidecar.label}`,
  };
}

const PIECES: Record<string, PieceConfig> = {
  terminal: {
    piece: "terminal",
    command: ["run", "terminal"],
    logFile: "terminal-service.log",
    warning:
      "terminal: restarting ends its live PTY sessions; remembered tabs relaunch when a terminal view reconnects.",
    health: terminalHealth,
  },
  main: {
    piece: "main",
    command: ["run", "start"],
    logFile: "ir-server.log",
    warning:
      "main: restarting restarts the app server and its sidecar and interrupts in-flight passes; the terminal service is a separate process and stays up.",
    health: mainHealth,
  },
};

async function waitForExit(pid: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isPidAlive(pid)) return true;
    await sleep(100);
  }
  return !isPidAlive(pid);
}

async function restartPiece(cfg: PieceConfig): Promise<boolean> {
  const name = cfg.piece;
  const record = await readPidfile(name);
  if (!record) {
    console.error(
      `supervisor: no ${name} pidfile in ${supervisorDir()} — start it once first.`,
    );
    return false;
  }
  if (!isPidAlive(record.pid)) {
    console.error(
      `supervisor: ${name} pidfile names ${record.pid}, which is not running; refusing to guess.`,
    );
    return false;
  }
  const port = record.port;
  const before = await cfg.health(port);
  console.log(
    `${name}: pid ${record.pid} on :${port} (${before.label})`,
  );
  console.log(cfg.warning);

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
      `supervisor: ${name} pid ${record.pid} did not stop within ${STOP_TIMEOUT_MS}ms; not starting a second copy.`,
    );
    return false;
  }

  // Let the old listeners release their ports before starting the new copy.
  for (let i = 0; i < 20; i++) {
    if (!(await cfg.health(port)).ok) break;
    await sleep(150);
  }

  const logFd = openSync(
    join(process.env.SUPERVISOR_LOG_DIR ?? "/tmp/opencode", cfg.logFile),
    "a",
  );
  const child = spawn(process.execPath, cfg.command, {
    cwd: process.cwd(),
    detached: true,
    stdio: ["ignore", logFd, logFd],
    env: {
      ...process.env,
      SUPERVISOR_DIR: supervisorDir(),
      ...(name === "terminal"
        ? { TERMINAL_PORT: String(port) }
        : { PORT: String(port) }),
    },
  });
  child.unref();
  closeSync(logFd);

  const deadline = Date.now() + START_TIMEOUT_MS;
  let next = null;
  let after: Health | null = null;
  while (Date.now() < deadline) {
    next = await readPidfile(name);
    if (next && next.pid !== record.pid) {
      after = await cfg.health(port);
      if (after.ok) break;
    }
    await sleep(200);
  }
  after ??= await cfg.health(port);
  const ok = !!next && next.pid !== record.pid && !!after && after.ok;
  console.log(
    `${name}: ${ok ? "ok" : "FAILED"} pid ${next?.pid ?? "?"} on :${port} (${after?.label ?? "down"})`,
  );
  return ok;
}

const [command, piece] = process.argv.slice(2);

if (command === "status") {
  await import("./supervisor-status");
} else if (command === "restart") {
  const cfg = piece ? PIECES[piece] : undefined;
  if (!cfg) {
    console.error("supervisor: restart supports 'main' or 'terminal'.");
    process.exit(2);
  }
  process.exit((await restartPiece(cfg)) ? 0 : 1);
} else {
  console.error(
    "usage: supervisor.ts status [--json] | supervisor.ts restart main|terminal",
  );
  process.exit(2);
}
