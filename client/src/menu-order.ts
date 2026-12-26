// Pure ordering helper for direct manipulation of the menu sheet's rows.
// The App owns the drag state and persistence; this keeps the
// remove-then-insert + protected-position rules testable on their own.

/**
 * Move `id` to `targetIndex` within `order`. `targetIndex` is the insertion
 * index in the list WITHOUT the dragged item (0 = before the first other
 * item, order.length - 1 = after the last). Locked ids (registry `protected`
 * controls such as camera-power) never move and are never shifted by an
 * insertion before them: the target is clamped to just after the last locked
 * item. Unknown or locked dragged ids return a copy unchanged.
 */
export function moveMenuItem(
  order: readonly string[],
  id: string,
  targetIndex: number,
  lockedIds: readonly string[] = [],
): string[] {
  const from = order.indexOf(id);
  if (from < 0) return [...order];
  const locked = new Set(lockedIds);
  if (locked.has(id)) return [...order];
  const without = order.filter((_, i) => i !== from);
  let minInsert = 0;
  for (let i = 0; i < without.length; i++) {
    if (locked.has(without[i]!)) minInsert = i + 1;
  }
  const clamped = Math.min(Math.max(targetIndex, minInsert), without.length);
  without.splice(clamped, 0, id);
  return without;
}
