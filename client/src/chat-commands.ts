// The chat commands: page switching and transcript visibility, by stable
// id. The App listens for these ids on interface-robot:chat-command (the
// same CustomEvent shape as the terminal/dock/canvas/camera seams) so the
// chip, voice matcher, orb, or ask bar can show/hide chat and the transcript
// through one path. Pure data — no imports.

export const CHAT_COMMANDS = [
  { id: "chat.show", label: "Open chat", aria: "Switch to chat mode" },
  { id: "chat.hide", label: "Back to canvas", aria: "Switch to canvas mode" },
  { id: "chat.toggle", label: "Toggle chat", aria: "Switch between chat and canvas mode" },
  { id: "transcript.show", label: "Show transcript", aria: "Show the chat transcript" },
  { id: "transcript.hide", label: "Hide transcript", aria: "Hide the chat transcript" },
  { id: "transcript.toggle", label: "Toggle transcript", aria: "Toggle the chat transcript" },
] as const;

export type ChatCommandId = (typeof CHAT_COMMANDS)[number]["id"];

export const CHAT_COMMAND_EVENT = "interface-robot:chat-command";

/** The command's meta row by id, or undefined for an unknown id. */
export function chatCommandMeta(
  id: string,
): (typeof CHAT_COMMANDS)[number] | undefined {
  return CHAT_COMMANDS.find((c) => c.id === id);
}
