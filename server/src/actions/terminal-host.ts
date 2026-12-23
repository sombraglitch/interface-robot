// The terminal host seam (2026-12-15, first terminal slice).
//
// A real terminal needs a PTY — OpenCode's TUI checks for a
// TTY and degrades or refuses without one — so live sessions
// can only run where a long-lived process can own them: the
// standalone server on the user's laptop. The Muse Space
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
//    while gates are on. the user's own typing is never gated.

import { createPtyTerminalHost } from "../adapters/terminal-pty";

/** One terminal session as the registry describes it — the
 *  JSON management layer. The PTY process behind it (when a
 *  host exists) is the editable-code side of the split. */
export type TerminalSessionMeta = {
  /** Stable id; also the WS path segment: /terminal/<id>. */
  id: string;
  /** Tab label ("Shell", "OpenCode", "Agent"). */
  title: string;
  /** What the session runs — a shell, opencode, anything.
   *  Nothing is hardcoded to OpenCode; it is just a command. */
  command: string;
  /** Working directory; "" = the host's default folder. */
  cwd: string;
  /** Whose session: the user's own tab, or the agent's tab it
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
  /** The host's default shell name ("bash"), when it
   *  has one to name. */
  shell: string | null;
};

/** Read-only idle facts: what an idle policy would need to decide,
 *  and nothing it would act on. */
export type TerminalIdleFacts = {
  /** Sessions whose process is live (starting or running). */
  liveSessions: number;
  /** Client sockets currently attached to a live session. */
  attachedSockets: number;
  /** Last PTY output or client input, ISO time; null if none yet. */
  lastActivityAt: string | null;
};

/** The slice of a WebSocket the data plane needs — satisfied by
 *  Bun's ServerWebSocket and by test doubles alike. */
export interface TerminalSocketLike {
  send(data: string | Uint8Array): void;
  close(code?: number, reason?: string): void;
}

export interface TerminalHost {
  status(): TerminalHostStatus;
  /** A session was registered (or relaunched): spawn its PTY
   *  and return the state it landed in. The stub spawns
   *  nothing and reports "idle". */
  onOpen(session: TerminalSessionMeta): Promise<TerminalSessionMeta["state"]>;
  /** A session was closed: kill its process tree. The stub
   *  has nothing to kill. */
  onClose(id: string): Promise<void>;
  /** Data plane (real hosts only): attach a socket to a live
   *  session — replay-start, scrollback, replay-end, state.
   *  Returns false for an unknown id (server closes 4404). */
  attach?(id: string, socket: TerminalSocketLike): boolean;
  /** Relaunch a remembered session whose process is not live
   *  (e.g. after a server restart): spawn it again from its
   *  registry metadata. Returns true when the id now names a
   *  live session the socket can attach to; false for unknown
   *  or already-exited ids (server closes 4404). */
  relaunch?(id: string): Promise<boolean>;
  detach?(id: string, socket: TerminalSocketLike): void;
  /** One client frame: JSON {type:"input"|"resize"|"ping", …}
   *  as text, or raw bytes to write to the PTY. */
  handleMessage?(
    id: string,
    socket: TerminalSocketLike,
    data: string | Uint8Array,
  ): void;
  /** Kill every session (server shutdown). */
  closeAll?(): Promise<void>;
  /** Read-only idle facts (live sessions, attached sockets, last
   *  activity). Never changes anything. */
  facts?(): TerminalIdleFacts;
  /** Capability channel (real hosts only): the agent types into
   *  a live session through here — the server-side twin of a
   *  client "input" frame. Returns false when no live session
   *  backs the id on this host. Gating lives in the actions
   *  layer (approval gates), not here. */
  write?(id: string, data: string): boolean;
  /** Capability channel: the session's recent output as plain
   *  text (ANSI stripped, tail-bounded) so the agent can see
   *  what is on screen. Null for an id with no session state on
   *  this host; "" when live but silent so far. */
  snapshot?(id: string, maxChars?: number): string | null;
}

/** Main's host: no PTY anywhere this code runs as the Space.
 *  The branch swaps this object for the real host. */
const stubHost: TerminalHost = {
  status(): TerminalHostStatus {
    return {
      available: false,
      reason:
        "The terminal host is off on this server — sessions here are remembered tabs only. Set TERMINAL_HOST=pty in the server .env and restart to run them live.",
      shell: null,
    };
  },
  async onOpen(): Promise<TerminalSessionMeta["state"]> {
    return "idle";
  },
  async onClose(): Promise<void> {},
  facts(): TerminalIdleFacts {
    return { liveSessions: 0, attachedSockets: 0, lastActivityAt: null };
  },
};

// The real PTY host (adapters/terminal-pty.ts), selected only by
// explicit env opt-in so every other environment keeps the stub
// above bit-for-bit. The standalone phone/Linux setup sets
// TERMINAL_HOST=pty in .env (see .env.example).
export const terminalHost: TerminalHost =
  process.env.TERMINAL_HOST === "pty" ? createPtyTerminalHost() : stubHost;
