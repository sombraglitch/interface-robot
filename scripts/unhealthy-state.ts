// Persisted unhealthy clock for the supervisor's tick.
//
// The cron tick is stateless, so "continuously unhealthy for the whole
// grace window" needs a clock that survives ticks: one timestamp per
// piece in SUPERVISOR_DIR, written under the supervisor lock and cleared
// whenever the piece is observed anything but unhealthy. A corrupt
// document reads as empty (the clock simply restarts), never as proof
// the grace window elapsed.

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  isSupervisedPiece,
  supervisorDir,
  type SupervisedPiece,
} from "../server/src/pidfile";

export interface UnhealthyState {
  version: 1;
  pieces: Partial<Record<SupervisedPiece, { unhealthySince: string | null }>>;
}

const empty = (): UnhealthyState => ({ version: 1, pieces: {} });

function stateFile(): string {
  return join(supervisorDir(), "unhealthy-state.json");
}

/** The stored state, or an empty one when absent/malformed. */
export async function readUnhealthyState(): Promise<UnhealthyState> {
  try {
    const parsed = JSON.parse(
      await readFile(stateFile(), "utf8"),
    ) as Partial<UnhealthyState>;
    if (parsed.version !== 1 || !parsed.pieces || typeof parsed.pieces !== "object") {
      return empty();
    }
    const pieces: UnhealthyState["pieces"] = {};
    for (const [piece, value] of Object.entries(parsed.pieces)) {
      if (!isSupervisedPiece(piece)) continue;
      const since = (value as { unhealthySince?: unknown } | null)?.unhealthySince;
      pieces[piece] = { unhealthySince: typeof since === "string" ? since : null };
    }
    return { version: 1, pieces };
  } catch {
    return empty();
  }
}

export async function writeUnhealthyState(state: UnhealthyState): Promise<void> {
  const path = stateFile();
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(state, null, 2)}\n`);
  await rename(tmp, path);
}

/** Set (or clear) one piece's unhealthy clock. Callers hold the lock. */
export async function setUnhealthySince(
  piece: SupervisedPiece,
  unhealthySince: string | null,
): Promise<void> {
  const state = await readUnhealthyState();
  state.pieces[piece] = { unhealthySince };
  await writeUnhealthyState(state);
}
