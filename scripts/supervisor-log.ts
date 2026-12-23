// Supervisor event log: one JSON line per decision, append-only and
// size-capped. Only the allowlisted fields below are written (never the
// environment), so a secret cannot reach it by accident. Logging must never
// change a decision: every failure here is swallowed.

import {
  appendFileSync,
  closeSync,
  mkdirSync,
  openSync,
  readSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { supervisorDir, type SupervisedPiece } from "../server/src/pidfile";

export const SUPERVISOR_EVENT_VERSION = 1;
export const SUPERVISOR_EVENT_LOG_MAX_BYTES = 1_048_576;

export type SupervisorEventName =
  | "keep"
  | "sleep"
  | "wake"
  | "restart"
  | "refusal";

/** The whole vocabulary. Anything not here is never written. */
export interface SupervisorEvent {
  event: SupervisorEventName;
  piece: SupervisedPiece;
  reason?: string;
  port?: number;
  pid?: number;
  live?: number;
  sockets?: number;
  lastActivityAt?: string | null;
  zeroLiveSince?: string | null;
  epoch?: number;
  detail?: string;
}

export function supervisorEventLogPath(): string {
  return join(supervisorDir(), "supervisor-events.log");
}

/** Keep the newest half of an oversized log, starting at a whole line. */
function capLog(path: string, maxBytes: number): void {
  let size = 0;
  try {
    size = statSync(path).size;
  } catch {
    return;
  }
  if (size <= maxBytes) return;
  const keep = Math.floor(maxBytes / 2);
  const buf = Buffer.alloc(keep);
  const fd = openSync(path, "r");
  try {
    readSync(fd, buf, 0, keep, size - keep);
  } finally {
    closeSync(fd);
  }
  const text = buf.toString("utf8");
  const firstNewline = text.indexOf("\n");
  writeFileSync(path, firstNewline >= 0 ? text.slice(firstNewline + 1) : text);
}

/** Append one event. Synchronous so a short-lived CLI never exits before it
 *  lands; never throws into the caller's decision. */
export function logSupervisorEvent(
  event: SupervisorEvent,
  opts: { maxBytes?: number } = {},
): void {
  try {
    const path = supervisorEventLogPath();
    mkdirSync(dirname(path), { recursive: true });
    capLog(path, opts.maxBytes ?? SUPERVISOR_EVENT_LOG_MAX_BYTES);
    const record = {
      v: SUPERVISOR_EVENT_VERSION,
      ts: new Date().toISOString(),
      ...event,
    };
    appendFileSync(path, `${JSON.stringify(record)}\n`);
  } catch {}
}
