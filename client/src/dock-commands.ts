// The dock's view commands: raising/putting away the slot machine and
// switching its list. View-only chrome, like the terminal window's command
// table — the useDock hook listens for these ids on
// interface-robot:dock-command so the orb, voice, or ask bar can invoke
// them. Pure data — no imports.

export const DOCK_COMMANDS = [
  { id: "dock.open", label: "Open dock", aria: "Open the dock" },
  { id: "dock.close", label: "Close dock", aria: "Close the dock" },
  { id: "dock.library", label: "Tool library", aria: "Open the tool library" },
  { id: "dock.windows", label: "Saved windows", aria: "Show saved windows" },
] as const;

export type DockCommandId = (typeof DOCK_COMMANDS)[number]["id"];

export const DOCK_COMMAND_EVENT = "interface-robot:dock-command";

/** The command's meta row by id, or undefined for an unknown id. */
export function dockCommandMeta(
  id: string,
): (typeof DOCK_COMMANDS)[number] | undefined {
  return DOCK_COMMANDS.find((c) => c.id === id);
}
