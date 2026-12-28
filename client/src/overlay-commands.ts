// The overlay pages' commands: open/close the Saved captures gallery and
// the Asked-regions history. The App listens for these ids on
// interface-robot:overlay-command and runs them through Record handlers
// keyed by OverlayCommandId, so a registry row without a handler is a
// compile error. Only open/close exist here — delete, clear, and the
// media picker stay off the command/capability surface (batch six).
//
// Pure data — no imports.

export const OVERLAY_COMMANDS = [
  {
    id: "captures.open",
    label: "Open saved captures",
    aria: "Open the saved captures gallery",
  },
  {
    id: "captures.close",
    label: "Close saved captures",
    aria: "Close the saved captures gallery",
  },
  {
    id: "history.open",
    label: "Open history",
    aria: "Open the asked-regions history",
  },
  {
    id: "history.close",
    label: "Close history",
    aria: "Close the asked-regions history",
  },
] as const;

export type OverlayCommandId = (typeof OVERLAY_COMMANDS)[number]["id"];

export const OVERLAY_COMMAND_EVENT = "interface-robot:overlay-command";

/** The command's meta row by id, or undefined for an unknown id. */
export function overlayCommandMeta(
  id: string,
): (typeof OVERLAY_COMMANDS)[number] | undefined {
  return OVERLAY_COMMANDS.find((c) => c.id === id);
}
