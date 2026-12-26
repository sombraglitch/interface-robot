// The chip basket tray's commands: hide the floating tray without changing
// its contents, or bring it back. The App listens for these ids on
// interface-robot:basket-command (the same CustomEvent shape as the
// preview/inputbar/terminal/dock/canvas/camera/chat seams) and runs them
// through Record handlers keyed by BasketCommandId, so a registry row without
// a handler is a compile error. The avatar dispatches the same ids through
// its explicit-ask subset.
//
// Pure data — no imports.

export const BASKET_COMMANDS = [
  { id: "basket.tray.hide", label: "Hide basket tray", aria: "Hide the chip basket tray" },
  { id: "basket.tray.show", label: "Show basket tray", aria: "Show the chip basket tray" },
  { id: "basket.tray.move", label: "Move basket tray", aria: "Move the chip basket tray to a named spot" },
  { id: "basket.tray.recolor", label: "Recolor basket tray", aria: "Recolor the chip basket tray" },
] as const;

export type BasketCommandId = (typeof BASKET_COMMANDS)[number]["id"];

export const BASKET_COMMAND_EVENT = "interface-robot:basket-command";

/** The command's meta row by id, or undefined for an unknown id. */
export function basketCommandMeta(
  id: string,
): (typeof BASKET_COMMANDS)[number] | undefined {
  return BASKET_COMMANDS.find((c) => c.id === id);
}
