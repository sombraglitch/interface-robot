// Persisted idle-hysteresis state for the supervisor's sleep rule.
//
// The cron tick is stateless, so "fully idle for the whole grace window"
// needs a clock that survives ticks: one timestamp per piece in
// SUPERVISOR_DIR, written under the supervisor lock and cleared whenever
// the piece is woken. A corrupt document reads as empty (the clock simply
// restarts), never as proof of idleness.

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  isSupervisedPiece,
  supervisorDir,
  type SupervisedPiece,
} from "../server/src/pidfile";

export interface IdleState {
  version: 1;
  pieces: Partial<Record<SupervisedPiece, { zeroLiveSince: string | null }>>;
}

const empty = (): IdleState => ({ version: 1, pieces: {} });

function stateFile(): string {
  return join(supervisorDir(), "idle-state.json");
}

/** The stored state, or an empty one when absent/malformed. */
export async function readIdleState(): Promise<IdleState> {
  try {
    const parsed = JSON.parse(
      await readFile(stateFile(), "utf8"),
    ) as Partial<IdleState>;
    if (parsed.version !== 1 || !parsed.pieces || typeof parsed.pieces !== "object") {
      return empty();
    }
    const pieces: IdleState["pieces"] = {};
    for (const [piece, value] of Object.entries(parsed.pieces)) {
      if (!isSupervisedPiece(piece)) continue;
      const since = (value as { zeroLiveSince?: unknown } | null)?.zeroLiveSince;
      pieces[piece] = { zeroLiveSince: typeof since === "string" ? since : null };
    }
    return { version: 1, pieces };
  } catch {
    return empty();
  }
}

export async function writeIdleState(state: IdleState): Promise<void> {
  const path = stateFile();
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(state, null, 2)}\n`);
  await rename(tmp, path);
}

/** Set (or clear) one piece's idle clock. Callers hold the supervisor lock. */
export async function setIdleSince(
  piece: SupervisedPiece,
  zeroLiveSince: string | null,
): Promise<void> {
  const state = await readIdleState();
  state.pieces[piece] = { zeroLiveSince };
  await writeIdleState(state);
}
