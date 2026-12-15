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
// Approval gates: the owner's own typing is never gated. The
// agent channel is — the branch host checks loadApprovalGates
// (actions/settings.ts) before spawning or writing an
// owner:"agent" session and asks first while gates are on.
// There is deliberately no terminalWrite action in main: the
// agent writes through the branch capability layer, where the
// gates live, not through an ungated action here.

import { defineAction, z, type Ctx } from "../sdk-shim";
import { eq } from "drizzle-orm";
import * as schema from "../schema";
import {
  terminalHost,
  type TerminalSessionMeta,
} from "./terminal-host";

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
        session.state = await terminalHost.onOpen(session, ctx);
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
};
