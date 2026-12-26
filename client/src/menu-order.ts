// Pure ordering helpers for the menu sheet's rows: direct-manipulation
// remove-then-insert with protected positions, plus the shared relevance test
// for "the user is asking to rearrange the menu" (used by both the client's
// command router and the server's capability index).
import { CONTROL_REGISTRY } from "./registry";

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

const MENU_WORD_RE = /\b(menu|hamburger|sheet)\b/i;
const MENU_REORDER_RE = /\b(rearrange|reorder|reorganize|tidy|sort)\b/i;
const MENU_ORDER_RE =
  /\b(move|put|shift|send|bring|place|push|order|group|first|last|top|bottom|up|down|above|below|higher|lower|remove|add|delete|update|change|edit|resize|recolor|relabel|rename)\b/i;
const MENU_NOUN_RE =
  /\b(toggle|toggles|control|controls|button|buttons|item|items|entry|entries|option|options|setting|settings|category|categories|tab|tabs|section|sections|row|rows|group|groups|menu|list)\b/i;
const OTHER_SHELL_RE =
  /\b(preview|input bar|basket|tray|chip|chips|canvas|dock|wallpaper|skin)\b/i;
const MENU_CONTROL_TERMS = CONTROL_REGISTRY.filter(
  (def) => def.tab !== "stage",
).flatMap((def) => [def.id.toLowerCase(), def.label.toLowerCase()]);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function mentionsMenuControl(text: string): boolean {
  const lower = text.toLowerCase();
  return MENU_CONTROL_TERMS.some(
    (term) =>
      term.length >= 3 &&
      new RegExp(`\\b${escapeRegExp(term)}\\b`, "i").test(lower),
  );
}

/** Whether an ask is about rearranging the menu/shell order. Natural
 *  phrasing counts too: “move the toggles up/down in each category” has no
 *  word “menu” but is clearly an ordering ask about the menu's groups and
 *  controls. */
export function isMenuRearrangeRequest(
  instruction?: string | null,
): boolean {
  if (!instruction) return false;
  if (MENU_WORD_RE.test(instruction)) return true;
  if (MENU_REORDER_RE.test(instruction)) return true;
  if (!MENU_ORDER_RE.test(instruction)) return false;
  if (MENU_NOUN_RE.test(instruction)) return true;
  return (
    !OTHER_SHELL_RE.test(instruction) &&
    !/\b(on|off)\b/i.test(instruction) &&
    mentionsMenuControl(instruction)
  );
}
