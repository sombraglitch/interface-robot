// Pure helpers for the stage chips' basket: the ordered list of chips put
// away from the stage. The App owns the React state and persistence; these
// functions keep the ordering/dedupe/protected-chip rules in one place so
// the tray, the menu control, and the avatar's chips.basket commands all
// behave identically.
//
// The chat chip is the way back to chat and the chat page covers the tray,
// so it can never be basketed (the server enforces the same rule).
//
// Kept import-free so the server/test tsconfigs can load this module without
// pulling the client TSX graph in (the ChipId union is structurally the same
// as the one in settings.ts).

export type BasketChipId =
  | "dock"
  | "camera"
  | "chat"
  | "terminal"
  | "canvas"
  | "avatar";

export const PROTECTED_CHIP: BasketChipId = "chat";

/** Every stage chip, in stage order (matches the server's CHIP_IDS). */
export const CHIP_BASKET_IDS: readonly BasketChipId[] = [
  "dock",
  "camera",
  "chat",
  "terminal",
  "canvas",
  "avatar",
];

/** Add chips to the basket without hiding the protected chat chip,
 *  preserving the existing order and dropping duplicates. */
export function putChipsInBasket(
  current: readonly BasketChipId[],
  targets: readonly BasketChipId[],
): BasketChipId[] {
  return [
    ...new Set([
      ...current,
      ...targets.filter((id) => id !== PROTECTED_CHIP),
    ]),
  ];
}

/** Remove chips from the basket; unknown/non-present ids are harmless. */
export function takeChipsFromBasket(
  current: readonly BasketChipId[],
  targets: readonly BasketChipId[],
): BasketChipId[] {
  const remove = new Set(targets);
  return current.filter((id) => !remove.has(id));
}
