// The supervisor's typed contract: one report shape, one health meaning,
// one exit-code table.
//
// The CLI (`supervisor.ts`), the read-only status (`supervisor-status.ts`),
// and their tests all consume this module, so the agent-facing contract has
// one definition instead of a usage string, an inline JSON shape, and a
// permission glob each keeping its own copy.
//
// This module starts nothing, stops nothing, and kills nothing.

import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { Reach } from "./connectivity";
import { SUPERVISED_PIECES, type SupervisedPiece } from "../server/src/pidfile";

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
  "pid-mismatch",
] as const;

export type PieceState = (typeof PIECE_STATES)[number];

/** The program each piece runs, matched against /proc/<pid>/cmdline so a
 *  recycled PID is never trusted: status reports `pid-mismatch`, restart
 *  refuses to kill it. */
export const PIECE_PROGRAMS: Record<SupervisedPiece, string> = {
  main: "server.ts",
  terminal: "terminal-service.ts",
};

/** Read a process's command line (Linux /proc); "" when unreadable. */
export async function processCmdline(pid: number): Promise<string> {
  try {
    const raw = await readFile(`/proc/${pid}/cmdline`, "utf8");
    return raw.split("\0").join(" ").trim();
  } catch {
    return "";
  }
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
}): PieceState {
  const { hasRecord, alive, cmdlineMismatch, health } = input;
  if (hasRecord && alive && cmdlineMismatch) return "pid-mismatch";
  if (hasRecord && alive && health.ok) return "ok";
  if (hasRecord && !alive) return health.reachable ? "stale+orphan" : "stale";
  if (hasRecord && alive) return "unhealthy";
  if (health.reachable) return "orphan";
  return "down";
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
