// The terminal window's command table: every button/key in the window has a
// stable id here, and TerminalWindow renders and dispatches through this one
// list (the CustomEvent seam at interface-robot:terminal-command lets the
// orb, voice, or ask bar invoke a command by id). Pure data — no imports —
// so tests can pin the ids without mounting the window.

export const TERMINAL_COMMANDS = [
  { id: "terminal.search", label: "⌕", aria: "Search terminal scrollback" },
  { id: "terminal.fontSmaller", label: "A−", aria: "Decrease terminal font size" },
  { id: "terminal.fontLarger", label: "A+", aria: "Increase terminal font size" },
  { id: "terminal.reset", label: "Reset", aria: "Reset terminal controls" },
  { id: "terminal.show", label: "Show", aria: "Show the terminal window" },
  { id: "terminal.putAway", label: "⌄", aria: "Put terminal away" },
  { id: "terminal.keyboard", label: "⌨", aria: "Toggle phone keyboard" },
  { id: "terminal.enter", label: "Enter", aria: "Send Enter key" },
  { id: "terminal.esc", label: "Esc", aria: "Send Escape key" },
  { id: "terminal.tab", label: "Tab", aria: "Send Tab key" },
  { id: "terminal.ctrl", label: "Ctrl", aria: "Sticky Control key — applies to the next typed character" },
  { id: "terminal.copy", label: "Copy", aria: "Copy selected terminal text" },
  { id: "terminal.copyCmd", label: "/copy", aria: "Type /copy into the terminal input" },
  { id: "terminal.clip", label: "Clip", aria: "Last response clipboard" },
  { id: "terminal.left", label: "←", aria: "Send left arrow key" },
  { id: "terminal.up", label: "↑", aria: "Send up arrow key" },
  { id: "terminal.down", label: "↓", aria: "Send down arrow key" },
  { id: "terminal.right", label: "→", aria: "Send right arrow key" },
  { id: "terminal.openShell", label: "+ Shell", aria: "Open a Shell terminal session" },
  { id: "terminal.openOpenCode", label: "+ OpenCode", aria: "Open a OpenCode terminal session" },
  { id: "terminal.openAgent", label: "+ Agent", aria: "Open a Agent terminal session" },
] as const;

export type TerminalCommandId = (typeof TERMINAL_COMMANDS)[number]["id"];

export const TERMINAL_COMMAND_EVENT = "interface-robot:terminal-command";

/** The command's meta row by id, or undefined for an unknown id. */
export function terminalCommandMeta(
  id: string,
): (typeof TERMINAL_COMMANDS)[number] | undefined {
  return TERMINAL_COMMANDS.find((c) => c.id === id);
}
