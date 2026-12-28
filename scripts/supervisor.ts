// The supervisor CLI: read-only status, restartable pieces, and ensure.
//
//   bun ./scripts/supervisor.ts status [--json]
//   bun ./scripts/supervisor.ts ensure main|terminal|frontdoor
//   bun ./scripts/supervisor.ts restart main|terminal|frontdoor
//
// `status` is docs/supervisor-detachment-audit.md Slice A (pidfiles +
// connectivity probe). `restart <piece>` is Slice B: it stops the recorded
// process, starts it again detached, and waits for health before reporting.
// It restarts exactly one piece:
//   - terminal: the PTY service. Its live sessions end; remembered tabs
//     relaunch when a terminal view reconnects.
//   - main: the app server and its in-process sidecar. In-flight passes are
//     interrupted; the terminal service (a separate process) is untouched.
//   - frontdoor: the stable blue/green door on FRONT_PORT. In-flight
//     proxied connections drop; the slot servers behind it are untouched.
//     Its pidfile lives at the slots root and its health is its own
//     /healthz, never the proxied backend's /health.
// `ensure <piece>` starts a piece only when it is genuinely absent. It is a
// no-op when the piece is healthy, and it refuses an orphan port, a mismatched
// PID, or an unhealthy process rather than adopting or killing something it
// did not start. `ensure` and `restart` share one cross-process lock, so two
// supervisor commands never decide at the same time.
//
// The warning is printed before anything stops. Safety before the kill:
// the recorded PID must still be the piece's program, and no new copy starts
// while the old ports still answer.

import { spawn } from "node:child_process";
import { closeSync, openSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import {
  isPidAlive,
  isSupervisedPiece,
  readAsleepMarker,
  readPidfile,
  removeAsleepMarker,
  SUPERVISED_PIECES,
  supervisorDir,
  writeAsleepMarker,
  type SupervisedPiece,
} from "../server/src/pidfile";
import { slotsRoot } from "../server/src/slots";
import { reach } from "./connectivity";
import {
  classifyPiece,
  decideCrashRestart,
  decidePieceSleepWithHysteresis,
  decideUnhealthyRestart,
  DEFAULT_UNHEALTHY_POLICY,
  defaultPortFor,
  healthFromReach,
  isSleepablePiece,
  PIECE_PROGRAMS,
  pidMatchesPieceProgram,
  processCmdline,
  recordCrashAttempt,
  sidecarPort,
  SUPERVISOR_EXIT,
  TERMINAL_SLEEP_POLICY,
  updateIdleSince,
  updateUnhealthySince,
  withSupervisorLock,
  type Health,
  type SleepFacts,
  type SleepPolicy,
  type UnhealthyPolicy,
} from "./supervisor-contract";
import { crashHistoryFor, setCrashHistory } from "./crash-state";
import { readIdleState, setIdleSince } from "./idle-state";
import { readUnhealthyState, setUnhealthySince } from "./unhealthy-state";
import { logSupervisorEvent } from "./supervisor-log";

/** This checkout's root (scripts/ -> repo root): piece spawns anchor
 *  here regardless of the invoker's cwd (see spawnAndWait). */
const REPO_ROOT = resolve(import.meta.dir, "..");

const STOP_TIMEOUT_MS = 8000;
const START_TIMEOUT_MS = 15000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface PieceConfig {
  piece: SupervisedPiece;
  /** Arguments to this Bun binary, e.g. ["run", "start"]. */
  command: string[];
  logFile: string;
  warning: string;
  health: (port: number) => Promise<Health>;
}

async function httpHealth(url: string): Promise<Health> {
  return healthFromReach(await reach(url));
}

async function terminalHealth(port: number): Promise<Health> {
  const h = await httpHealth(`http://127.0.0.1:${port}/health`);
  return { ...h, label: `health ${h.label}` };
}

/** The door's own liveness, never proxied: /healthz answers in the
 *  door process itself, so a dead backend reads healthy here (the
 *  door is up; its target is another piece's problem). */
async function frontDoorHealth(port: number): Promise<Health> {
  const h = await httpHealth(`http://127.0.0.1:${port}/healthz`);
  return { ...h, label: `door ${h.label}` };
}

async function mainHealth(port: number): Promise<Health> {
  const [app, sidecar] = await Promise.all([
    httpHealth(`http://127.0.0.1:${port}/health`),
    httpHealth(`http://127.0.0.1:${sidecarPort()}/api/health`),
  ]);
  return {
    ok: app.ok && sidecar.ok,
    reachable: app.reachable,
    label: `app ${app.label} · sidecar ${sidecar.label}`,
  };
}

const PIECES: Record<SupervisedPiece, PieceConfig> = {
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
  frontdoor: {
    piece: "frontdoor",
    command: ["./scripts/front-door.ts"],
    logFile: "front-door.log",
    warning:
      "frontdoor: restarting drops in-flight proxied connections through the stable port; the slot servers behind it are untouched and traffic resumes as soon as the door is back.",
    health: frontDoorHealth,
  },
};

/** Every port a piece binds: the app/terminal port, plus the sidecar for main. */
function portsFor(name: SupervisedPiece, port: number): number[] {
  return [
    ...new Set(name === "main" ? [port, sidecarPort()] : [port]),
  ];
}

async function anyAnswering(ports: number[]): Promise<boolean> {
  const answers = await Promise.all(
    ports.map(
      async (p) => (await reach(`http://127.0.0.1:${p}/health`)).reachable,
    ),
  );
  return answers.some(Boolean);
}

async function waitForExit(pid: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isPidAlive(pid)) return true;
    await sleep(100);
  }
  return !isPidAlive(pid);
}

/**
 * The SIDECAR_PORT to inject when spawning main, or undefined to leave
 * the environment as-is. An explicit SIDECAR_PORT wins (deploy sets it
 * per slot). Otherwise the slot convention: spawning into blue/green
 * must bind that slot's sidecar port — without this, a plain restart
 * after a flip defaulted the sidecar to legacy 3002, colliding with
 * the still-running legacy copy and leaving the slot sidecar-less.
 * Legacy layout (state dir is the root) returns undefined: the
 * server's own 3002 default is already correct there.
 */
function sidecarPortForSpawn(): number | undefined {
  if (process.env.SIDECAR_PORT) return undefined;
  const base = basename(supervisorDir());
  if (base === "blue") return Number(process.env.BLUE_SIDECAR_PORT ?? 3012);
  if (base === "green") return Number(process.env.GREEN_SIDECAR_PORT ?? 3022);
  return undefined;
}

/** Spawn one detached copy and wait until a fresh pidfile owner is healthy. */

async function spawnAndWait(
  cfg: PieceConfig,
  port: number,
  previousPid: number | null,
): Promise<boolean> {
  const name = cfg.piece;
  const logDir = process.env.SUPERVISOR_LOG_DIR ?? "/tmp/opencode";
  await mkdir(logDir, { recursive: true });
  const logFd = openSync(join(logDir, cfg.logFile), "a");
  // Spawn anchored at the repo root, never the invoker's cwd: piece
  // commands are repo-relative (`bun run start`, `./scripts/...`)
  // and the child's Bun .env autoload must find THIS checkout's .env.
  // An operator/agent shell in another directory previously spawned
  // the wrong checkout's code (or nothing) with a foreign .env.
  const child = spawn(process.execPath, cfg.command, {
    cwd: REPO_ROOT,
    detached: true,
    stdio: ["ignore", logFd, logFd],
    env: {
      ...process.env,
      // The front door's pidfile lives at the slots root (it is
      // slot-agnostic); every other piece resolves its slot dir.
      SUPERVISOR_DIR: name === "frontdoor" ? slotsRoot() : supervisorDir(),
      ...(name === "terminal"
        ? { TERMINAL_PORT: String(port) }
        : name === "frontdoor"
          ? { FRONT_PORT: String(port) }
          : {
              PORT: String(port),
              ...(name === "main" && sidecarPortForSpawn() !== undefined
                ? { SIDECAR_PORT: String(sidecarPortForSpawn()) }
                : {}),
            }),
    },
  });
  child.unref();
  closeSync(logFd);

  const deadline = Date.now() + START_TIMEOUT_MS;
  let next = null;
  let after: Health | null = null;
  while (Date.now() < deadline) {
    next = await readPidfile(name);
    if (next && next.pid !== previousPid) {
      after = await cfg.health(port);
      if (after.ok) break;
    }
    await sleep(200);
  }
  after ??= await cfg.health(port);
  const ok = !!next && next.pid !== previousPid && !!after && after.ok;
  console.log(
    `${name}: ${ok ? "ok" : "FAILED"} pid ${next?.pid ?? "?"} on :${port} (${after?.label ?? "down"})`,
  );
  return ok;
}

/**
 * Spawn for a restart, with ONE immediate retry when the first spawn
 * crashed on startup (pidfile pid dead, or no pidfile ever written):
 * transient startup failures — the dying copy still holding the DB
 * lock, ports still releasing — usually clear by the second spawn.
 * An alive-but-unhealthy copy is never respawned over (that is the
 * tick's grace path, and a second copy would only collide with it).
 */
async function spawnWithStartupRetry(
  cfg: PieceConfig,
  port: number,
  previousPid: number | null,
): Promise<boolean> {
  const ok = await spawnAndWait(cfg, port, previousPid);
  if (ok) return true;
  const failed = await readPidfile(cfg.piece);
  if (failed && isPidAlive(failed.pid)) return false;
  console.error(
    `supervisor: ${cfg.piece} crashed on startup; retrying once.`,
  );
  logSupervisorEvent({
    event: "restart",
    piece: cfg.piece,
    reason: "startup-retry",
    pid: failed?.pid,
  });
  return spawnAndWait(cfg, port, failed?.pid ?? previousPid);
}

async function restartPiece(cfg: PieceConfig): Promise<boolean> {
  const name = cfg.piece;
  const record = await readPidfile(name);
  const asleep = await readAsleepMarker(name);
  // An intentionally stopped piece has no pidfile: start it, don't look for
  // something to kill. A live process or an answering port makes the marker
  // stale, and the normal path (or its refusal) wins.
  if (asleep && !record) {
    const port = defaultPortFor(name);
    const ports = portsFor(name, port);
    if (await anyAnswering(ports)) {
      console.error(
        `supervisor: ${name} is marked asleep but ports ${ports.join(", ")} answer; refusing to start a second copy.`,
      );
      logSupervisorEvent({ event: "refusal", piece: name, reason: "ports-held" });
      return false;
    }
    console.log(`${name}: asleep since ${asleep.since}; starting on :${port}`);
    const ok = await spawnWithStartupRetry(cfg, port, null);
    if (ok) await removeAsleepMarker(name);
    if (ok) await setIdleSince(name, null);
    if (ok) await setUnhealthySince(name, null);
    if (ok) await cancelDrainQuietly(name, port);
    if (ok) {
      logSupervisorEvent({
        event: "restart", piece: name, port,
        pid: (await readPidfile(name))?.pid,
      });
    }
    return ok;
  }
  if (!record) {
    console.error(
      `supervisor: no ${name} pidfile in ${supervisorDir()} — start it once first.`,
    );
    logSupervisorEvent({ event: "refusal", piece: name, reason: "no-pidfile" });
    return false;
  }
  if (!isPidAlive(record.pid)) {
    console.error(
      `supervisor: ${name} pidfile names ${record.pid}, which is not running; refusing to guess.`,
    );
    logSupervisorEvent({ event: "refusal", piece: name, reason: "pid-dead" });
    return false;
  }
  // A PID can be recycled. Kill only when the command line still names the
  // piece's program; an unreadable command line fails closed.
  const line = await processCmdline(record.pid);
  if (!(await pidMatchesPieceProgram(record.pid, name))) {
    console.error(
      `supervisor: ${name} pidfile names ${record.pid}, but ${
        line
          ? `its command line is not ${PIECE_PROGRAMS[name]} (${line})`
          : "its command line is unreadable"
      }; refusing to kill it.`,
    );
    logSupervisorEvent({ event: "refusal", piece: name, reason: "pid-mismatch" });
    return false;
  }
  const port = record.port;
  const before = await cfg.health(port);
  console.log(`${name}: pid ${record.pid} on :${port} (${before.label})`);
  console.log(cfg.warning);

  try {
    process.kill(record.pid, "SIGTERM");
  } catch (err) {
    console.error(
      `supervisor: could not stop ${record.pid}: ${err instanceof Error ? err.message : String(err)}`,
    );
    logSupervisorEvent({ event: "refusal", piece: name, reason: "stop-failed" });
    return false;
  }
  if (!(await waitForExit(record.pid, STOP_TIMEOUT_MS))) {
    // Escalation: the piece ignored SIGTERM. Re-verify identity before
    // SIGKILL — the PID may have exited and been recycled during the
    // wait — using the same fail-closed program check as the first
    // stop. Only a re-verified piece is ever escalated against.
    const stillLine = await processCmdline(record.pid);
    if (!(await pidMatchesPieceProgram(record.pid, name))) {
      console.error(
        `supervisor: ${name} pid ${record.pid} did not stop within ${STOP_TIMEOUT_MS}ms and no longer names ${PIECE_PROGRAMS[name]} (${stillLine || "unreadable"}); refusing to escalate.`,
      );
      logSupervisorEvent({
        event: "refusal",
        piece: name,
        reason: "stop-timeout-escalation-refused",
      });
      return false;
    }
    console.error(
      `supervisor: ${name} pid ${record.pid} ignored SIGTERM for ${STOP_TIMEOUT_MS}ms; escalating to SIGKILL (program re-verified).`,
    );
    logSupervisorEvent({
      event: "restart",
      piece: name,
      reason: "sigterm-escalation",
      pid: record.pid,
    });
    try {
      process.kill(record.pid, "SIGKILL");
    } catch (err) {
      console.error(
        `supervisor: could not SIGKILL ${record.pid}: ${err instanceof Error ? err.message : String(err)}`,
      );
      logSupervisorEvent({ event: "refusal", piece: name, reason: "stop-failed" });
      return false;
    }
    if (!(await waitForExit(record.pid, STOP_TIMEOUT_MS))) {
      console.error(
        `supervisor: ${name} pid ${record.pid} did not stop even after SIGKILL; not starting a second copy.`,
      );
      logSupervisorEvent({ event: "refusal", piece: name, reason: "stop-timeout" });
      return false;
    }
  }

  // No second copy: wait for every port this piece binds to stop answering,
  // and abort (never spawn) if one is still held by something else.
  const portsToRelease = portsFor(name, port);
  let released = !(await anyAnswering(portsToRelease));
  for (let i = 0; i < 20 && !released; i++) {
    await sleep(150);
    released = !(await anyAnswering(portsToRelease));
  }
  if (!released) {
    console.error(
      `supervisor: ports ${portsToRelease.join(", ")} still answer after ${name} stopped; not starting a second copy.`,
    );
    logSupervisorEvent({ event: "refusal", piece: name, reason: "ports-held" });
    return false;
  }

  const ok = await spawnWithStartupRetry(cfg, port, record.pid);
  if (ok) await setIdleSince(name, null);
  if (ok) await cancelDrainQuietly(name, port);
  if (ok) {
    logSupervisorEvent({
      event: "restart", piece: name, port,
      pid: (await readPidfile(name))?.pid,
    });
  }
  return ok;
}

/**
 * Start a piece only when it is absent. The caller holds the supervisor
 * lock. Healthy: no-op. Orphan, mismatched PID, unhealthy: refuse and report.
 */
async function ensurePiece(cfg: PieceConfig): Promise<boolean> {
  const name = cfg.piece;
  const record = await readPidfile(name);
  const asleep = await readAsleepMarker(name);
  const port = record?.port ?? defaultPortFor(name);
  const alive = record ? isPidAlive(record.pid) : false;
  const health = await cfg.health(port);
  const state = classifyPiece({
    hasRecord: !!record,
    alive,
    // Ensure fails closed: an unreadable command line is not trusted.
    cmdlineMismatch:
      !!record &&
      alive &&
      !(await pidMatchesPieceProgram(record.pid, name)),
    health,
    asleep: !!asleep,
    canSleep: isSleepablePiece(name),
  });

  switch (state) {
    case "ok":
      console.log(
        `${name}: ok pid ${record?.pid} on :${port} (${health.label})`,
      );
      // A healthy observation retires a stale unhealthy clock even when
      // no tick ran in between.
      if ((await readUnhealthyState()).pieces[name]?.unhealthySince) {
        await setUnhealthySince(name, null);
      }
      return true;
    case "pid-mismatch": {
      const line = record ? await processCmdline(record.pid) : "";
      console.error(
        `supervisor: ${name} pidfile names ${record?.pid}, but ${
          line
            ? `its command line is not ${PIECE_PROGRAMS[name]} (${line})`
            : "its command line is unreadable"
        }; refusing to adopt it.`,
      );
      logSupervisorEvent({ event: "refusal", piece: name, reason: "pid-mismatch" });
      return false;
    }
    case "unhealthy":
      console.error(
        `supervisor: ${name} is running (pid ${record?.pid}) but unhealthy (${health.label}); use restart ${name}.`,
      );
      logSupervisorEvent({ event: "refusal", piece: name, reason: "unhealthy" });
      return false;
    case "orphan":
    case "stale+orphan":
      console.error(
        `supervisor: port :${port} answers without a live ${name} owner; refusing to adopt it.`,
      );
      logSupervisorEvent({ event: "refusal", piece: name, reason: "orphan" });
      return false;
    case "down":
    case "stale":
    case "asleep": {
      const ports = portsFor(name, port);
      if (await anyAnswering(ports)) {
        console.error(
          `supervisor: ports ${ports.join(", ")} answer; refusing to start a second copy.`,
        );
        logSupervisorEvent({ event: "refusal", piece: name, reason: "ports-held" });
        return false;
      }
      console.log(
        `${name}: ${
          state === "asleep"
            ? `asleep since ${asleep?.since}`
            : record
              ? `stale pidfile (pid ${record.pid})`
              : "not running"
        }; starting on :${port}`,
      );
      const ok = await spawnAndWait(cfg, port, record?.pid ?? null);
      // A started piece is awake: the intentional-stop marker and the idle
      // clock are both done.
      if (ok) await removeAsleepMarker(name);
      if (ok) await setIdleSince(name, null);
      if (ok) await setUnhealthySince(name, null);
    if (ok) await setUnhealthySince(name, null);
      if (ok) await cancelDrainQuietly(name, port);
      if (ok) {
        logSupervisorEvent({
          event: "wake", piece: name, port,
          pid: (await readPidfile(name))?.pid,
        });
      }
      return ok;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Manual sleep: stop one sleepable piece only when the strict idle rule says
// it may. Approval-gated at the shell; this function is always called under
// the supervisor lock.

/** The policy, with an env override for tests and tuning. */
function sleepPolicy(): SleepPolicy {
  const raw = process.env.SUPERVISOR_SLEEP_GRACE_MS;
  if (raw !== undefined) {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 0) return { graceMs: n };
  }
  return TERMINAL_SLEEP_POLICY;
}

/** The unhealthy grace, with an env override for tests and tuning. */
function unhealthyPolicy(): UnhealthyPolicy {
  const raw = process.env.SUPERVISOR_UNHEALTHY_GRACE_MS;
  if (raw !== undefined) {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 0) return { graceMs: n };
  }
  return DEFAULT_UNHEALTHY_POLICY;
}

/** The service's read-only idle facts, or null when it cannot answer. */
async function readSleepFacts(port: number): Promise<SleepFacts | null> {
  try {
    const res = await fetch(
      `http://127.0.0.1:${port}/internal/terminal/facts`,
      { signal: AbortSignal.timeout(1500) },
    );
    if (!res.ok) return null;
    const body = (await res.json()) as { facts?: Partial<SleepFacts> };
    const facts = body.facts;
    if (
      !facts ||
      typeof facts.liveSessions !== "number" ||
      typeof facts.attachedSockets !== "number"
    ) {
      return null;
    }
    return {
      liveSessions: facts.liveSessions,
      attachedSockets: facts.attachedSockets,
      lastActivityAt:
        typeof facts.lastActivityAt === "string" ? facts.lastActivityAt : null,
    };
  } catch {
    return null;
  }
}

interface DrainStatus {
  draining: boolean;
  epoch: number | null;
}

/** The terminal's drain gate. null = the call failed (treated as not held). */
async function drainCall(
  port: number,
  body: Record<string, unknown>,
): Promise<DrainStatus | null> {
  try {
    const res = await fetch(
      `http://127.0.0.1:${port}/internal/terminal/drain`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(1500),
      },
    );
    if (!res.ok) return null;
    return (await res.json()) as DrainStatus;
  } catch {
    return null;
  }
}

async function cancelDrainQuietly(
  name: SupervisedPiece,
  port: number,
): Promise<void> {
  if (name !== "terminal") return;
  await drainCall(port, { op: "cancel" });
}

/** Park a sleeping terminal's remembered tabs so a wake relaunches them
 *  instead of refusing an exited tab. Best effort is not enough here: a
 *  failed park means a lossy wake, so the caller keeps the piece awake. */
async function parkRememberedTabs(
  name: SupervisedPiece,
  port: number,
): Promise<boolean> {
  if (name !== "terminal") return true;
  try {
    const res = await fetch(
      `http://127.0.0.1:${port}/internal/terminal/park`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
        signal: AbortSignal.timeout(1500),
      },
    );
    if (!res.ok) return false;
    const body = (await res.json()) as { parked?: unknown };
    const parked = typeof body.parked === "number" ? body.parked : 0;
    console.log(`${name}: parked ${parked} remembered tab(s) for wake.`);
    return true;
  } catch {
    return false;
  }
}

/** Stop a sleepable piece under the strict rule. Any doubt keeps it awake. */
async function sleepPiece(cfg: PieceConfig): Promise<boolean> {
  const name = cfg.piece;
  if (!isSleepablePiece(name)) {
    console.error(`supervisor: ${name} never sleeps.`);
    logSupervisorEvent({ event: "refusal", piece: name, reason: "not-sleepable" });
    return false;
  }
  const record = await readPidfile(name);
  const asleep = await readAsleepMarker(name);
  const port = record?.port ?? defaultPortFor(name);
  const alive = record ? isPidAlive(record.pid) : false;
  if (!record || !alive) {
    if (asleep) {
      console.log(`${name}: already asleep since ${asleep.since}.`);
      logSupervisorEvent({ event: "keep", piece: name, reason: "already-asleep" });
      return true;
    }
    console.error(`supervisor: ${name} is not running; nothing to sleep.`);
    logSupervisorEvent({ event: "refusal", piece: name, reason: "not-running" });
    return false;
  }
  const line = await processCmdline(record.pid);
  if (!(await pidMatchesPieceProgram(record.pid, name))) {
    console.error(
      `supervisor: ${name} pidfile names ${record.pid}, but ${
        line
          ? `its command line is not ${PIECE_PROGRAMS[name]} (${line})`
          : "its command line is unreadable"
      }; refusing to stop it.`,
    );
    logSupervisorEvent({ event: "refusal", piece: name, reason: "pid-mismatch" });
    return false;
  }
  const facts = await readSleepFacts(port);
  if (!facts) {
    console.error(
      `supervisor: no idle facts from ${name} on :${port}; keeping it awake.`,
    );
    logSupervisorEvent({ event: "refusal", piece: name, reason: "facts-unavailable" });
    return false;
  }
  // Hysteresis: the piece must have been fully idle for the whole grace
  // window, not merely quiet. The clock is persisted so it survives ticks.
  const now = Date.now();
  const idleState = await readIdleState();
  const previous = idleState.pieces[name]?.zeroLiveSince ?? null;
  const zeroLiveSince = updateIdleSince(previous, facts, now);
  if (zeroLiveSince !== previous) await setIdleSince(name, zeroLiveSince);
  const decision = decidePieceSleepWithHysteresis(
    name,
    facts,
    zeroLiveSince,
    now,
    sleepPolicy(),
  );
  if (decision.action === "keep") {
    console.log(
      `${name}: staying awake (${decision.reason}: live ${facts.liveSessions}, ` +
        `sockets ${facts.attachedSockets}, last activity ${facts.lastActivityAt ?? "unknown"}, ` +
        `zero-live since ${zeroLiveSince ?? "-"}).`,
    );
    logSupervisorEvent({
      event: "keep", piece: name, reason: decision.reason, port,
      live: facts.liveSessions, sockets: facts.attachedSockets,
      lastActivityAt: facts.lastActivityAt, zeroLiveSince,
    });
    return true;
  }

  const health = await cfg.health(port);
  // Drain gate: hold new work, then re-decide on fresh facts. Demand (an
  // opened tab or an attached socket) cancels the drain, so an epoch change
  // means someone came back and this sleep aborts. The window between the
  // last check and the signal is not fully closable from another process;
  // it is kept to one round trip.
  const begun = await drainCall(port, { op: "begin", timeoutMs: 10_000 });
  if (!begun?.draining || begun.epoch === null) {
    console.error(
      `supervisor: could not drain ${name} on :${port}; keeping it awake.`,
    );
    logSupervisorEvent({ event: "refusal", piece: name, reason: "drain-unavailable" });
    return false;
  }
  const epoch = begun.epoch;
  const drainHeld = async (): Promise<boolean> => {
    const status = await drainCall(port, { op: "status" });
    return !!status?.draining && status.epoch === epoch;
  };
  const freshFacts = await readSleepFacts(port);
  const stillIdle =
    freshFacts !== null &&
    decidePieceSleepWithHysteresis(
      name,
      freshFacts,
      zeroLiveSince,
      Date.now(),
      sleepPolicy(),
    ).action === "sleep";
  if (!stillIdle || !(await drainHeld())) {
    await cancelDrainQuietly(name, port);
    console.log(`${name}: demand arrived during drain; staying awake.`);
    logSupervisorEvent({ event: "keep", piece: name, reason: "demand", port, epoch });
    return true;
  }
  // Wake must be lossless: park remembered tabs before stopping, or a
  // returning client finds its tab refused. No park, no sleep.
  if (!(await parkRememberedTabs(name, port))) {
    await cancelDrainQuietly(name, port);
    console.error(
      `supervisor: could not park ${name}'s remembered tabs; keeping it awake.`,
    );
    logSupervisorEvent({ event: "refusal", piece: name, reason: "park-failed" });
    return false;
  }
  if (!(await drainHeld())) {
    await cancelDrainQuietly(name, port);
    console.log(`${name}: demand arrived during drain; staying awake.`);
    logSupervisorEvent({ event: "keep", piece: name, reason: "demand", port, epoch });
    return true;
  }
  console.log(`${name}: sleeping pid ${record.pid} on :${port} (${health.label})`);
  try {
    process.kill(record.pid, "SIGTERM");
  } catch (err) {
    await cancelDrainQuietly(name, port);
    console.error(
      `supervisor: could not stop ${record.pid}: ${err instanceof Error ? err.message : String(err)}`,
    );
    logSupervisorEvent({ event: "refusal", piece: name, reason: "stop-failed" });
    return false;
  }
  if (!(await waitForExit(record.pid, STOP_TIMEOUT_MS))) {
    await cancelDrainQuietly(name, port);
    console.error(
      `supervisor: ${name} pid ${record.pid} did not stop within ${STOP_TIMEOUT_MS}ms; not marking it asleep.`,
    );
    logSupervisorEvent({ event: "refusal", piece: name, reason: "stop-timeout" });
    return false;
  }
  // No marker while anything still answers on the piece's ports.
  const ports = portsFor(name, port);
  let released = !(await anyAnswering(ports));
  for (let i = 0; i < 20 && !released; i++) {
    await sleep(150);
    released = !(await anyAnswering(ports));
  }
  if (!released) {
    console.error(
      `supervisor: ports ${ports.join(", ")} still answer after ${name} stopped; not marking it asleep.`,
    );
    logSupervisorEvent({ event: "refusal", piece: name, reason: "ports-held" });
    return false;
  }
  await writeAsleepMarker(name, "manual sleep");
  // The clock restarts when it wakes, not from when it went idle.
  await setIdleSince(name, null);
  console.log(`${name}: asleep on :${port}; ensure wakes it.`);
  logSupervisorEvent({ event: "sleep", piece: name, port, pid: record.pid });
  return true;
}

// ---------------------------------------------------------------------------
// One cron tick: restart crashed or hung pieces, then apply the idle rule.
// The caller holds the supervisor lock for the whole tick, so a restart
// and a sleep never decide at once.

/** Restart one piece (crash or hung) when the pure decision allows it. */
async function tickPiece(cfg: PieceConfig): Promise<boolean> {
  const name = cfg.piece;
  const record = await readPidfile(name);
  const asleep = await readAsleepMarker(name);
  const port = record?.port ?? defaultPortFor(name);
  const alive = record ? isPidAlive(record.pid) : false;
  const health = await cfg.health(port);
  const state = classifyPiece({
    hasRecord: !!record,
    alive,
    cmdlineMismatch:
      !!record &&
      alive &&
      !(await pidMatchesPieceProgram(record.pid, name)),
    health,
    asleep: !!asleep,
    canSleep: isSleepablePiece(name),
  });
  const history = await crashHistoryFor(name);
  const now = Date.now();
  // Alive-but-unanswering: the persisted clock proves continuous
  // unhealthiness across ticks. Any other state clears it; `unhealthy`
  // alone (live PID, its own program, health not ok) can ever restart,
  // and then only past the grace and under the crash streak's breaker.
  const prevUnhealthy =
    (await readUnhealthyState()).pieces[name]?.unhealthySince ?? null;
  const unhealthySince = updateUnhealthySince(prevUnhealthy, state, now);
  if (unhealthySince !== prevUnhealthy) {
    await setUnhealthySince(name, unhealthySince);
  }
  if (state === "unhealthy") {
    const hung = decideUnhealthyRestart(
      state,
      unhealthySince,
      history,
      now,
      unhealthyPolicy(),
    );
    if (hung.action === "wait") {
      console.log(
        `${name}: unhealthy since ${unhealthySince} (${health.label}); ` +
          `restart in ` +
          `${Math.ceil(hung.waitMs / 1000)}s (attempt ${hung.attempt})`,
      );
      logSupervisorEvent({
        event: "keep",
        piece: name,
        reason:
          hung.reason === "grace" ? "unhealthy-grace" : "unhealthy-backoff",
        port,
        detail: `unhealthy since ${unhealthySince}; attempt ${hung.attempt} in ${hung.waitMs}ms`,
      });
      return true;
    }
    if (hung.action === "hold") {
      console.log(
        `${name}: unhealthy restart held (${hung.reason}; unhealthy since ${unhealthySince}, ${health.label})`,
      );
      logSupervisorEvent({
        event: "keep",
        piece: name,
        reason: `unhealthy-${hung.reason}`,
        port,
        detail: `unhealthy since ${unhealthySince}`,
      });
      return true;
    }
    console.log(
      `${name}: alive but unanswering since ${unhealthySince} (${health.label}); ` +
        `restarting (attempt ${hung.attempt})`,
    );
    // The guarded manual path: re-verifies the PID is still the piece's
    // program, stops it, waits for its ports to release, starts fresh,
    // and logs the restart (or its specific refusal) itself.
    const ok = await restartPiece(cfg);
    await setCrashHistory(name, recordCrashAttempt(history, now));
    if (ok) await setUnhealthySince(name, null);
    return ok;
  }
  const decision = decideCrashRestart(state, history, now);
  if (decision.action === "hold") {
    if (state === "stale") {
      console.log(`${name}: crash restart held (${decision.reason})`);
      logSupervisorEvent({
        event: "keep",
        piece: name,
        reason: "crash-breaker",
        port,
      });
    }
    return true;
  }
  if (decision.action === "wait") {
    console.log(
      `${name}: crash restart in ${Math.ceil(decision.waitMs / 1000)}s (attempt ${decision.attempt})`,
    );
    logSupervisorEvent({
      event: "keep",
      piece: name,
      reason: "crash-backoff",
      port,
      detail: `attempt ${decision.attempt} in ${decision.waitMs}ms`,
    });
    return true;
  }
  console.log(
    `${name}: stale pidfile (pid ${record?.pid}); restarting (attempt ${decision.attempt})`,
  );
  const ok = await spawnWithStartupRetry(cfg, port, record?.pid ?? null);
  // Count the attempt either way: the breaker watches crashes, not successes.
  await setCrashHistory(name, recordCrashAttempt(history, now));
  if (ok) {
    // The marker belonged to an earlier intentional stop, not this crash.
    await removeAsleepMarker(name);
    await setIdleSince(name, null);
    await cancelDrainQuietly(name, port);
    logSupervisorEvent({
      event: "restart",
      piece: name,
      port,
      pid: (await readPidfile(name))?.pid,
    });
  } else {
    logSupervisorEvent({
      event: "refusal",
      piece: name,
      reason: "crash-restart-failed",
      port,
    });
  }
  return ok;
}

/** One tick: every piece's crash restart, then the terminal's sleep rule. */
async function tick(cfgs: PieceConfig[]): Promise<boolean> {
  let ok = true;
  for (const cfg of cfgs) {
    if (!(await tickPiece(cfg))) ok = false;
  }
  const terminal = cfgs.find((c) => c.piece === "terminal");
  // Sleep failures are logged as events; they are not cron errors (a
  // deliberately stopped piece simply has nothing to sleep).
  if (terminal) await sleepPiece(terminal);
  return ok;
}

const [command, piece] = process.argv.slice(2);
const cfg = piece && isSupervisedPiece(piece) ? PIECES[piece] : undefined;

if (command === "status") {
  await import("./supervisor-status");
} else if (command === "tick") {
  // The cron tick: crash restarts and the idle rule under one lock.
  const ok = await withSupervisorLock(() =>
    tick(SUPERVISED_PIECES.map((p) => PIECES[p])),
  );
  process.exit(ok ? SUPERVISOR_EXIT.ok : SUPERVISOR_EXIT.unhealthy);
} else if (
  command === "restart" ||
  command === "ensure" ||
  command === "sleep"
) {
  if (!cfg) {
    console.error(
      `supervisor: ${command} supports ${SUPERVISED_PIECES.join(" or ")}.`,
    );
    process.exit(SUPERVISOR_EXIT.usage);
  }
  // One lock for all three: a restart, an ensure, and a sleep never decide
  // at once (a sleep must not race the wake that a demand just triggered).
  const ok = await withSupervisorLock(() =>
    command === "restart"
      ? restartPiece(cfg)
      : command === "sleep"
        ? sleepPiece(cfg)
        : ensurePiece(cfg),
  );
  process.exit(ok ? SUPERVISOR_EXIT.ok : SUPERVISOR_EXIT.unhealthy);
} else {
  console.error(
    `usage: supervisor.ts status [--json] | supervisor.ts tick | supervisor.ts ensure|restart|sleep ${SUPERVISED_PIECES.join("|")}`,
  );
  process.exit(SUPERVISOR_EXIT.usage);
}
