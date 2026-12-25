// Supervisor pidfiles: owned process identity for the detached pieces.
//
// The supervisor's first job is knowing what is running. Today that is
// re-derived with `pgrep`, which can pick a stale process. Each piece writes
// a small record when it starts and removes it on a clean shutdown; the
// read-only status command reads them. Nothing here starts, stops, or kills
// a process.
//
// Location: the supervisor's state dir from slots.ts - the active blue/green
// slot under SUPERVISOR_DIR when the pointer exists, else SUPERVISOR_DIR
// itself (default data/run/, gitignored local state).

import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { activeStateDir, slotsRoot } from "./slots";

/** The pieces the supervisor knows. This is the single runtime list; the
 *  type derives from it, so adding a piece is one edit here. The front
 *  door and the terminal service are slot-agnostic (the door forwards
 *  to whichever slot is active; the terminal is the one shared
 *  service both slots delegate to), so their pidfiles live at the
 *  slots ROOT, never inside a slot dir — a flip must not strand their
 *  identity in the inactive slot. */
export const SUPERVISED_PIECES = ["main", "terminal", "frontdoor"] as const;

export type SupervisedPiece = (typeof SUPERVISED_PIECES)[number];

export function isSupervisedPiece(value: string): value is SupervisedPiece {
  return (SUPERVISED_PIECES as readonly string[]).includes(value);
}

export interface PidRecord {
  piece: SupervisedPiece;
  pid: number;
  port: number;
  startedAt: string;
}

/** Where supervisor state lives: the active blue/green slot when the
 *  pointer exists, the root itself otherwise (see slots.ts). */
export function supervisorDir(): string {
  return activeStateDir();
}

/** The slots root as seen by THIS process. Operator shells point
 *  SUPERVISOR_DIR at the root, but slot main processes are spawned
 *  with SUPERVISOR_DIR set to their slot dir (deploy/supervisor
 *  spawn), where slotsRoot() would wrongly return the slot dir and
 *  shared pidfiles at the real root stop resolving — exactly the
 *  post-flip "no pidfile" status bug. A blue/green basename means
 *  this dir is a slot dir: the root is its parent. */
function sharedRoot(): string {
  const dir = resolve(supervisorDir());
  const base = basename(dir);
  if (base === "blue" || base === "green") return dirname(dir);
  return slotsRoot();
}

function fileFor(piece: SupervisedPiece): string {
  return join(
    piece === "frontdoor" || piece === "terminal"
      ? sharedRoot()
      : supervisorDir(),
    `${piece}.json`,
  );
}

/** Record this process as the owner of `piece` on `port` (atomic write). */
export async function writePidfile(
  piece: SupervisedPiece,
  port: number,
): Promise<void> {
  const file = fileFor(piece);
  await mkdir(dirname(file), { recursive: true });
  const record: PidRecord = {
    piece,
    pid: process.pid,
    port,
    startedAt: new Date().toISOString(),
  };
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(record, null, 2)}\n`);
  await rename(tmp, file);
}

/** Remove the pidfile only when it still names this process. */
export async function removePidfile(piece: SupervisedPiece): Promise<void> {
  const cur = await readPidfile(piece);
  if (!cur || cur.pid !== process.pid) return;
  await rm(fileFor(piece), { force: true });
}

/** The recorded owner in one specific state dir (no slot resolution). */
export async function readPidfileAt(
  dir: string,
  piece: SupervisedPiece,
): Promise<PidRecord | null> {
  try {
    const parsed = JSON.parse(
      await readFile(join(dir, `${piece}.json`), "utf8"),
    ) as Partial<PidRecord>;
    if (
      parsed.piece !== piece ||
      typeof parsed.pid !== "number" ||
      typeof parsed.port !== "number"
    ) {
      return null;
    }
    return {
      piece,
      pid: parsed.pid,
      port: parsed.port,
      startedAt:
        typeof parsed.startedAt === "string" ? parsed.startedAt : "",
    };
  } catch {
    return null;
  }
}

/** The recorded owner for a piece (its pidfile dir: the active slot's,
 *  or the slots root for the front door), or null when absent. */
export async function readPidfile(
  piece: SupervisedPiece,
): Promise<PidRecord | null> {
  return readPidfileAt(dirname(fileFor(piece)), piece);
}

/** A piece stopped on purpose, so status can say `asleep` instead of
 *  `down` (a clean stop removes the pidfile, which otherwise looks like a
 *  crash or a piece that never started). The marker is only believed while
 *  no pidfile exists and the port does not answer. */
export interface AsleepRecord {
  piece: SupervisedPiece;
  since: string;
  reason?: string;
}

function asleepFileFor(piece: SupervisedPiece): string {
  return join(
    piece === "frontdoor" || piece === "terminal"
      ? sharedRoot()
      : supervisorDir(),
    `${piece}.asleep.json`,
  );
}

/** Record an intentional stop (atomic write). Nothing here stops a piece:
 *  the future sleep command writes this after a clean shutdown. */
export async function writeAsleepMarker(
  piece: SupervisedPiece,
  reason?: string,
): Promise<void> {
  const file = asleepFileFor(piece);
  await mkdir(dirname(file), { recursive: true });
  const record: AsleepRecord = {
    piece,
    since: new Date().toISOString(),
    ...(reason ? { reason } : {}),
  };
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(record, null, 2)}\n`);
  await rename(tmp, file);
}

/** The asleep marker, or null when absent, malformed, or for another piece. */
export async function readAsleepMarker(
  piece: SupervisedPiece,
): Promise<AsleepRecord | null> {
  try {
    const parsed = JSON.parse(
      await readFile(asleepFileFor(piece), "utf8"),
    ) as Partial<AsleepRecord>;
    if (parsed.piece !== piece || typeof parsed.since !== "string") return null;
    return {
      piece,
      since: parsed.since,
      ...(typeof parsed.reason === "string" ? { reason: parsed.reason } : {}),
    };
  } catch {
    return null;
  }
}

/** Clear the marker (a piece started again). */
export async function removeAsleepMarker(
  piece: SupervisedPiece,
): Promise<void> {
  await rm(asleepFileFor(piece), { force: true });
}

/** Whether a PID names a live process (EPERM still means it exists). */
export function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as { code?: string }).code === "EPERM";
  }
}
