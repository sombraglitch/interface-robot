// Persisted crash-restart history for the supervisor's tick.
//
// The breaker and backoff need memory across ticks, so each piece's streak
// is stored beside the other supervisor state. A corrupt document reads as
// empty, which only makes the next crash restart eager again - never a
// reason to hold.

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  isSupervisedPiece,
  supervisorDir,
  type SupervisedPiece,
} from "../server/src/pidfile";
import {
  EMPTY_CRASH_HISTORY,
  type CrashHistory,
} from "./supervisor-contract";

export interface CrashState {
  version: 1;
  pieces: Partial<Record<SupervisedPiece, CrashHistory>>;
}

const empty = (): CrashState => ({ version: 1, pieces: {} });

function stateFile(): string {
  return join(supervisorDir(), "crash-state.json");
}

function cleanHistory(value: unknown): CrashHistory {
  const raw = value as Partial<CrashHistory> | null;
  return {
    attempts:
      typeof raw?.attempts === "number" && Number.isFinite(raw.attempts)
        ? Math.max(0, Math.trunc(raw.attempts))
        : 0,
    lastAttemptAt:
      typeof raw?.lastAttemptAt === "string" ? raw.lastAttemptAt : null,
    streakStartedAt:
      typeof raw?.streakStartedAt === "string" ? raw.streakStartedAt : null,
  };
}

/** The stored state, or an empty one when absent/malformed. */
export async function readCrashState(): Promise<CrashState> {
  try {
    const parsed = JSON.parse(
      await readFile(stateFile(), "utf8"),
    ) as Partial<CrashState>;
    if (parsed.version !== 1 || !parsed.pieces || typeof parsed.pieces !== "object") {
      return empty();
    }
    const pieces: CrashState["pieces"] = {};
    for (const [piece, value] of Object.entries(parsed.pieces)) {
      if (isSupervisedPiece(piece)) pieces[piece] = cleanHistory(value);
    }
    return { version: 1, pieces };
  } catch {
    return empty();
  }
}

export async function writeCrashState(state: CrashState): Promise<void> {
  const path = stateFile();
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(state, null, 2)}\n`);
  await rename(tmp, path);
}

/** Store one piece's history. Callers hold the supervisor lock. */
export async function setCrashHistory(
  piece: SupervisedPiece,
  history: CrashHistory,
): Promise<void> {
  const state = await readCrashState();
  state.pieces[piece] = history;
  await writeCrashState(state);
}

/** One piece's history, or an empty one. */
export async function crashHistoryFor(
  piece: SupervisedPiece,
): Promise<CrashHistory> {
  const state = await readCrashState();
  return state.pieces[piece] ?? { ...EMPTY_CRASH_HISTORY };
}
