// The canvas commands: show/hide the creation and clear the overlay, by
// stable id. The App listens for these ids on interface-robot:canvas-command
// (the same CustomEvent shape as the terminal/dock seams) so the orb, voice,
// or ask bar can show, hide, or clear the canvas without a build pass.
// Pure data — no imports.

export const CANVAS_COMMANDS = [
  { id: "canvas.show", label: "Show canvas", aria: "Show the canvas creation" },
  { id: "canvas.hide", label: "Hide canvas", aria: "Hide the canvas creation" },
  { id: "canvas.toggle", label: "Toggle canvas", aria: "Show or hide the canvas creation" },
  { id: "canvas.clear", label: "Clear overlay", aria: "Clear the overlay" },
] as const;

export type CanvasCommandId = (typeof CANVAS_COMMANDS)[number]["id"];

export const CANVAS_COMMAND_EVENT = "interface-robot:canvas-command";

/** The command's meta row by id, or undefined for an unknown id. */
export function canvasCommandMeta(
  id: string,
): (typeof CANVAS_COMMANDS)[number] | undefined {
  return CANVAS_COMMANDS.find((c) => c.id === id);
}
