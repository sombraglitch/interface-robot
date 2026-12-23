// Slot identity CLI: read or set the blue/green active pointer.
//
//   bun ./scripts/slots.ts status
//   bun ./scripts/slots.ts set blue|green
//
// The pointer is $SUPERVISOR_DIR/active (default data/run/active); the
// supervisor resolves its state dir from it on every command (slots.ts).
// `set` records identity only: it starts, stops, and health-checks nothing.
// Sequence a swap yourself (start the target slot, verify it, then point) -
// the supervisor's own commands stay the gated way to touch the pieces.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isPidAlive, SUPERVISED_PIECES } from "../server/src/pidfile";
import {
  activeStateDir,
  isSlot,
  otherSlot,
  readActiveSlot,
  slotDir,
  slotsRoot,
  writeActiveSlot,
} from "../server/src/slots";

/** The pieces recorded in one dir, and how many name a live process. */
async function piecesIn(dir: string): Promise<{ text: string; live: number }> {
  const parts: string[] = [];
  let live = 0;
  for (const piece of SUPERVISED_PIECES) {
    try {
      const record = JSON.parse(
        await readFile(join(dir, `${piece}.json`), "utf8"),
      ) as { pid?: unknown };
      const pid = typeof record.pid === "number" ? record.pid : null;
      if (pid !== null && isPidAlive(pid)) live += 1;
      parts.push(
        `${piece} ${pid === null ? "?" : isPidAlive(pid) ? `pid ${pid}` : `pid ${pid} dead`}`,
      );
    } catch {
      parts.push(`${piece} -`);
    }
  }
  return { text: parts.join(" · "), live };
}

const [command, arg] = process.argv.slice(2);
const root = slotsRoot();

if (command === "set") {
  if (!isSlot(arg)) {
    console.error("usage: slots.ts set blue|green");
    process.exit(2);
  }
  await writeActiveSlot(arg, root);
  const target = slotDir(arg, root);
  console.log(`active slot: ${arg} (${target})`);
  const pieces = await piecesIn(target);
  if (pieces.live === 0) {
    console.log(
      `note: ${arg} has no live piece (${pieces.text}); the supervisor reads it as down until one is started.`,
    );
  }
} else if (command === undefined || command === "status") {
  const active = readActiveSlot(root);
  console.log(`slots root: ${root}`);
  console.log(
    active
      ? `active: ${active} (state dir ${activeStateDir(root)})`
      : "active: none (legacy layout: the root itself is the state dir)",
  );
  for (const slot of [active ?? "blue", active ? otherSlot(active) : "green"]) {
    const pieces = await piecesIn(slotDir(slot, root));
    console.log(`  ${slot}: ${pieces.text}`);
  }
  if (active) {
    console.log(`  legacy root: ${(await piecesIn(root)).text}`);
  }
} else {
  console.error("usage: slots.ts status | slots.ts set blue|green");
  process.exit(2);
}
