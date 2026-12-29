// The wiring map's commands (chat mode): show or hide the map docked over the
// conversation. The App listens for these ids on
// interface-robot:chatmap-command and runs them through Record handlers keyed
// by ChatmapCommandId, so a registry row without a handler is a compile error.
// Paired show/hide only — session-only state; the map's expanded/lighting
// state stays on its existing UI paths.
//
// Pure data — no imports.

export const CHATMAP_COMMANDS = [
  {
    id: "chatmap.show",
    label: "Show wiring map",
    aria: "Show the wiring map in chat",
  },
  {
    id: "chatmap.hide",
    label: "Hide wiring map",
    aria: "Hide the wiring map in chat",
  },
] as const;

export type ChatmapCommandId = (typeof CHATMAP_COMMANDS)[number]["id"];

export const CHATMAP_COMMAND_EVENT = "interface-robot:chatmap-command";

/** The command's meta row by id, or undefined for an unknown id. */
export function chatmapCommandMeta(
  id: string,
): (typeof CHATMAP_COMMANDS)[number] | undefined {
  return CHATMAP_COMMANDS.find((c) => c.id === id);
}
