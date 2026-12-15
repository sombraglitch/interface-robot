// The terminal window's control plane (2026-12-15, first
// terminal slice): the session registry and the three actions
// that manage it — list / open / close session METADATA.
//
// The shape (the owner's direction): not a transcript toggle. The
// terminal is its own dockable window, popped up from a chip,
// and its tabs are sessions — one tab can hold the real
// OpenCode harness live, another is the agent's own tab it
// writes in while his stays live beside it. Nothing is locked
// to OpenCode: a session is just a command + cwd.
//
// Where sessions actually run: a PTY host on the standalone
// server (the owner's laptop), behind the seam in
// terminal-host.ts. Main ships the unavailable stub — the
// Space sandbox has no PTY — so here these actions manage the
// remembered registry (titles/commands ready to relaunch on
// the computer version) and the window wears its honest
// unavailable state. The laptop-setup branch swaps in the
// real host behind the same interface; these actions, the
// registry shape, and the client do not change.
//
// ---- The data plane: WS /terminal/:sessionId ----
// Actions are the control plane; the socket is only bytes.
// The branch host implements exactly this protocol (the
// client in client/src/terminal-window.tsx already speaks
// it; it connects only when host.available is true):
//
//   Endpoint:  WS /terminal/<sessionId>   (same origin as the
//              standalone server; localhost connections only —
//              refuse non-loopback upgrades, close 4403)
//   Unknown session id: close 4404 (client stops retrying).
//
//   Client → server, TEXT frames, JSON:
//     { "type": "input",  "data": "<keystrokes, UTF-8>" }
//     { "type": "resize", "cols": 80, "rows": 24 }
//     { "type": "ping" }                      (keepalive, ~25s)
//   The client sends "resize" immediately on connect, before
//   any input, and again whenever the window's grid changes.
//
//   Server → client, BINARY frames: raw PTY output bytes,
//   exactly as the process wrote them (ANSI and all — xterm.js
//   renders; nobody parses). Scrollback replay and live output
//   are the same kind of frame, told apart only by the
//   control frames around the replay.
//
//   Server → client, TEXT frames, JSON:
//     { "type": "replay-start" }  — sent first on every
//        connect; the client resets its terminal, then the
//        host replays the session's bounded scrollback ring
//        (last ~256 KB, memory-only) as binary frames, then:
//     { "type": "replay-end" }    — everything after this is
//        live output. Reconnects replay the same way, so a
//        dropped socket never duplicates or loses the screen.
//     { "type": "state", "state": "running" | "idle" |
//        "exited", "exitCode": <number, only when exited> }
//     { "type": "error", "message": "<words for the window>" }
//     { "type": "pong" }          — answer to "ping".
//
//   Client reconnect: exponential backoff (0.5s → 8s cap,
//   jittered) while the session exists; close codes 4403 /
//   4404 stop retrying for good. Input typed while the socket
//   is down is dropped, never queued into a later session.
//
// Approval gates: the owner's own typing (the WS data plane) is
// never gated. The agent channel is — terminalWrite /
// terminalRead below check loadApprovalGates
// (actions/settings.ts) and refuse while gates are on, the
// same ask-first form as the locked agent spawn in the PTY
// host. With gates off, the capability routing (the harness
// over POST /actions today; a pass field is a later slice)
// types into live sessions and reads their scrollback tail
// back — that read is how the robot stays aware of what the
// terminal is doing. On a hostless install both actions say
// so honestly instead of pretending.

import { defineAction, z, type Ctx } from "../sdk-shim";
import { eq } from "drizzle-orm";
import * as schema from "../schema";
import {
  terminalHost,
  type TerminalSessionMeta,
} from "./terminal-host";
import { ptyHooks } from "../adapters/terminal-pty";
import { loadApprovalGates } from "./settings";
import type { GuideSet } from "./map";
import { createCtx } from "../ctx";

export const terminalSessionSchema = z.object({
  id: z.string(),
  title: z.string(),
  command: z.string(),
  cwd: z.string(),
  owner: z.enum(["user", "agent"]),
  state: z.enum(["starting", "running", "idle", "exited"]),
  cols: z.number(),
  rows: z.number(),
});

export const terminalHostSchema = z.object({
  available: z.boolean(),
  reason: z.string().nullable(),
  shell: z.string().nullable(),
});

const registryDocSchema = z.object({
  version: z.literal(1),
  sessions: z.array(terminalSessionSchema),
});

type RegistryDoc = z.infer<typeof registryDocSchema>;

const listResponse = z.object({
  host: terminalHostSchema,
  sessions: z.array(terminalSessionSchema),
});

const MAX_SESSIONS = 8;

/** The stored registry, or an empty one. A corrupt document
 *  reads as empty rather than breaking the window — the tabs
 *  are remembered metadata, never the only copy of anything
 *  that matters (scrollback is never stored at all). */
export async function loadTerminalRegistry(
  ctx: Ctx,
): Promise<RegistryDoc> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.terminalRegistry)
    .where(eq(schema.terminalRegistry.id, 1))
    .limit(1);
  const raw = rows[0]?.json;
  if (!raw) return { version: 1, sessions: [] };
  try {
    const parsed = registryDocSchema.safeParse(JSON.parse(raw));
    if (parsed.success) return parsed.data;
  } catch {
    // fall through to empty
  }
  return { version: 1, sessions: [] };
}

async function saveTerminalRegistry(
  ctx: Ctx,
  doc: RegistryDoc,
): Promise<void> {
  const db = ctx.db<typeof schema>();
  const now = new Date();
  await db
    .insert(schema.terminalRegistry)
    .values({
      id: 1,
      json: JSON.stringify(doc),
      version: doc.version,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: schema.terminalRegistry.id,
      set: {
        json: JSON.stringify(doc),
        version: doc.version,
        updatedAt: now,
      },
    });
  ctx.invalidateQueries();
}

/** The branch host's state write-back: when a PTY starts,
 *  idles, or exits, the registry's copy of its state follows,
 *  so listTerminalSessions always tells the truth. */
export async function setTerminalSessionState(
  ctx: Ctx,
  id: string,
  state: TerminalSessionMeta["state"],
): Promise<void> {
  const doc = await loadTerminalRegistry(ctx);
  const session = doc.sessions.find((s) => s.id === id);
  if (!session || session.state === state) return;
  session.state = state;
  await saveTerminalRegistry(ctx, doc);
}

// The PTY host reports lifecycle transitions (running/exited)
// through this hook so the registry copy above stays truthful;
// the stub host never fires it.
ptyHooks.onState = (id, state) => {
  void setTerminalSessionState(createCtx(), id, state).catch(() => {});
};

// Relaunch-after-restart lookup: a remembered tab whose process
// died with the old server (state starting/running/idle) spawns
// again on its next socket connect; an exited tab stays exited.
ptyHooks.loadSession = async (id) => {
  const doc = await loadTerminalRegistry(createCtx());
  const session = doc.sessions.find((s) => s.id === id);
  if (!session || session.state === "exited") return null;
  return session;
};

function defaultTitle(
  command: string,
  owner: "user" | "agent",
  existing: TerminalSessionMeta[],
): string {
  const base =
    owner === "agent"
      ? "Agent"
      : command.trim().toLowerCase() === "opencode"
        ? "OpenCode"
        : command.trim().toLowerCase().startsWith("powershell") ||
            command.trim().toLowerCase() === "pwsh"
          ? "PowerShell"
          : (command.trim().split(/\s+/)[0] ?? "Terminal");
  if (!existing.some((s) => s.title === base)) return base;
  for (let n = 2; ; n += 1) {
    const candidate = `${base} ${n}`;
    if (!existing.some((s) => s.title === candidate)) return candidate;
  }
}

/** The agent capability channel's gate (see header): while
 *  approval gates are on, the robot neither types into nor
 *  reads terminal sessions — the refusal says where the
 *  toggle is, in words anyone can act on. */
async function assertTerminalCapability(ctx: Ctx): Promise<void> {
  const gates = await loadApprovalGates(ctx);
  if (gates.enabled) {
    throw new Error(
      "Approval gates are ON, so the agent may not use the terminal yet. " +
        "Turn them off (Menu → Settings → Approval gates, or say “approval gates off”) " +
        "to let the robot type into and read terminal sessions.",
    );
  }
}

async function requireTerminalSession(
  ctx: Ctx,
  id: string,
): Promise<TerminalSessionMeta> {
  const doc = await loadTerminalRegistry(ctx);
  const session = doc.sessions.find((s) => s.id === id);
  if (!session) {
    throw new Error(
      `Unknown terminal session "${id}". List sessions with listTerminalSessions first.`,
    );
  }
  return session;
}

async function freshTerminalState(
  ctx: Ctx,
  id: string,
  fallback: TerminalSessionMeta["state"],
): Promise<TerminalSessionMeta["state"]> {
  const doc = await loadTerminalRegistry(ctx);
  return doc.sessions.find((s) => s.id === id)?.state ?? fallback;
}

// ---- The brain-pass capability channel (terminalAction) ----
// Discoverable by design, mirroring the library: the full
// terminal instructions and the live session list enter a
// pass ONLY when the terminal is in play this pass (the
// instruction names it); ordinary passes carry nothing. The
// handler executes the action server-side (approval gates
// checked here, never by the model), then re-runs the pass
// once with the outcome — readback included — so the robot's
// narration rests on what actually happened on screen.
export const terminalAction = z.object({
  op: z.enum(["write", "read", "open"]),
  id: z.string().trim().min(1).max(80).optional(),
  text: z.string().max(4000).optional(),
  submit: z.boolean().optional(),
  command: z.string().trim().max(200).optional(),
  title: z.string().trim().max(60).optional(),
});

export type TerminalAction = z.infer<typeof terminalAction>;

/** Validate and normalize a model-returned terminalAction
 *  before anything runs (the cleanLibraryResult pattern):
 *  write needs a live target id and non-empty text, read
 *  needs an id, open defaults to the host shell tab. Anything
 *  malformed comes back null and nothing executes. */
export function cleanTerminalAction(
  raw: TerminalAction | null | undefined,
): TerminalAction | null {
  if (!raw || typeof raw !== "object") return null;
  if (raw.op === "write") {
    const id = raw.id?.trim();
    const text = typeof raw.text === "string" ? raw.text.slice(0, 4000) : "";
    if (!id || !text) return null;
    return { op: "write", id, text, submit: raw.submit !== false };
  }
  if (raw.op === "read") {
    const id = raw.id?.trim();
    if (!id) return null;
    return { op: "read", id };
  }
  if (raw.op === "open") {
    return {
      op: "open",
      ...(raw.command?.trim() ? { command: raw.command.trim() } : {}),
      ...(raw.title?.trim() ? { title: raw.title.trim() } : {}),
    };
  }
  return null;
}

const TERMINAL_IN_PLAY =
  /\b(terminal|opencode|shell|bash|powershell|pwsh)\b|command prompt|type (?:into|in|something)\b|type (?:echo|ls|pwd|cd|cat|git|bun|node|python3?)\b|run (?:a |the )?(?:command|shell)\b|run (?:ls|pwd|echo|cd|cat|git|bun|node|python3?|opencode)\b|at the prompt|\bprompt\b/i;

/** Is the terminal in play for this ask? The discoverability
 *  trigger: ordinary instructions never load the terminal
 *  instructions; an ask that names the terminal (or shells /
 *  OpenCode / typing into a tab) loads them for this pass. */
export function terminalInPlay(instruction?: string | null): boolean {
  return !!instruction && TERMINAL_IN_PLAY.test(instruction);
}

/** Prompt lines for the terminal channel: nothing at all when
 *  the terminal is not in play (zero standing clutter), else
 *  the ins-terminal framing + the full tool-terminal
 *  instructions + the live facts the brain needs to act
 *  without guessing — host, gates, and every session's exact
 *  id/title/command/owner/state. Cutting ins-terminal's wire
 *  in the map removes the channel from the pass entirely. */
export async function terminalLines(
  ctx: Ctx,
  guides: GuideSet,
  passId: string,
  instruction?: string | null,
): Promise<string[]> {
  if (!terminalInPlay(instruction)) return [];
  if (!guides.wired(passId, "ins-terminal")) return [];
  const lines: string[] = [];
  const ins = guides.text("ins-terminal");
  if (ins) lines.push(ins);
  const full = guides.text("tool-terminal");
  if (full) lines.push(full);
  const host = terminalHost.status();
  const gates = await loadApprovalGates(ctx).catch(() => ({ enabled: true }));
  const doc = await loadTerminalRegistry(ctx);
  const sessions = doc.sessions
    .map(
      (s) =>
        `id="${s.id}" title="${s.title}" command="${s.command}" owner=${s.owner} state=${s.state}`,
    )
    .join("; ");
  lines.push(
    `TERMINAL RIGHT NOW: host ${
      host.available
        ? `live (${host.shell ?? "shell"})`
        : "UNAVAILABLE here — sessions are remembered tabs only and terminalActions will be refused honestly"
    }; approval gates ${
      gates.enabled
        ? "ON — terminalActions will be refused; your narration must say where the toggle is"
        : "OFF — you may type and read"
    }. Sessions: ${sessions || "none yet — open one with { op: 'open', command: 'opencode' } or { op: 'open' } for a shell tab"}.`,
  );
  return lines;
}

export interface TerminalExecOutcome {
  ok: boolean;
  /** The normalized action that ran (open carries the new id),
   *  or null when nothing executed. */
  action: TerminalAction | null;
  /** Plain words for the follow-up pass: what happened, and
   *  for reads/writes the screen tail that proves it. */
  summary: string;
}

/** Execute one cleaned terminalAction server-side. Every
 *  refusal is a summary, not a throw: the follow-up pass
 *  turns it into an honest narration. Writes settle briefly
 *  and read the screen back, so awareness lands this turn. */
export async function executeTerminalAction(
  ctx: Ctx,
  raw: TerminalAction,
): Promise<TerminalExecOutcome> {
  const action = cleanTerminalAction(raw);
  if (!action) {
    return { ok: false, action: null, summary: "The terminal action was malformed and nothing ran." };
  }
  const host = terminalHost.status();
  if (!host.available || !terminalHost.write || !terminalHost.snapshot) {
    return {
      ok: false,
      action: null,
      summary:
        "No terminal host runs here, so nothing could be typed or read — terminals live on the computer version.",
    };
  }
  try {
    await assertTerminalCapability(ctx);
  } catch (e) {
    return {
      ok: false,
      action: null,
      summary: e instanceof Error ? e.message : "Approval gates refused the terminal action.",
    };
  }
  try {
    if (action.op === "open") {
      const doc = await loadTerminalRegistry(ctx);
      if (doc.sessions.length >= MAX_SESSIONS) {
        return {
          ok: false,
          action: null,
          summary: `The terminal window already holds ${MAX_SESSIONS} sessions — close one before opening another.`,
        };
      }
      const command = action.command?.trim() || "powershell";
      let id = `term-${Date.now().toString(36)}`;
      for (let n = 2; doc.sessions.some((s) => s.id === id); n += 1) {
        id = `term-${Date.now().toString(36)}-${n}`;
      }
      const session: TerminalSessionMeta = {
        id,
        title: action.title ?? defaultTitle(command, "user", doc.sessions),
        command,
        cwd: "",
        owner: "user",
        state: "starting",
        cols: 80,
        rows: 24,
      };
      try {
        session.state = await terminalHost.onOpen(session);
      } catch {
        session.state = "exited";
      }
      doc.sessions.push(session);
      await saveTerminalRegistry(ctx, doc);
      return {
        ok: true,
        action: { ...action, id },
        summary: `Opened terminal tab "${session.title}" (id ${id}, command "${command}") — state ${session.state}. The user can see it in the terminal window.`,
      };
    }
    const session = await requireTerminalSession(ctx, action.id!);
    if (terminalHost.relaunch) {
      await terminalHost.relaunch(action.id!).catch(() => false);
    }
    if (action.op === "read") {
      const text = terminalHost.snapshot(action.id!, 3000) ?? "";
      const state = await freshTerminalState(ctx, action.id!, session.state);
      return {
        ok: true,
        action,
        summary: `Read tab "${session.title}" (state ${state}). Its recent screen output:\n---\n${text || "(nothing on screen yet)"}\n---`,
      };
    }
    // op === "write"
    const data = action.submit === false ? action.text! : action.text! + "\r";
    const written = terminalHost.write(action.id!, data);
    if (!written) {
      return {
        ok: false,
        action: null,
        summary: `Tab "${session.title}" is not live on the host (state ${session.state}), so nothing was typed.`,
      };
    }
    await new Promise((r) => setTimeout(r, 600));
    const tail = terminalHost.snapshot(action.id!, 1500) ?? "";
    const state = await freshTerminalState(ctx, action.id!, session.state);
    return {
      ok: true,
      action,
      summary:
        `Typed ${JSON.stringify(action.text)} into tab "${session.title}" (${action.id}), state ${state}. ` +
        `The screen now shows (tail):\n---\n${tail || "(nothing yet)"}\n---`,
    };
  } catch (e) {
    return {
      ok: false,
      action: null,
      summary: e instanceof Error ? e.message : "The terminal action failed.",
    };
  }
}

export const terminalActions = {
  listTerminalSessions: defineAction({
    description:
      "Returns the terminal window's session registry — every remembered terminal tab (id, title, command, cwd, owner user/agent, state, cols/rows) — plus whether a real terminal host is available here. In the Space the host is unavailable (terminals run on the computer version) and the sessions are remembered tabs ready to relaunch there; on the laptop the same list names the live PTY sessions.",
    request: z.object({}),
    response: listResponse,
    async handler(ctx): Promise<z.infer<typeof listResponse>> {
      const doc = await loadTerminalRegistry(ctx);
      return { host: terminalHost.status(), sessions: doc.sessions };
    },
  }),

  openTerminalSession: defineAction({
    description:
      "Registers a new terminal session tab (command defaults to PowerShell, owner defaults to user; owner agent is the agent's own tab) and, where a terminal host exists, spawns it. Returns the new session and the full registry. In the Space no process spawns — the tab is remembered for relaunch on the computer version. Agent-owned sessions are governed by the approval gates on the laptop host.",
    request: z.object({
      title: z.string().trim().min(1).max(60).optional(),
      command: z.string().trim().min(1).max(200).optional(),
      cwd: z.string().trim().max(500).optional(),
      owner: z.enum(["user", "agent"]).optional(),
      cols: z.number().int().min(20).max(300).optional(),
      rows: z.number().int().min(5).max(100).optional(),
    }),
    response: z.object({
      host: terminalHostSchema,
      session: terminalSessionSchema,
      sessions: z.array(terminalSessionSchema),
    }),
    async handler(ctx, args) {
      const doc = await loadTerminalRegistry(ctx);
      if (doc.sessions.length >= MAX_SESSIONS) {
        throw new Error(
          `The terminal window holds ${MAX_SESSIONS} sessions — close one before opening another.`,
        );
      }
      const owner = args.owner ?? "user";
      const command = args.command ?? "powershell";
      let id = `term-${Date.now().toString(36)}`;
      for (let n = 2; doc.sessions.some((s) => s.id === id); n += 1) {
        id = `term-${Date.now().toString(36)}-${n}`;
      }
      const session: TerminalSessionMeta = {
        id,
        title:
          args.title ?? defaultTitle(command, owner, doc.sessions),
        command,
        cwd: args.cwd ?? "",
        owner,
        state: "starting",
        cols: args.cols ?? 80,
        rows: args.rows ?? 24,
      };
      try {
        session.state = await terminalHost.onOpen(session);
      } catch {
        // The host couldn't spawn it; the tab stays, marked
        // exited, instead of the open vanishing silently.
        session.state = "exited";
      }
      doc.sessions.push(session);
      await saveTerminalRegistry(ctx, doc);
      return {
        host: terminalHost.status(),
        session,
        sessions: doc.sessions,
      };
    },
  }),

  closeTerminalSession: defineAction({
    description:
      "Closes a terminal session tab by id and, where a terminal host exists, kills its process tree. Returns the remaining registry; closing an id that is already gone is a no-op.",
    request: z.object({ id: z.string().trim().min(1).max(80) }),
    response: z.object({
      host: terminalHostSchema,
      sessions: z.array(terminalSessionSchema),
      closedId: z.string().nullable(),
    }),
    async handler(ctx, args) {
      const doc = await loadTerminalRegistry(ctx);
      const exists = doc.sessions.some((s) => s.id === args.id);
      if (!exists) {
        return {
          host: terminalHost.status(),
          sessions: doc.sessions,
          closedId: null,
        };
      }
      await terminalHost.onClose(args.id);
      doc.sessions = doc.sessions.filter((s) => s.id !== args.id);
      await saveTerminalRegistry(ctx, doc);
      return {
        host: terminalHost.status(),
        sessions: doc.sessions,
        closedId: args.id,
      };
    },
  }),

  terminalWrite: defineAction({
    description:
      "Capability channel: type text into a live terminal session (the agent typing, e.g. a command for its shell tab or keystrokes for the OpenCode tab). Appends Enter unless submit is false. A remembered session whose process is not live is relaunched first. Refuses while approval gates are on (turn them off in Settings to enable), refuses when no terminal host runs here, and refuses for unknown or exited sessions. Returns what was written and the session's fresh state. Read back what happened with terminalRead.",
    request: z.object({
      id: z.string().trim().min(1).max(80),
      text: z.string().min(1).max(4000),
      submit: z.boolean().optional(),
    }),
    response: z.object({
      id: z.string(),
      title: z.string(),
      owner: z.enum(["user", "agent"]),
      state: z.enum(["starting", "running", "idle", "exited"]),
      writtenChars: z.number(),
    }),
    async handler(ctx, args) {
      if (!terminalHost.status().available || !terminalHost.write) {
        throw new Error(
          "No terminal host here — terminals run on the computer version, so there is nothing to type into.",
        );
      }
      await assertTerminalCapability(ctx);
      const session = await requireTerminalSession(ctx, args.id);
      if (terminalHost.relaunch) {
        await terminalHost.relaunch(args.id).catch(() => false);
      }
      const data = args.submit === false ? args.text : args.text + "\r";
      const written = terminalHost.write(args.id, data);
      if (!written) {
        throw new Error(
          `Session "${session.title}" is not live on the host (state ${session.state}) — open it in the terminal window first.`,
        );
      }
      return {
        id: session.id,
        title: session.title,
        owner: session.owner,
        state: await freshTerminalState(ctx, args.id, session.state),
        writtenChars: data.length,
      };
    },
  }),

  terminalRead: defineAction({
    description:
      "Capability channel: read a terminal session's recent output (scrollback tail as plain text, ANSI stripped) plus its title/owner/command/state — how the robot stays aware of what a session is doing and whether typed input worked. A remembered session is relaunched first so its current prompt is readable. Refuses while approval gates are on, refuses when no terminal host runs here, and refuses for unknown ids; an exited session reads back whatever scrollback remains on the host (empty after a restart). Pair with terminalWrite: type, wait a moment, read.",
    request: z.object({
      id: z.string().trim().min(1).max(80),
      maxChars: z.number().int().min(200).max(20_000).optional(),
    }),
    response: z.object({
      id: z.string(),
      title: z.string(),
      owner: z.enum(["user", "agent"]),
      command: z.string(),
      state: z.enum(["starting", "running", "idle", "exited"]),
      text: z.string(),
    }),
    async handler(ctx, args) {
      if (!terminalHost.status().available || !terminalHost.snapshot) {
        throw new Error(
          "No terminal host here — terminals run on the computer version, so there is no session output to read.",
        );
      }
      await assertTerminalCapability(ctx);
      const session = await requireTerminalSession(ctx, args.id);
      if (terminalHost.relaunch) {
        await terminalHost.relaunch(args.id).catch(() => false);
      }
      const text =
        terminalHost.snapshot(args.id, args.maxChars ?? 6000) ?? "";
      return {
        id: session.id,
        title: session.title,
        owner: session.owner,
        command: session.command,
        state: await freshTerminalState(ctx, args.id, session.state),
        text,
      };
    },
  }),
};
