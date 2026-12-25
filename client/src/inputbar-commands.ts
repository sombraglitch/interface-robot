// The input-bar piece commands: hide/show/move/recolor the ACTUAL
// ask bar (never a preview copy of it). The App listens for these ids
// on interface-robot:inputbar-command (the same CustomEvent shape as
// the preview/terminal/dock seams) and runs them through Record
// handlers keyed by InputBarCommandId. Pure data — no imports.
//
// Move/recolor carry a value (spot label / color name) in the event
// detail: { command: id, value?: string }.

export const INPUTBAR_COMMANDS = [
  { id: "inputbar.hide", label: "Hide input bar", aria: "Hide the input bar" },
  { id: "inputbar.show", label: "Show input bar", aria: "Show the input bar" },
  { id: "inputbar.move", label: "Move input bar", aria: "Move the input bar to a named spot" },
  { id: "inputbar.recolor", label: "Recolor input bar", aria: "Recolor the input bar" },
] as const;

export type InputBarCommandId = (typeof INPUTBAR_COMMANDS)[number]["id"];

export const INPUTBAR_COMMAND_EVENT = "interface-robot:inputbar-command";

/** The command's meta row by id, or undefined for an unknown id. */
export function inputbarCommandMeta(
  id: string,
): (typeof INPUTBAR_COMMANDS)[number] | undefined {
  return INPUTBAR_COMMANDS.find((c) => c.id === id);
}
