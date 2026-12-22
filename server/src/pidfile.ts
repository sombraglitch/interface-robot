// Supervisor pidfiles: owned process identity for the detached pieces.
//
// The supervisor's first job is knowing what is running. Today that is
// re-derived with `pgrep`, which can pick a stale process. Each piece writes
// a small record when it starts and removes it on a clean shutdown; the
// read-only status command reads them. Nothing here starts, stops, or kills
// a process.
//
// Location: SUPERVISOR_DIR, default data/run/ (gitignored local state).

import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

/** The pieces the supervisor knows. This is the single runtime list; the
 *  type derives from it, so adding a piece is one edit here. */
export const SUPERVISED_PIECES = ["main", "terminal"] as const;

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

export function supervisorDir(): string {
  return resolve(process.env.SUPERVISOR_DIR ?? "data/run");
}

function fileFor(piece: SupervisedPiece): string {
  return join(supervisorDir(), `${piece}.json`);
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

/** The recorded owner, or null when absent/malformed. */
export async function readPidfile(
  piece: SupervisedPiece,
): Promise<PidRecord | null> {
  try {
    const parsed = JSON.parse(
      await readFile(fileFor(piece), "utf8"),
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

/** Whether a PID names a live process (EPERM still means it exists). */
export function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as { code?: string }).code === "EPERM";
  }
}
