// The app menu sheet's commands: open, close, or toggle the hamburger sheet.
// The App listens for these ids on interface-robot:menu-command (the same
// CustomEvent shape as the preview/inputbar/basket/terminal/dock/canvas/
// camera/chat seams) and runs them through Record handlers keyed by
// MenuCommandId, so a registry row without a handler is a compile error. The
// avatar dispatches the same ids through its explicit-ask subset.
//
// Pure data — no imports.

export const MENU_COMMANDS = [
  { id: "menu.open", label: "Open menu", aria: "Open the menu" },
  { id: "menu.close", label: "Close menu", aria: "Close the menu" },
  { id: "menu.toggle", label: "Toggle menu", aria: "Toggle the menu" },
] as const;

export type MenuCommandId = (typeof MENU_COMMANDS)[number]["id"];

export const MENU_COMMAND_EVENT = "interface-robot:menu-command";

/** The command's meta row by id, or undefined for an unknown id. */
export function menuCommandMeta(
  id: string,
): (typeof MENU_COMMANDS)[number] | undefined {
  return MENU_COMMANDS.find((c) => c.id === id);
}
