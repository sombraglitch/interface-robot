// Voice-reply stop commands: turn automatic voice replies off on the canvas
// and in chat. The App listens for these ids on interface-robot:voice-command
// and runs them through Record handlers keyed by VoiceCommandId, so a
// registry row without a handler is a compile error.
//
// Stop-only batch: there are deliberately NO voice.canvasOn / voice.chatOn
// counterparts (and no on/enable descriptor in the capability catalog).
// Pure data — no imports.

export const VOICE_COMMANDS = [
  {
    id: "voice.canvasOff",
    label: "Canvas voice replies off",
    aria: "Turn automatic voice replies off on the canvas",
  },
  {
    id: "voice.chatOff",
    label: "Chat voice replies off",
    aria: "Turn automatic voice replies off in chat",
  },
] as const;

export type VoiceCommandId = (typeof VOICE_COMMANDS)[number]["id"];

export const VOICE_COMMAND_EVENT = "interface-robot:voice-command";

/** The command's meta row by id, or undefined for an unknown id. */
export function voiceCommandMeta(
  id: string,
): (typeof VOICE_COMMANDS)[number] | undefined {
  return VOICE_COMMANDS.find((c) => c.id === id);
}
