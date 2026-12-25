// Slot identity CLI: read or set the blue/green active pointer.
//
//   bun ./scripts/slots.ts status
//   bun ./scripts/slots.ts set blue|green
//   bun ./scripts/slots.ts clear   (remove the pointer: legacy layout)
//
// The pointer is $SUPERVISOR_DIR/active (default data/run/active); the
// supervisor resolves its state dir from it on every command (slots.ts).
// `set` records identity only: it starts, stops, and health-checks nothing.
// Sequence a swap yourself (start the target slot, verify it, then point) -
// the supervisor's own commands stay the gated way to touch the pieces.
// Pointer writes (set and clear) run under the cross-process deploy
// lock (deploy-lock.ts), the same lock a running deploy holds: a
// manual flip queues behind it (DEPLOY_LOCK_WAIT_MS, default 120s) or
// refuses without touching the pointer, instead of racing the
// deploy's flip/rollback.

import {
  isPidAlive,
  readPidfileAt,
  SUPERVISED_PIECES,
  type SupervisedPiece,
} from "../server/src/pidfile";
import {
  activeStateDir,
  clearActiveSlot,
  isSlot,
  otherSlot,
  readActiveSlot,
  slotDir,
  slotsRoot,
  writeActiveSlot,
} from "../server/src/slots";
import { DeployBusyError, withDeployLock } from "./deploy-lock";

/** The given pieces recorded in one dir, and how many name a live
 *  process. Callers pass the pieces that belong in a dir: slot dirs
 *  hold main only; the shared services (terminal, front door) keep
 *  their pidfiles at the root, so they are listed there, never
 *  implied absent from a slot line. */
async function piecesIn(
  dir: string,
  pieces: readonly SupervisedPiece[],
): Promise<{ text: string; live: number }> {
  const parts: string[] = [];
  let live = 0;
  for (const piece of pieces) {
    const record = await readPidfileAt(dir, piece);
    if (!record) {
      parts.push(`${piece} -`);
      continue;
    }
    const alive = isPidAlive(record.pid);
    if (alive) live += 1;
    parts.push(`${piece} ${alive ? `pid ${record.pid}` : `pid ${record.pid} dead`}`);
  }
  return { text: parts.join(" · "), live };
}

const [command, arg] = process.argv.slice(2);
const root = slotsRoot();

/** Run a pointer write under the deploy lock (see the header): queues
 *  behind a running deploy within DEPLOY_LOCK_WAIT_MS, else refuses
 *  with the pointer unchanged. */
async function writePointerUnderLock(fn: () => Promise<void>): Promise<void> {
  const waitMs = Number(process.env.DEPLOY_LOCK_WAIT_MS ?? 120_000);
  try {
    await withDeployLock(fn, { root, waitMs });
  } catch (err) {
    if (err instanceof DeployBusyError) {
      console.error(`slots: ${err.message} Pointer unchanged.`);
      process.exit(1);
    }
    throw err;
  }
}

if (command === "set") {
  if (!isSlot(arg)) {
    console.error("usage: slots.ts set blue|green");
    process.exit(2);
  }
  await writePointerUnderLock(async () => {
    await writeActiveSlot(arg, root);
  });
  const target = slotDir(arg, root);
  console.log(`active slot: ${arg} (${target})`);
  const pieces = await piecesIn(target, ["main"]);
  if (pieces.live === 0) {
    console.log(
      `note: ${arg} has no live piece (${pieces.text}); the supervisor reads it as down until one is started.`,
    );
  }
} else if (command === "clear") {
  // Manual rollback to the legacy layout: remove the pointer under the
  // same lock, so a clear can never race a deploy's flip/rollback.
  await writePointerUnderLock(async () => {
    await clearActiveSlot(root);
  });
  console.log(
    "active slot: none (legacy layout: the root itself is the state dir)",
  );
} else if (command === undefined || command === "status") {
  const active = readActiveSlot(root);
  console.log(`slots root: ${root}`);
  console.log(
    active
      ? `active: ${active} (state dir ${activeStateDir(root)})`
      : "active: none (legacy layout: the root itself is the state dir)",
  );
  for (const slot of [active ?? "blue", active ? otherSlot(active) : "green"]) {
    const pieces = await piecesIn(slotDir(slot, root), ["main"]);
    console.log(`  ${slot}: ${pieces.text}`);
  }
  if (active) {
    const shared = await piecesIn(root, ["terminal", "frontdoor"]);
    console.log(`  shared (root): ${shared.text}`);
    const legacy = await piecesIn(root, ["main"]);
    console.log(`  legacy root (rollback copy): ${legacy.text}`);
  } else {
    const all = await piecesIn(root, SUPERVISED_PIECES);
    console.log(`  root (legacy state dir): ${all.text}`);
  }
} else {
  console.error("usage: slots.ts status | slots.ts set blue|green | slots.ts clear");
  process.exit(2);
}
