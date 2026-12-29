// The canvas clipboard's commands: turn the phone's native select/copy/paste
// menu on or off for the canvas and terminal. The App listens for these ids
// on interface-robot:clipboard-command and runs them through Record handlers
// keyed by ClipboardCommandId, so a registry row without a handler is a
// compile error. Paired on/off only — session-only state.
//
// Pure data — no imports.

export const CLIPBOARD_COMMANDS = [
  {
    id: "clipboard.on",
    label: "Canvas clipboard on",
    aria: "Turn the phone's clipboard menu on for the canvas and terminal",
  },
  {
    id: "clipboard.off",
    label: "Canvas clipboard off",
    aria: "Turn the phone's clipboard menu off for the canvas and terminal",
  },
] as const;

export type ClipboardCommandId = (typeof CLIPBOARD_COMMANDS)[number]["id"];

export const CLIPBOARD_COMMAND_EVENT = "interface-robot:clipboard-command";

/** The command's meta row by id, or undefined for an unknown id. */
export function clipboardCommandMeta(
  id: string,
): (typeof CLIPBOARD_COMMANDS)[number] | undefined {
  return CLIPBOARD_COMMANDS.find((c) => c.id === id);
}
