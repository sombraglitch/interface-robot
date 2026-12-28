// Blue/green slot identity for the supervisor's state.
//
// The supervisor's state (pidfiles, asleep markers, idle and crash history,
// the event log, the lifecycle lock) lives in one state dir. A blue/green
// deployment runs two copies, one per slot, and an active pointer says which
// slot is being served: `<SUPERVISOR_DIR>/active` containing "blue" or
// "green" (written atomically). With the pointer, the state dir is
// `<SUPERVISOR_DIR>/<slot>/`; without it the root itself is the state dir -
// the pre-slots layout - so an existing install keeps working untouched.
//
// This module only resolves identity. `scripts/slots.ts` writes the pointer;
// the swap (start, health-check, then point) stays the supervisor's job.

import { readFileSync } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

export const SLOTS = ["blue", "green"] as const;
export type Slot = (typeof SLOTS)[number];

/** Pointer file inside the slots root: the active slot's name. */
export const ACTIVE_POINTER = "active";

/** The slots root: SUPERVISOR_DIR when set (verbatim — a relative
 *  value stays cwd-relative, as it always has); otherwise anchored
 *  at THIS checkout's data/run (server/src -> repo root), mirroring
 *  mcp-server.ts's pinned REPO_ROOT. The anchor makes CLI invocations
 *  from any cwd resolve the same state dir instead of silently
 *  pointing at <cwd>/data/run. Every correctly-invoked flow (cwd =
 *  repo root, or env explicit — which is how the supervisor spawns
 *  pieces and how the tests run) resolves to the identical path as
 *  before, so lock locations and deploy lock ordering are unchanged. */
export function slotsRoot(): string {
  const fromEnv = process.env.SUPERVISOR_DIR;
  return fromEnv
    ? resolve(fromEnv)
    : join(import.meta.dir, "..", "..", "data", "run");
}

export function isSlot(value: unknown): value is Slot {
  return (SLOTS as readonly unknown[]).includes(value);
}

export function slotDir(slot: Slot, root = slotsRoot()): string {
  return join(root, slot);
}

/** The slot a swap would target from `slot`. */
export function otherSlot(slot: Slot): Slot {
  return slot === "blue" ? "green" : "blue";
}

/** The pointer's slot, or null when absent or malformed. A malformed
 *  pointer reads as absent (the root layout), never as proof of a slot. */
export function readActiveSlot(root = slotsRoot()): Slot | null {
  try {
    const raw = readFileSync(join(root, ACTIVE_POINTER), "utf8").trim();
    return isSlot(raw) ? raw : null;
  } catch {
    return null;
  }
}

/** The supervisor's state dir: the active slot's, or the root without a
 *  pointer (the pre-slots layout). Idempotent: inside a slot dir there is
 *  no nested pointer, so a slot dir resolves to itself. */
export function activeStateDir(root = slotsRoot()): string {
  const slot = readActiveSlot(root);
  return slot ? slotDir(slot, root) : root;
}

/** Point the supervisor at one slot (atomic: temp file then rename). This
 *  records identity only - it starts, stops, and checks nothing. */
export async function writeActiveSlot(
  slot: Slot,
  root = slotsRoot(),
): Promise<void> {
  if (!isSlot(slot)) throw new Error(`Unknown slot "${String(slot)}".`);
  await mkdir(root, { recursive: true });
  const file = join(root, ACTIVE_POINTER);
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, `${slot}\n`);
  await rename(tmp, file);
}

/** Remove the pointer: back to the root layout (a deploy rollback to the
 *  legacy state). */
export async function clearActiveSlot(root = slotsRoot()): Promise<void> {
  await rm(join(root, ACTIVE_POINTER), { force: true });
}
