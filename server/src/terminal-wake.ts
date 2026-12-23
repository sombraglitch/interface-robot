// Demand-only wake for the detached terminal service.
//
// The main server proxies terminal WebSockets to the terminal service when
// TERMINAL_SERVICE_URL is set. This module makes that proxy a demand signal:
// when a terminal socket arrives and the service does not answer, it runs the
// supervisor's `ensure terminal` once (coalesced, bounded), then polls the
// health endpoint briefly before giving up.
//
// It never stops the service and never spawns a PTY session: `ensure` only
// starts the service when it is genuinely absent (it refuses an orphan port,
// a mismatched PID, or an unhealthy process). A browser connecting is the
// user's demand, not the agent's unasked terminal channel.
//
// The bound is on waiting, never on the child: a timed-out ensure is left to
// finish (it may hold the supervisor lock mid-start, and killing it there
// would release the lock while a half-started piece is booting).

import { join } from "node:path";

/** How long the wake waits for the ensure child. This is a wait bound, not a
 *  kill: the child keeps running to completion if it outlives it. Longer than
 *  the supervisor's lock wait (25 s) plus a piece's start timeout (15 s), so
 *  a normal ensure finishes inside it even behind a tick or a sleep. */
export const WAKE_TIMEOUT_MS = 45_000;
export const READY_WAIT_MS = 10_000;
const READY_POLL_MS = 250;
const HEALTH_TIMEOUT_MS = 750;

type Env = Record<string, string | undefined>;

interface SpawnedChild {
  exited: Promise<number>;
  kill: (signal?: number) => void;
}

type SpawnFn = (cmd: string[], env: Env) => SpawnedChild;

export interface TerminalWakeOptions {
  /** ws:// or http:// base of the terminal service. */
  terminalUrl: string;
  /** Budget for the ensure child. */
  timeoutMs?: number;
  /** How long to poll health after ensure reports success. */
  readyWaitMs?: number;
  /** Injection points for tests. */
  spawn?: SpawnFn;
  reachable?: (url: string, timeoutMs?: number) => Promise<boolean>;
}

function httpBase(terminalUrl: string): string {
  return terminalUrl.replace(/^ws/, "http").replace(/\/+$/, "");
}

/** One meaning of healthy, matching the supervisor: HTTP 200 on /health. */
export async function terminalHealthy(
  terminalUrl: string,
  timeoutMs = HEALTH_TIMEOUT_MS,
): Promise<boolean> {
  try {
    const res = await fetch(`${httpBase(terminalUrl)}/health`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    return res.ok;
  } catch {
    return false;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let inFlight: Promise<boolean> | null = null;

/** Wake the service once; concurrent callers share the same attempt. */
export function wakeTerminalService(
  opts: TerminalWakeOptions,
): Promise<boolean> {
  if (!inFlight) {
    inFlight = spawnEnsure(opts).finally(() => {
      inFlight = null;
    });
  }
  return inFlight;
}

async function spawnEnsure(opts: TerminalWakeOptions): Promise<boolean> {
  const timeoutMs = opts.timeoutMs ?? WAKE_TIMEOUT_MS;
  const port = new URL(httpBase(opts.terminalUrl)).port;
  const env: Env = { ...process.env, ...(port ? { TERMINAL_PORT: port } : {}) };
  const spawn: SpawnFn =
    opts.spawn ??
    ((cmd, childEnv) => {
      const proc = Bun.spawn({
        cmd,
        env: childEnv,
        cwd: join(import.meta.dir, "../.."),
        stdout: "ignore",
        stderr: "ignore",
      });
      return { exited: proc.exited, kill: (signal) => proc.kill(signal) };
    });
  const child = spawn(
    [
      process.execPath,
      join(import.meta.dir, "../../scripts/supervisor.ts"),
      "ensure",
      "terminal",
    ],
    env,
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<"timeout">((resolve) => {
    timer = setTimeout(() => resolve("timeout"), timeoutMs);
  });
  try {
    // Never kill the child on timeout: it may hold the supervisor lock in
    // the middle of a start, and a killed holder lets a second copy start.
    const result = await Promise.race([child.exited, timedOut]);
    return result !== "timeout" && result === 0;
  } finally {
    clearTimeout(timer);
  }
}

/** Demand entry: healthy now, or wake then poll (bounded). */
export async function ensureTerminalForDemand(
  opts: TerminalWakeOptions,
): Promise<boolean> {
  const reachable = opts.reachable ?? terminalHealthy;
  if (await reachable(opts.terminalUrl)) return true;
  if (!(await wakeTerminalService(opts))) return false;
  const deadline = Date.now() + (opts.readyWaitMs ?? READY_WAIT_MS);
  while (Date.now() < deadline) {
    if (await reachable(opts.terminalUrl)) return true;
    await sleep(READY_POLL_MS);
  }
  return false;
}
