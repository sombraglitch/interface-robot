// The preview-card commands: open/close/expand/move a functional preview
// beside the orb, by stable id. The App listens for these ids on
// interface-robot:preview-command (the same CustomEvent shape as the
// terminal/dock/canvas/camera/chat seams) and runs them through Record
// handlers keyed by PreviewCommandId, so a registry row without a handler is a
// compile error. The shared PreviewShell derives its buttons and accessible
// names from this table too — one registry for both buttons and external
// commands. Pure data — no imports.
//
// A preview is a VIEW into an existing surface (today: the terminal session,
// the chat conversation, and the camera feed, beside the orb), never a second
// owner of it: expanding hands off to the real interface's own show command,
// and the orb itself is untouched. Move accepts a named spot in the event's
// value: home / top-left / top-right / bottom-left / bottom-right / center.

export type PreviewCommandKind = "terminal" | "chat" | "camera";
export type PreviewCommandAction = "open" | "close" | "fullscreen" | "move";

export const PREVIEW_COMMANDS = [
  {
    id: "preview.terminal.open",
    label: "Preview terminal",
    aria: "Show the terminal preview beside the orb",
  },
  {
    id: "preview.terminal.close",
    label: "Close terminal preview",
    aria: "Close the terminal preview",
  },
  {
    id: "preview.terminal.fullscreen",
    label: "Expand terminal preview",
    aria: "Expand the terminal preview",
    bodyAria: "Expand the terminal preview to the full window",
  },
  {
    id: "preview.terminal.move",
    label: "Move terminal preview",
    aria: "Move terminal preview",
  },
  {
    id: "preview.chat.open",
    label: "Preview chat",
    aria: "Show the chat preview beside the orb",
  },
  {
    id: "preview.chat.close",
    label: "Close chat preview",
    aria: "Close the chat preview",
  },
  {
    id: "preview.chat.fullscreen",
    label: "Expand chat preview",
    aria: "Expand the chat preview",
    bodyAria: "Expand the chat preview to the chat page",
  },
  {
    id: "preview.chat.move",
    label: "Move chat preview",
    aria: "Move chat preview",
  },
  {
    id: "preview.camera.open",
    label: "Preview camera",
    aria: "Show the camera preview beside the orb",
  },
  {
    id: "preview.camera.close",
    label: "Close camera preview",
    aria: "Close the camera preview",
  },
  {
    id: "preview.camera.fullscreen",
    label: "Expand camera preview",
    aria: "Expand the camera preview",
    bodyAria: "Expand the camera preview to the canvas page",
  },
  {
    id: "preview.camera.move",
    label: "Move camera preview",
    aria: "Move camera preview",
  },
] as const;

export type PreviewCommandId = (typeof PREVIEW_COMMANDS)[number]["id"];

export interface PreviewCommandMeta {
  id: PreviewCommandId;
  label: string;
  aria: string;
  /** Accessible name for the card body's tap-to-expand button. */
  bodyAria?: string;
}

export const PREVIEW_COMMAND_EVENT = "interface-robot:preview-command";

/** Build a preview command id from its kind and action. */
export function previewCommandId(
  kind: PreviewCommandKind,
  action: PreviewCommandAction,
): PreviewCommandId {
  return `preview.${kind}.${action}` as PreviewCommandId;
}

/** The command's meta row by id, or undefined for an unknown id. */
export function previewCommandMeta(
  id: string,
): PreviewCommandMeta | undefined {
  return PREVIEW_COMMANDS.find((c) => c.id === id) as
    | PreviewCommandMeta
    | undefined;
}
