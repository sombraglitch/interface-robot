// The terminal host seam (2026-12-15, first terminal slice).
//
// A real terminal needs a PTY — OpenCode's TUI checks for a
// TTY and degrades or refuses without one — so live sessions
// can only run where a long-lived process can own them: the
// standalone server on the owner's laptop. The Muse Space
// sandbox has no PTY and actions are request/response, so
// here the host honestly reports unavailable and the terminal
// window shows that state instead of pretending.
//
// This module is the seam the one-to-one rule allows to
// differ. Main (Space + repo) ships this stub; the
// laptop-setup branch replaces the implementation behind the
// same interface with the real PTY host (ConPTY via node-pty
// under Bun, or a Node sidecar owning PTYs if node-pty won't
// load there). Nothing else in main changes when it does:
// the registry actions (terminal.ts) call onOpen/onClose, the
// client speaks the WebSocket protocol documented in
// terminal.ts, and status() decides which face the window
// wears.
//
// What the branch implementation must honor (blueprint:
// goals/canvas-chat-loop/knowledge/incubator/terminal-window.md):
//  - Localhost only: the WS endpoint and these hooks refuse
//    non-loopback callers. A terminal socket is remote code
//    execution by design; it is never reachable off-machine.
//  - No secrets echo: sessions spawn with the server's
//    environment minus key variables (LLM_API_KEY,
//    TTS_API_KEY, SEARCH_API_KEY, …) so `env` in a terminal
//    can't print keys into scrollback or screenshots.
//  - Scrollback is a bounded in-memory ring buffer per
//    session (last ~256 KB), replayed on WS connect, never
//    persisted to the DB or the dock.
//  - Kill switch: onClose kills the session's process tree;
//    server shutdown kills every session. No orphan shells.
//  - Approval gates govern the AGENT channel: opening or
//    writing an owner:"agent" session checks
//    loadApprovalGates (actions/settings.ts) and asks first
//    while gates are on. the owner's own typing is never gated.

/** One terminal session as the registry describes it — the
 *  JSON management layer. The PTY process behind it (when a
 *  host exists) is the editable-code side of the split. */
export type TerminalSessionMeta = {
  /** Stable id; also the WS path segment: /terminal/<id>. */
  id: string;
  /** Tab label ("PowerShell", "OpenCode", "Agent"). */
  title: string;
  /** What the session runs — a shell, opencode, anything.
   *  Nothing is hardcoded to OpenCode; it is just a command. */
  command: string;
  /** Working directory; "" = the host's default folder. */
  cwd: string;
  /** Whose session: the owner's own tab, or the agent's tab it
   *  visibly works in while his stays live beside it. */
  owner: "user" | "agent";
  /** Lifecycle as last reported by the host. "idle" is also
   *  the no-host state: remembered in the registry, not
   *  running anywhere, ready to relaunch on the laptop. */
  state: "starting" | "running" | "idle" | "exited";
  cols: number;
  rows: number;
};

export type TerminalHostStatus = {
  /** True only where a real PTY host answers (the laptop). */
  available: boolean;
  /** Why not, in words the window can show as-is. Null when
   *  available. */
  reason: string | null;
  /** The host's default shell name ("PowerShell"), when it
   *  has one to name. */
  shell: string | null;
};

export interface TerminalHost {
  status(): TerminalHostStatus;
  /** A session was registered (or relaunched): spawn its PTY
   *  and return the state it landed in. The stub spawns
   *  nothing and reports "idle". */
  onOpen(session: TerminalSessionMeta): Promise<TerminalSessionMeta["state"]>;
  /** A session was closed: kill its process tree. The stub
   *  has nothing to kill. */
  onClose(id: string): Promise<void>;
}

/** Main's host: no PTY anywhere this code runs as the Space.
 *  The branch swaps this object for the real host. */
export const terminalHost: TerminalHost = {
  status(): TerminalHostStatus {
    return {
      available: false,
      reason:
        "Terminals run on your computer version — this Space has no terminal host, so sessions here are remembered tabs only, ready to relaunch on your laptop.",
      shell: null,
    };
  },
  async onOpen(): Promise<TerminalSessionMeta["state"]> {
    return "idle";
  },
  async onClose(): Promise<void> {},
};
