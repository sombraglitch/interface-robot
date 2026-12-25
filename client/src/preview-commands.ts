// The preview-card commands: open/close/expand a functional preview
// beside the orb, by stable id. The App listens for these ids on
// interface-robot:preview-command (the same CustomEvent shape as the
// terminal/dock/canvas/camera/chat seams) and runs them through
// Record handlers keyed by PreviewCommandId, so a registry row
// without a handler is a compile error. Pure data — no imports.
//
// A preview is a VIEW into an existing surface (today: the terminal
// session, the chat conversation, and the canvas feed, beside the
// orb), never a second owner of it: expanding hands off to the real
// interface's own show command, and the orb itself is untouched.

export const PREVIEW_COMMANDS = [
  { id: "preview.terminal.open", label: "Preview terminal", aria: "Show the terminal preview beside the orb" },
  { id: "preview.terminal.close", label: "Close preview", aria: "Close the terminal preview" },
  { id: "preview.terminal.fullscreen", label: "Expand preview", aria: "Expand the preview into the terminal window" },
  { id: "preview.chat.open", label: "Preview chat", aria: "Show the chat preview beside the orb" },
  { id: "preview.chat.close", label: "Close chat preview", aria: "Close the chat preview" },
  { id: "preview.chat.fullscreen", label: "Expand chat preview", aria: "Expand the chat preview into the chat page" },
  { id: "preview.canvas.open", label: "Preview canvas", aria: "Show the canvas preview beside the orb" },
  { id: "preview.canvas.close", label: "Close canvas preview", aria: "Close the canvas preview" },
  { id: "preview.canvas.fullscreen", label: "Expand canvas preview", aria: "Expand the canvas preview to the canvas page" },
] as const;

export type PreviewCommandId = (typeof PREVIEW_COMMANDS)[number]["id"];

export const PREVIEW_COMMAND_EVENT = "interface-robot:preview-command";

/** The command's meta row by id, or undefined for an unknown id. */
export function previewCommandMeta(
  id: string,
): (typeof PREVIEW_COMMANDS)[number] | undefined {
  return PREVIEW_COMMANDS.find((c) => c.id === id);
}
