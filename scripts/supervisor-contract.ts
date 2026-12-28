// The supervisor's typed contract: one report shape, one health meaning,
// one exit-code table.
//
// The CLI (`supervisor.ts`), the read-only status (`supervisor-status.ts`),
// and their tests all consume this module, so the agent-facing contract has
// one definition instead of a usage string, an inline JSON shape, and a
// permission glob each keeping its own copy.
//
// This module starts nothing, stops nothing, and kills nothing.

import { mkdir, readFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { Database } from "bun:sqlite";
import { z } from "zod";
import type { Reach } from "./connectivity";
import {
  SUPERVISED_PIECES,
  supervisorDir,
  type SupervisedPiece,
} from "../server/src/pidfile";

/** Bump when the report's shape changes incompatibly. */
export const SUPERVISOR_REPORT_VERSION = 1;

/** Exit codes of the supervisor CLI; status and restart share them. */
export const SUPERVISOR_EXIT = {
  ok: 0,
  unhealthy: 1,
  usage: 2,
} as const;

export type SupervisorExit =
  (typeof SUPERVISOR_EXIT)[keyof typeof SUPERVISOR_EXIT];

/** How one piece is classified in the report. */
export const PIECE_STATES = [
  "ok",
  "stale",
  "stale+orphan",
  "unhealthy",
  "orphan",
  "down",
  "asleep",
  "pid-mismatch",
] as const;

export type PieceState = (typeof PIECE_STATES)[number];

/** The program each piece runs, matched against /proc/<pid>/cmdline so a
 *  recycled PID is never trusted: status reports `pid-mismatch`, restart
 *  refuses to kill it. */
export const PIECE_PROGRAMS: Record<SupervisedPiece, string> = {
  main: "server.ts",
  terminal: "terminal-service.ts",
  frontdoor: "front-door.ts",
};

/** The sidecar port to probe for the active slot's main: an explicit
 *  SIDECAR_PORT env wins (deploy sets it per slot when it spawns);
 *  otherwise the slot convention deploy uses (blue 3012 / green 3022,
 *  legacy 3002). The slot is derived from the resolved state dir's
 *  basename — NOT from reading the pointer at slotsRoot() — because
 *  slot main/supervisor processes run with SUPERVISOR_DIR set to the
 *  slot dir itself, where slotsRoot() returns that dir and the
 *  pointer read misses (the same class as the sharedRoot pidfile
 *  fix). With a root env, supervisorDir() already resolves through
 *  the pointer to the same basename. */
export function sidecarPortForSlotEnv(): number {
  if (process.env.SIDECAR_PORT) return Number(process.env.SIDECAR_PORT);
  const base = basename(resolve(supervisorDir()));
  if (base === "blue") return Number(process.env.BLUE_SIDECAR_PORT ?? 3012);
  if (base === "green") return Number(process.env.GREEN_SIDECAR_PORT ?? 3022);
  return 3002;
}

/** The port a piece binds when no pidfile says otherwise. Main
 *  follows the slot convention like the sidecar (explicit PORT env
 *  wins — deploy sets it per slot; otherwise blue 3010 / green 3020
 *  by state-dir basename, legacy 3000): a plain post-reboot
 *  `ensure main` with no surviving pidfile record otherwise spawns
 *  the active slot's main on the legacy port. */
export function defaultPortFor(piece: SupervisedPiece): number {
  if (piece === "main") {
    if (process.env.PORT) return Number(process.env.PORT);
    const base = basename(resolve(supervisorDir()));
    if (base === "blue") return Number(process.env.BLUE_APP_PORT ?? 3010);
    if (base === "green") return Number(process.env.GREEN_APP_PORT ?? 3020);
    return 3000;
  }
  return piece === "terminal"
    ? Number(process.env.TERMINAL_PORT ?? 3001)
    : Number(process.env.FRONT_PORT ?? 3080);
}

/** The sidecar shares the main process but binds its own port. */
export function sidecarPort(): number {
  return sidecarPortForSlotEnv();
}

/** Read a process's command line (Linux /proc); "" when unreadable. */
export async function processCmdline(pid: number): Promise<string> {
  try {
    const raw = await readFile(`/proc/${pid}/cmdline`, "utf8");
    return raw.split("\0").join(" ").trim();
  } catch {
    return "";
  }
}

/** Raw argv from /proc/<pid>/cmdline (NUL-split, empties dropped);
 *  [] when unreadable. Kept separate from processCmdline's joined
 *  form: identity needs argument boundaries, not substrings. */
export async function processArgv(pid: number): Promise<string[]> {
  try {
    const raw = await readFile(`/proc/${pid}/cmdline`, "utf8");
    return raw.split("\0").filter((a) => a.length > 0);
  } catch {
    return [];
  }
}

/** Exact argv identity for a piece process: the executable is a
 *  script runtime (bun/node) AND the first positional argument is
 *  the piece's script file (exact name or a path ending with it).
 *  Substring matching is deliberately NOT enough: an unrelated
 *  process merely mentioning the program name in its args (`sleep
 *  server.ts`, `grep server.ts`, `bun -e '…server.ts…'`) must never
 *  read as the piece. Inline-eval invocation (`-e`/`--eval`) has no
 *  script file and never matches. Genuine pieces satisfy this today
 *  in their spawned form (`bun ./server/src/server.ts`), verified
 *  against the live slot processes. Fail-closed: anything short of
 *  a positive exact match is false. */
export function argvMatchesPieceProgram(
  argv: string[],
  piece: SupervisedPiece,
): boolean {
  if (argv.length < 2) return false;
  const first = argv[0];
  if (!first) return false;
  const exe = first.split("/").pop() ?? "";
  if (exe !== "bun" && exe !== "node") return false;
  const program = PIECE_PROGRAMS[piece];
  for (let i = 1; i < argv.length; i++) {
    const tok = argv[i];
    if (!tok) continue;
    if (tok === "-e" || tok === "--eval") return false;
    if (tok.startsWith("-")) continue;
    return tok === program || tok.endsWith("/" + program);
  }
  return false;
}

/** Positive PID identity for a piece: alive is the caller's check;
 *  this adds exact executable + script-argument validation (see
 *  argvMatchesPieceProgram), so a recycled/wrong PID that happens
 *  to be alive — and a port that happens to answer — never reads as
 *  the piece. Unreadable cmdline fails closed. */
export async function pidMatchesPieceProgram(
  pid: number,
  piece: SupervisedPiece,
): Promise<boolean> {
  return argvMatchesPieceProgram(await processArgv(pid), piece);
}

/** Health has one meaning everywhere: a piece is healthy only when its
 *  endpoint answers HTTP 200. Reachability alone (any status) still proves
 *  a port is occupied, which is what orphan detection needs. */
export interface Health {
  ok: boolean;
  reachable: boolean;
  label: string;
}

export function healthFromReach(r: Reach): Health {
  const reachable = r.reachable;
  return {
    ok: reachable && r.status === 200,
    reachable,
    label: String(r.status ?? r.error ?? "down"),
  };
}

/** Classify one piece from the facts the status command gathers. */
export function classifyPiece(input: {
  hasRecord: boolean;
  alive: boolean;
  cmdlineMismatch: boolean;
  health: Health;
  /** An asleep marker names this piece (see readAsleepMarker). */
  asleep?: boolean;
  /** Whether the piece is allowed to sleep at all (main never is). */
  canSleep?: boolean;
}): PieceState {
  const { hasRecord, alive, cmdlineMismatch, health, asleep, canSleep } = input;
  if (hasRecord && alive && cmdlineMismatch) return "pid-mismatch";
  // An intentional stop is only believed when nothing is running and the
  // port is silent. A leftover pidfile (a crash) or an answering port makes
  // the marker stale, and the truthful state wins.
  if (asleep && canSleep !== false && !hasRecord && !alive && !health.reachable) {
    return "asleep";
  }
  if (hasRecord && alive && health.ok) return "ok";
  if (hasRecord && !alive) return health.reachable ? "stale+orphan" : "stale";
  if (hasRecord && alive) return "unhealthy";
  if (health.reachable) return "orphan";
  return "down";
}

/** A report is ok when nothing needs attention: every piece is either
 *  healthy or intentionally asleep, and the sidecar answers. */
export function piecesOk(states: PieceState[], sidecarOk: boolean): boolean {
  return sidecarOk && states.every((s) => s === "ok" || s === "asleep");
}

// ---------------------------------------------------------------------------
// Crash restart (pure): only a stale pidfile is restarted, with exponential
// backoff and a breaker. Nothing here starts, stops, or kills anything.

/** Consecutive attempts before the breaker holds, the backoff curve, and the
 *  quiet window that retires an old streak. */
export interface CrashPolicy {
  limit: number;
  backoffBaseMs: number;
  backoffMaxMs: number;
  windowMs: number;
}

export const CRASH_POLICY: CrashPolicy = {
  limit: 5,
  backoffBaseMs: 2_000,
  backoffMaxMs: 60_000,
  windowMs: 15 * 60_000,
};

/** Persisted per piece: how many restarts this crash streak has taken. */
export interface CrashHistory {
  attempts: number;
  lastAttemptAt: string | null;
  streakStartedAt: string | null;
}

export const EMPTY_CRASH_HISTORY: CrashHistory = {
  attempts: 0,
  lastAttemptAt: null,
  streakStartedAt: null,
};

export type CrashRestartDecision =
  | { action: "restart"; attempt: number; reason: "crashed" }
  | { action: "wait"; attempt: number; waitMs: number; reason: "backoff" }
  | { action: "hold"; reason: "breaker" | PieceState };

function parsed(value: string | null): number {
  return value === null ? Number.NaN : Date.parse(value);
}

/** The streak's effective attempt count: an old streak is retired (it
 *  neither delays nor trips the breaker). */
function streakAttempts(
  history: CrashHistory,
  nowMs: number,
  policy: CrashPolicy,
): { attempts: number; last: number } {
  const last = parsed(history.lastAttemptAt);
  const inactive =
    !Number.isFinite(last) ||
    !Number.isFinite(nowMs) ||
    nowMs - last > policy.windowMs;
  return { attempts: inactive ? 0 : Math.max(0, history.attempts), last };
}

type StreakDecision =
  | { action: "restart"; attempt: number }
  | { action: "wait"; attempt: number; waitMs: number }
  | { action: "hold"; reason: "breaker" };

/** Breaker + exponential backoff over a crash streak. Shared by the crash
 *  restart and the alive-but-unanswering restart, so one breaker governs
 *  every auto-restart a piece can loop on. */
function decideStreak(
  history: CrashHistory,
  nowMs: number,
  policy: CrashPolicy,
): StreakDecision {
  const { attempts, last } = streakAttempts(history, nowMs, policy);
  if (attempts >= policy.limit) return { action: "hold", reason: "breaker" };
  const backoff =
    attempts === 0
      ? 0
      : Math.min(policy.backoffMaxMs, policy.backoffBaseMs * 2 ** (attempts - 1));
  const waitMs = Number.isFinite(last)
    ? Math.max(0, backoff - (nowMs - last))
    : 0;
  if (waitMs > 0) return { action: "wait", attempt: attempts + 1, waitMs };
  return { action: "restart", attempt: attempts + 1 };
}

/** Decide whether to restart a crashed piece now. Only `stale` (a dead
 *  recorded PID with a silent port) is ever restarted here: `asleep` is
 *  intentional, `down` is absent, `orphan` has an unknown owner, and
 *  `pid-mismatch` needs a human. `unhealthy` is decided separately by
 *  `decideUnhealthyRestart` (the same streak, gated on a grace window). */
export function decideCrashRestart(
  state: PieceState,
  history: CrashHistory,
  nowMs: number,
  policy: CrashPolicy = CRASH_POLICY,
): CrashRestartDecision {
  if (state !== "stale") return { action: "hold", reason: state };
  const d = decideStreak(history, nowMs, policy);
  if (d.action === "restart") return { ...d, reason: "crashed" };
  if (d.action === "wait") return { ...d, reason: "backoff" };
  return d;
}

/** Record one attempted restart in the streak. */
export function recordCrashAttempt(
  history: CrashHistory,
  nowMs: number,
  policy: CrashPolicy = CRASH_POLICY,
): CrashHistory {
  const last = parsed(history.lastAttemptAt);
  const inactive =
    !Number.isFinite(last) ||
    !Number.isFinite(nowMs) ||
    nowMs - last > policy.windowMs;
  const attempts = inactive ? 0 : Math.max(0, history.attempts);
  const now = Number.isFinite(nowMs)
    ? new Date(nowMs).toISOString()
    : new Date().toISOString();
  return {
    attempts: attempts + 1,
    lastAttemptAt: now,
    streakStartedAt: inactive ? now : (history.streakStartedAt ?? now),
  };
}

/** A start succeeded: the streak is over. */
export function clearCrashHistory(): CrashHistory {
  return { ...EMPTY_CRASH_HISTORY };
}

// ---------------------------------------------------------------------------
// Alive-but-unanswering restart (pure): a piece whose recorded PID is live
// and still its own program (`unhealthy`: answering nothing, or answering
// without HTTP 200) is restarted only after it has been continuously
// unhealthy for the whole grace window, under the same crash streak
// (backoff + breaker) as a dead PID. A single bad probe, a slow start, or
// a transient blip between ticks never restarts a live piece.

export interface UnhealthyPolicy {
  /** Continuous unhealthy time required before an auto restart. */
  graceMs: number;
}

/** Conservative default: ten continuously-unhealthy minutes. The cron tick
 *  runs every five minutes, so this is observed at least twice first. */
export const DEFAULT_UNHEALTHY_POLICY: UnhealthyPolicy = {
  graceMs: 10 * 60_000,
};

export type UnhealthyRestartDecision =
  | { action: "restart"; attempt: number; reason: "unhealthy" }
  | {
      action: "wait";
      attempt: number;
      waitMs: number;
      reason: "grace" | "backoff";
    }
  | { action: "hold"; reason: "breaker" | "grace" | PieceState };

/** Update the persisted "unhealthy since" clock. It starts on the first
 *  unhealthy observation, holds while that stays true, and clears the
 *  moment the piece is anything else. A corrupt or future timestamp
 *  restarts the clock instead of trusting it. */
export function updateUnhealthySince(
  previous: string | null,
  state: PieceState,
  nowMs: number,
): string | null {
  if (state !== "unhealthy") return null;
  const prev = previous === null ? Number.NaN : Date.parse(previous);
  if (!Number.isFinite(prev) || prev > nowMs) {
    return Number.isFinite(nowMs) ? new Date(nowMs).toISOString() : null;
  }
  return previous;
}

/** Decide whether to restart an alive-but-unanswering piece now. Only
 *  `unhealthy` (which `classifyPiece` gives only when the PID is live,
 *  its command line still names the piece, and health is not ok) is ever
 *  restarted, and only once the persisted clock proves the whole grace
 *  window elapsed. An unusable policy or clock holds, never restarts. */
export function decideUnhealthyRestart(
  state: PieceState,
  unhealthySince: string | null,
  history: CrashHistory,
  nowMs: number,
  policy: UnhealthyPolicy = DEFAULT_UNHEALTHY_POLICY,
  crashPolicy: CrashPolicy = CRASH_POLICY,
): UnhealthyRestartDecision {
  if (state !== "unhealthy") return { action: "hold", reason: state };
  if (
    !Number.isFinite(policy.graceMs) ||
    policy.graceMs < 0 ||
    !Number.isFinite(nowMs)
  ) {
    return { action: "hold", reason: "grace" };
  }
  const since = unhealthySince === null ? Number.NaN : Date.parse(unhealthySince);
  const { attempts } = streakAttempts(history, nowMs, crashPolicy);
  if (!Number.isFinite(since) || since > nowMs) {
    return {
      action: "wait",
      attempt: attempts + 1,
      waitMs: policy.graceMs,
      reason: "grace",
    };
  }
  const unhealthyFor = nowMs - since;
  if (unhealthyFor < policy.graceMs) {
    return {
      action: "wait",
      attempt: attempts + 1,
      waitMs: policy.graceMs - unhealthyFor,
      reason: "grace",
    };
  }
  const d = decideStreak(history, nowMs, crashPolicy);
  if (d.action === "restart") return { ...d, reason: "unhealthy" };
  if (d.action === "wait") return { ...d, reason: "backoff" };
  return d;
}

// ---------------------------------------------------------------------------
// Sleep decision (pure): the strict zero-live rule and its grace window.
//
// Sleeping a piece is destructive (the terminal service's PTYs die with
// it), so the rule is conservative and conjunctive, and any doubt keeps the
// piece awake. This module starts nothing, stops nothing, and kills nothing:
// it only decides.

/** Pieces that may ever sleep. `main` serves the app and its sidecar, so it
 *  never sleeps; the brain is not a supervised piece. */
export const SLEEPABLE_PIECES = [
  "terminal",
] as const satisfies readonly SupervisedPiece[];

export function isSleepablePiece(piece: SupervisedPiece): boolean {
  return (SLEEPABLE_PIECES as readonly string[]).includes(piece);
}

/** What a sleep decision needs from a piece's idle facts. */
export interface SleepFacts {
  liveSessions: number;
  attachedSockets: number;
  /** ISO time of the last PTY output or client input; null = unknown. */
  lastActivityAt: string | null;
}

export interface SleepPolicy {
  /** Quiet time required before a fully idle piece may sleep. */
  graceMs: number;
}

/** Conservative default: ten quiet minutes. */
export const TERMINAL_SLEEP_POLICY: SleepPolicy = { graceMs: 10 * 60_000 };

export type SleepDecision =
  | {
      action: "keep";
      reason:
        | "not-sleepable"
        | "live-sessions"
        | "attached-sockets"
        | "unknown-activity"
        | "grace"
        | "hysteresis";
    }
  | { action: "sleep"; reason: "idle" };

/** Decide whether a piece may sleep now. Pure: it reads facts and a clock,
 *  never starts, stops, or kills anything. Strict rule: only a piece with
 *  zero live sessions, zero attached sockets, and known activity older than
 *  the grace window may sleep. Unknown activity, bad numbers, a future
 *  timestamp, or an unusable policy all keep the piece awake. */
export function decidePieceSleep(
  piece: SupervisedPiece,
  facts: SleepFacts,
  nowMs: number,
  policy: SleepPolicy = TERMINAL_SLEEP_POLICY,
): SleepDecision {
  if (!isSleepablePiece(piece)) {
    return { action: "keep", reason: "not-sleepable" };
  }
  // Strict comparisons: NaN, negative, or any nonzero count keeps it awake.
  if (facts.liveSessions !== 0) {
    return { action: "keep", reason: "live-sessions" };
  }
  if (facts.attachedSockets !== 0) {
    return { action: "keep", reason: "attached-sockets" };
  }
  if (facts.lastActivityAt === null) {
    return { action: "keep", reason: "unknown-activity" };
  }
  const last = Date.parse(facts.lastActivityAt);
  if (!Number.isFinite(last)) {
    return { action: "keep", reason: "unknown-activity" };
  }
  const quietFor = nowMs - last;
  // Clock skew (a future timestamp) is not proof of idleness.
  if (!Number.isFinite(quietFor) || quietFor < 0) {
    return { action: "keep", reason: "grace" };
  }
  if (!Number.isFinite(policy.graceMs) || policy.graceMs < 0) {
    return { action: "keep", reason: "grace" };
  }
  if (quietFor < policy.graceMs) {
    return { action: "keep", reason: "grace" };
  }
  return { action: "sleep", reason: "idle" };
}

/** Update the persisted "fully idle since" clock. It starts on the first
 *  observation of zero live sessions and zero sockets, holds while that
 *  stays true, and clears the moment demand appears. A corrupt or future
 *  timestamp restarts the clock instead of trusting it. */
export function updateIdleSince(
  previous: string | null,
  facts: SleepFacts,
  nowMs: number,
): string | null {
  if (facts.liveSessions !== 0 || facts.attachedSockets !== 0) return null;
  const prev = previous === null ? Number.NaN : Date.parse(previous);
  if (!Number.isFinite(prev) || prev > nowMs) {
    return Number.isFinite(nowMs) ? new Date(nowMs).toISOString() : null;
  }
  return previous;
}

/** decidePieceSleep plus the continuous-idle requirement: the piece must
 *  have been fully idle for the whole grace window, not merely quiet. */
export function decidePieceSleepWithHysteresis(
  piece: SupervisedPiece,
  facts: SleepFacts,
  zeroLiveSince: string | null,
  nowMs: number,
  policy: SleepPolicy = TERMINAL_SLEEP_POLICY,
): SleepDecision {
  const base = decidePieceSleep(piece, facts, nowMs, policy);
  if (base.action === "keep") return base;
  const since =
    zeroLiveSince === null ? Number.NaN : Date.parse(zeroLiveSince);
  if (
    !Number.isFinite(since) ||
    !Number.isFinite(nowMs) ||
    nowMs - since < policy.graceMs
  ) {
    return { action: "keep", reason: "hysteresis" };
  }
  return base;
}

const reachSchema = z.object({
  url: z.string(),
  reachable: z.boolean(),
  status: z.number().optional(),
  error: z.string().optional(),
});

export const supervisorReportSchema = z.object({
  version: z.literal(SUPERVISOR_REPORT_VERSION),
  pidfiles: z.string(),
  ok: z.boolean(),
  pieces: z.array(
    z.object({
      piece: z.enum(SUPERVISED_PIECES),
      pid: z.number().nullable(),
      port: z.number().nullable(),
      alive: z.boolean(),
      state: z.enum(PIECE_STATES),
      health: reachSchema,
    }),
  ),
  sidecar: reachSchema,
  brain: z.union([reachSchema, z.object({ configured: z.literal(false) })]),
});

export type SupervisorReport = z.infer<typeof supervisorReportSchema>;

// ---------------------------------------------------------------------------
// Cross-process lock

export const SUPERVISOR_LOCK_WAIT_MS = 25_000;

export interface SupervisorLockOptions {
  /** Lock database directory; defaults to SUPERVISOR_DIR. */
  dir?: string;
  /** How long to wait behind another holder. */
  waitMs?: number;
}

let lockQueue: Promise<unknown> = Promise.resolve();

/**
 * Run `fn` under the supervisor's cross-process lock: one queue per process,
 * one SQLite write transaction (`BEGIN IMMEDIATE`) across processes. A killed
 * holder's lock is released by the kernel, so there is no stale lock file to
 * break over and no takeover race.
 */
export function withSupervisorLock<T>(
  fn: () => Promise<T>,
  opts: SupervisorLockOptions = {},
): Promise<T> {
  const run = lockQueue.then(
    () => withSqliteLock(fn, opts),
    () => withSqliteLock(fn, opts),
  );
  lockQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function withSqliteLock<T>(
  fn: () => Promise<T>,
  opts: SupervisorLockOptions,
): Promise<T> {
  const waitMs = opts.waitMs ?? SUPERVISOR_LOCK_WAIT_MS;
  const dir = opts.dir ?? supervisorDir();
  await mkdir(dir, { recursive: true });
  const db = new Database(join(dir, "supervisor.lock.db"));
  try {
    db.exec(`PRAGMA busy_timeout = ${Math.max(0, Math.floor(waitMs))}`);
    try {
      db.exec("BEGIN IMMEDIATE");
    } catch (err) {
      if (
        (err as { code?: string }).code === "SQLITE_BUSY" ||
        /locked|busy/i.test(String(err))
      ) {
        throw new Error("The supervisor is busy; try again.", { cause: err });
      }
      throw err;
    }
    try {
      return await fn();
    } finally {
      db.exec("ROLLBACK");
    }
  } finally {
    db.close();
  }
}
