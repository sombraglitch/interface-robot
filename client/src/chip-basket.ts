// Pure helpers for the stage chips' basket: the ordered list of chips put
// away from the stage. The App owns the React state and persistence; these
// functions keep the ordering/dedupe rules in one place so the tray, the menu
// control, and the avatar's chips.basket commands all behave identically.
//
// Every stage chip (including chat) can be basketed; the chat page floats the
// basket tray/restore pill above it so chat is still retrievable there.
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

/** Every stage chip, in stage order (matches the server's CHIP_IDS). */
export const CHIP_BASKET_IDS: readonly BasketChipId[] = [
  "dock",
  "camera",
  "chat",
  "terminal",
  "canvas",
  "avatar",
];

/** Add chips to the basket, preserving the existing order and dropping
 *  duplicates. The chat chip is allowed like every other stage chip. */
export function putChipsInBasket(
  current: readonly BasketChipId[],
  targets: readonly BasketChipId[],
): BasketChipId[] {
  return [...new Set([...current, ...targets])];
}

/** Remove chips from the basket; unknown/non-present ids are harmless. */
export function takeChipsFromBasket(
  current: readonly BasketChipId[],
  targets: readonly BasketChipId[],
): BasketChipId[] {
  const remove = new Set(targets);
  return current.filter((id) => !remove.has(id));
}
