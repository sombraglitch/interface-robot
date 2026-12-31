// The avatar-mute commands: mute or unmute the orb's voice, all bubbles, and
// observer comments. User-only capability pair (USER_ONLY_PERMISSION): the App listens
// for these ids on interface-robot:avatar-mute-command and runs them through
// Record handlers keyed by AvatarMuteCommandId, so a registry row without a
// handler is a compile error. Canvas, agent, and observer callers are refused
// by the capability bridge; only caller "user" (a user surface / stage
// placement) can invoke. The Robot's layout order still has no avatar.muted
// field — the mute stays the user's switch alone.
//
// Pure data — no imports.

export const AVATAR_MUTE_COMMANDS = [
  {
    id: "avatar.muteOn",
    label: "Mute avatar",
    aria: "Mute the avatar's voice, bubbles, and comments",
  },
  {
    id: "avatar.muteOff",
    label: "Unmute avatar",
    aria: "Unmute the avatar's voice, bubbles, and comments",
  },
] as const;

export type AvatarMuteCommandId =
  (typeof AVATAR_MUTE_COMMANDS)[number]["id"];

export const AVATAR_MUTE_COMMAND_EVENT =
  "interface-robot:avatar-mute-command";

/** The command's meta row by id, or undefined for an unknown id. */
export function avatarMuteCommandMeta(
  id: string,
): (typeof AVATAR_MUTE_COMMANDS)[number] | undefined {
  return AVATAR_MUTE_COMMANDS.find((c) => c.id === id);
}
