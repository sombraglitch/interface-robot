// The terminal window's control plane (2026-12-15, first
// terminal slice): the session registry and the three actions
// that manage it — list / open / close session METADATA.
//
// The shape (the user's direction): not a transcript toggle. The
// terminal is its own dockable window, popped up from a chip,
// and its tabs are sessions — one tab can hold the real
// OpenCode harness live, another is the agent's own tab it
// writes in while his stays live beside it. Nothing is locked
// to OpenCode: a session is just a command + cwd.
//
// Where sessions actually run: a PTY host on the standalone
// server (the user's laptop), behind the seam in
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
//              standalone server; loopback and this device's
//              own LAN addresses only — other peers close 4403)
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
//   as the process wrote them (ANSI and all — xterm.js renders).
//   After scrollback replay, one final binary frame restores input
//   modes tracked across the full output stream, since the bounded
//   ring may have trimmed the TUI's original mouse-enable escapes.
//   Scrollback replay and live output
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
// Approval gates: the user's own typing (the WS data plane) is
// never gated. The agent channel has two doors: the direct
// terminalWrite / terminalRead actions (the harness over
// POST /actions) check loadApprovalGates (actions/settings.ts)
// and refuse while gates are on; the brain-pass channel
// (terminalAction) treats the user's own explicit terminal
// ask as the approval for that one job — asking = approval
// (the user's call) — so an instructed pass runs gates or no
// gates, while an unasked terminalAction is refused. That
// readback is how the robot stays aware of what the terminal
// is doing. On a hostless install both doors say so honestly
// instead of pretending.

import { defineAction, z, type Ctx } from "../sdk-shim";
import { eq } from "drizzle-orm";
import * as schema from "../schema";
import {
  terminalHost,
  type TerminalHostStatus,
  type TerminalSessionMeta,
} from "./terminal-host";
import { ptyHooks } from "../adapters/terminal-pty";
import { withRegistryLock } from "../registry-lock";
import { loadApprovalGates } from "./settings";
import type { GuideSet } from "./map";
import { createCtx } from "../ctx";
import { importDelegationSlots, isDelegationTaskDir } from "./canvas-state";
import { readdir, stat } from "node:fs/promises";
import { join, resolve } from "node:path";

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

/** Detached terminal service delegation proxy. Unset (default): the robot
 *  server's own PTY host owns sessions exactly as before, and the detached
 *  frontend can be served by this server at /terminal.html. Set to the
 *  detached service origin (e.g. http://127.0.0.1:3001, started with
 *  `bun run terminal`): open/close/write/read/status for robot delegation
 *  are forwarded to that service's internal loopback endpoints, so the
 *  robot and the detached terminal app share one PTY owner instead of
 *  splitting sessions between two processes. Approval gates are still
 *  enforced here, before any proxy write/read. */
const TERMINAL_SERVICE_URL = (process.env.TERMINAL_SERVICE_URL ?? "")
  .trim()
  .replace(/\/+$/, "");

async function callTerminalInternal<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${TERMINAL_SERVICE_URL}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(`Detached terminal service ${path} failed (${res.status}).`);
  }
  return (await res.json()) as T;
}

async function hostStatus(): Promise<TerminalHostStatus> {
  if (!TERMINAL_SERVICE_URL) return terminalHost.status();
  try {
    const r = await callTerminalInternal<{ host: TerminalHostStatus }>(
      "/internal/terminal/status",
      {},
    );
    return r.host;
  } catch {
    return {
      available: false,
      reason:
        `Detached terminal service unreachable at ${TERMINAL_SERVICE_URL} — ` +
        "start it with `bun run terminal` (or unset TERMINAL_SERVICE_URL to use this server's host).",
      shell: null,
    };
  }
}

async function hostOnOpen(
  session: TerminalSessionMeta,
): Promise<TerminalSessionMeta["state"]> {
  if (!TERMINAL_SERVICE_URL) return terminalHost.onOpen(session);
  const r = await callTerminalInternal<{ state: TerminalSessionMeta["state"] }>(
    "/internal/terminal/open",
    { session },
  );
  return r.state;
}

async function hostOnClose(id: string): Promise<void> {
  if (!TERMINAL_SERVICE_URL) return terminalHost.onClose(id);
  await callTerminalInternal("/internal/terminal/close", { id });
}

async function hostRelaunch(id: string): Promise<boolean> {
  if (!TERMINAL_SERVICE_URL) {
    return terminalHost.relaunch
      ? terminalHost.relaunch(id).catch(() => false)
      : false;
  }
  try {
    const r = await callTerminalInternal<{ relaunched: boolean }>(
      "/internal/terminal/relaunch",
      { id },
    );
    return !!r.relaunched;
  } catch {
    return false;
  }
}

async function hostWrite(id: string, data: string): Promise<boolean> {
  if (!TERMINAL_SERVICE_URL) return !!terminalHost.write?.(id, data);
  try {
    const r = await callTerminalInternal<{ written: boolean }>(
      "/internal/terminal/write",
      { id, data },
    );
    return !!r.written;
  } catch {
    return false;
  }
}

async function hostSnapshot(
  id: string,
  maxChars: number,
): Promise<string | null> {
  if (!TERMINAL_SERVICE_URL) return terminalHost.snapshot?.(id, maxChars) ?? null;
  try {
    const r = await callTerminalInternal<{ text: string | null }>(
      "/internal/terminal/read",
      { id, maxChars },
    );
    return r.text;
  } catch {
    return null;
  }
}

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

/** Registry mutations are whole-doc load→save, written by this process
 *  AND by the terminal service's lifecycle write-backs: serialize them
 *  across processes (SQLite write lock) so a concurrent save can never
 *  overwrite a newer snapshot — that race silently dropped whole tabs. */
const withRegistry = withRegistryLock;

/** The branch host's state write-back: when a PTY starts,
 *  idles, or exits, the registry's copy of its state follows,
 *  so listTerminalSessions always tells the truth. */
export async function setTerminalSessionState(
  ctx: Ctx,
  id: string,
  state: TerminalSessionMeta["state"],
): Promise<void> {
  await withRegistry(async () => {
    const doc = await loadTerminalRegistry(ctx);
    const session = doc.sessions.find((s) => s.id === id);
    if (!session || session.state === state) return;
    session.state = state;
    await saveTerminalRegistry(ctx, doc);
  });
}

/** The branch host's size write-back: a resize updates the
 *  remembered tab's cols/rows, so a relaunch after a restart spawns
 *  at the size the user last saw instead of a stale one. */
export async function setTerminalSessionSize(
  ctx: Ctx,
  id: string,
  cols: number,
  rows: number,
): Promise<void> {
  await withRegistry(async () => {
    const doc = await loadTerminalRegistry(ctx);
    const session = doc.sessions.find((s) => s.id === id);
    if (!session || (session.cols === cols && session.rows === rows)) return;
    session.cols = cols;
    session.rows = rows;
    await saveTerminalRegistry(ctx, doc);
  });
}

// The PTY host reports lifecycle transitions (running/exited)
// through this hook so the registry copy above stays truthful;
// the stub host never fires it.
ptyHooks.onState = (id, state) => {
  void setTerminalSessionState(createCtx(), id, state).catch(() => {});
};
ptyHooks.onResize = (id, cols, rows) => {
  void setTerminalSessionSize(createCtx(), id, cols, rows).catch(() => {});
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
  const firstWord = command.trim().toLowerCase().split(/\s+/)[0] ?? "";
  const base =
    owner === "agent"
      ? "Agent"
      : firstWord === "opencode"
        ? "OpenCode"
        : ["", "shell", "bash", "sh", "zsh", "fish", "powershell", "pwsh"].includes(
              firstWord,
            )
          ? "Shell"
          : (command.trim().split(/\s+/)[0] || "Shell");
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
  cwd: z.string().trim().max(500).optional(),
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
      ...(raw.cwd?.trim() ? { cwd: raw.cwd.trim() } : {}),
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
  opts?: { windowOpen?: boolean },
): Promise<string[]> {
  // In play when the ask names terminal work OR the terminal
  // window is open in front of the user: an open window is
  // standing context, so the user need not say "terminal"
  // on every ask. Ordinary passes with the window put away
  // still pay nothing.
  if (!terminalInPlay(instruction) && !opts?.windowOpen) return [];
  if (!guides.wired(passId, "ins-terminal")) return [];
  const lines: string[] = [];
  const ins = guides.text("ins-terminal");
  if (ins) lines.push(ins);
  const full = guides.text("tool-terminal");
  if (full) lines.push(full);
  if (opts?.windowOpen) {
    lines.push(
      "TERMINAL IN PLAY: terminal work is standing context for this pass. Work-shaped asks (run, type, check, read, open, code, shell tasks) belong to the terminal channel by default, without the user naming it. Simple conversational replies still go through narration/voice (the avatar) with terminalAction null — do not force terminal work onto plain chat, and canvas builds that belong on the canvas (games, cards, windows) stay canvas work.",
    );
  }
  const host = await hostStatus();
  const gates = await loadApprovalGates(ctx).catch(() => ({ enabled: false }));
  const doc = await loadTerminalRegistry(ctx);
  const liveCount = doc.sessions.filter((s) => s.state !== "exited").length;
  const exitedCount = doc.sessions.length - liveCount;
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
        ? "ON — a terminalAction on a pass where the terminal is in play (the ask named terminal work, or the window is open as standing context) runs as user-directed; on ordinary passes with neither, terminalActions are refused (if an outcome says refused, narrate the refusal honestly)"
        : "OFF — you may type and read"
    }. Sessions: ${doc.sessions.length} tab${
      doc.sessions.length === 1 ? "" : "s"
    } (${liveCount} live${
      exitedCount > 0 ? `, ${exitedCount} exited/remembered` : ""
    })${sessions ? `: ${sessions}` : " — none yet, open one with { op: 'open', command: 'opencode' } or { op: 'open' } for a shell tab"}. An exited tab is remembered for relaunch, not a running terminal: never call it live.`,
  );
  return lines;
}

export interface TerminalExecOutcome {
  ok: boolean;
  /** Delegated slots imported during this execution (the coding
   *  agent finished its delegations/<taskId> build): the pass
   *  handlers land these as replace edits instead of keep. */
  importedSlots?: {
    taskId: string;
    slots: { html: string; css: string; js: string };
    backupTaskId?: string | null;
  };
  /** The normalized action that ran (open carries the new id),
   *  or null when nothing executed. */
  action: TerminalAction | null;
  /** Plain words for the follow-up pass: what happened, and
   *  for reads/writes the screen tail that proves it. */
  summary: string;
}

/**
 * Wait until a session's screen stops changing (the coding
 * agent answered / the command finished), then snapshot it.
 * This is the delegation readback: Interface Robot stays the
 * harness — it types into the external agent's tab, waits for
 * that agent to go quiet, and only then reports. Polls the
 * host snapshot (any host implementing snapshot() works, so
 * other agents can plug in behind the same seam). A screen
 * still changing at the cap comes back flagged not-quiet
 * instead of spinning forever.
 */
async function waitForTerminalQuiet(
  id: string,
  opts: { minWaitMs: number; quietMs: number; maxWaitMs: number },
): Promise<{ text: string; quiet: boolean; waitedMs: number }> {
  const start = Date.now();
  let last = (await hostSnapshot(id, 6000)) ?? "";
  let lastChange = start;
  while (Date.now() - start < opts.maxWaitMs) {
    await new Promise((r) => setTimeout(r, 600));
    const cur = (await hostSnapshot(id, 6000)) ?? "";
    if (cur !== last) {
      last = cur;
      lastChange = Date.now();
    }
    const waited = Date.now() - start;
    if (
      waited >= opts.minWaitMs &&
      Date.now() - lastChange >= opts.quietMs
    ) {
      return { text: last, quiet: true, waitedMs: waited };
    }
  }
  return { text: last, quiet: false, waitedMs: Date.now() - start };
}

/**
 * After a write/read round, check whether the coding agent
 * finished a delegated slot build during this execution
 * (delegations/<taskId>/DONE touched since the exec started)
 * and import it. Failure is a note, never a throw — the round
 * still reports what the screen showed.
 */
async function tryImportDelegation(
  ctx: Ctx,
  sinceMs: number,
): Promise<{
  imported?: {
    taskId: string;
    slots: { html: string; css: string; js: string };
    backupTaskId?: string | null;
    cartridgeId?: string | null;
  };
  note?: string;
}> {
  try {
    const root = resolve(process.cwd(), "delegations");
    let entries;
    try {
      entries = await readdir(root, { withFileTypes: true });
    } catch {
      return {};
    }
    let newest: { taskId: string; mtime: number } | null = null;
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      // Backup snapshots are never delegations (see
      // isDelegationTaskDir) — never pick one as the newest build.
      if (!isDelegationTaskDir(entry.name)) continue;
      try {
        const st = await stat(join(root, entry.name, "DONE"));
        if (
          st.mtimeMs >= sinceMs - 2000 &&
          (!newest || st.mtimeMs > newest.mtime)
        ) {
          newest = { taskId: entry.name, mtime: st.mtimeMs };
        }
      } catch {}
    }
    if (!newest) return {};
    const imported = await importDelegationSlots(ctx, newest.taskId);
    return {
      imported,
      note:
        `Delegated slots imported from delegations/${newest.taskId} ` +
        `(html ${imported.slots.html.length}, css ${imported.slots.css.length}, js ${imported.slots.js.length} chars) — the canvas now shows the coding agent's build.` +
        (imported.backupTaskId
          ? ` The previous canvas was snapshot at delegations/${imported.backupTaskId}/ (backups are inspection snapshots, never imported as delegations).`
          : "") +
        (imported.cartridgeId
          ? ` It is also a cartridge now (“${imported.cartridgeId}”) pinned in the dock — tap its card there to mount it again any time.`
          : ""),
    };
  } catch (e) {
    return {
      note: `A delegation finished but its import failed: ${e instanceof Error ? e.message : "unknown error"} Nothing was applied.`,
    };
  }
}

/** A write that hands work to the coding agent for a slot layer
 *  (it references delegations/<task-id>/): slot authoring is the
 *  robot's own output channel, so it is never approval-gated —
 *  the gates govern interactive terminal use, not delegation. */
const DELEGATION_REF_RE = /delegations\/[A-Za-z0-9_-]+/;

/** Execute one cleaned terminalAction server-side. Every
 *  refusal is a summary, not a throw: the follow-up pass
 *  turns it into an honest narration. Writes wait for the
 *  screen to go quiet and read the result back, so awareness
 *  lands this turn — delegated work reports finished, not
 *  merely started. */
export async function executeTerminalAction(
  ctx: Ctx,
  raw: TerminalAction,
  opts?: { userDirected?: boolean },
): Promise<TerminalExecOutcome> {
  const action = cleanTerminalAction(raw);
  if (!action) {
    return { ok: false, action: null, summary: "The terminal action was malformed and nothing ran." };
  }
  const host = await hostStatus();
  if (!host.available) {
    return {
      ok: false,
      action: null,
      summary:
        host.reason ??
        "No terminal host runs here, so nothing could be typed or read — enable it with TERMINAL_HOST=pty on the standalone server.",
    };
  }
  // Asking = approval (the user's call): a terminalAction returned
  // on a pass whose user's own ask named terminal work is
  // authorized by that ask, gates or no gates. Unasked actions
  // (and the direct terminalWrite/Read actions below) still go
  // through the gates.
  const delegationWrite =
    action.op === "write" &&
    !!action.text &&
    DELEGATION_REF_RE.test(action.text);
  if (!opts?.userDirected && !delegationWrite) {
    try {
      await assertTerminalCapability(ctx);
    } catch (e) {
      return {
        ok: false,
        action: null,
        summary: e instanceof Error ? e.message : "Approval gates refused the terminal action.",
      };
    }
  }
  const execStartedAt = Date.now();
  try {
    if (action.op === "open") {
      return withRegistry(async () => {
      const doc = await loadTerminalRegistry(ctx);
      if (doc.sessions.length >= MAX_SESSIONS) {
        return {
          ok: false,
          action: null,
          summary: `The terminal window already holds ${MAX_SESSIONS} sessions — close one before opening another.`,
        };
      }
      const command = action.command?.trim() || "shell";
      // Reuse, don't duplicate (the user, on-device): an `open` for a
      // command that already has a live tab — the running
      // OpenCode tab for OpenCode asks, the shell tab for shell
      // commands — lands on that tab instead of spawning a fresh
      // copy every ask. An explicit different title still opens
      // a new tab, as does a match whose process exited.
      const commandKey = (c: string) => {
        const n = c.trim().toLowerCase().replace(/\s+/g, " ");
        return !n ||
          ["powershell", "powershell.exe", "pwsh", "pwsh.exe", "bash", "sh", "zsh", "fish"].includes(n)
          ? "shell"
          : n;
      };
      const wantTitle = action.title?.trim().toLowerCase();
      const existing = doc.sessions.find(
        (s) =>
          s.state !== "exited" &&
          commandKey(s.command) === commandKey(command) &&
          (s.cwd || "") === (action.cwd?.trim() || "") &&
          (!wantTitle ||
            s.title.toLowerCase() === wantTitle ||
            defaultTitle(command, s.owner, []).toLowerCase() ===
              s.title.toLowerCase()),
      );
      if (existing) {
        await hostRelaunch(existing.id);
        const state = await freshTerminalState(ctx, existing.id, existing.state);
        return {
          ok: true,
          action: { ...action, id: existing.id },
          summary: `Tab "${existing.title}" (id ${existing.id}) already runs "${existing.command}" — reused it instead of opening a duplicate (state ${state}). Use that exact id to type into or read it.`,
        };
      }
      let id = `term-${Date.now().toString(36)}`;
      for (let n = 2; doc.sessions.some((s) => s.id === id); n += 1) {
        id = `term-${Date.now().toString(36)}-${n}`;
      }
      const session: TerminalSessionMeta = {
        id,
        title: action.title ?? defaultTitle(command, "user", doc.sessions),
        command,
        cwd: action.cwd?.trim() || "",
        owner: "user",
        state: "starting",
        cols: 80,
        rows: 24,
      };
      try {
        session.state = await hostOnOpen(session);
      } catch {
        session.state = "exited";
      }
      doc.sessions.push(session);
      await saveTerminalRegistry(ctx, doc);
      return {
        ok: true,
        action: { ...action, id },
        summary: `Opened terminal tab "${session.title}" (id ${id}, command "${command}") — state ${session.state}. It is running in the background with the >_ chip lit; the detached terminal UI opens only when the user taps the chip or asks to open it.`,
      };
      });
    }
    const session = await requireTerminalSession(ctx, action.id!);
    await hostRelaunch(action.id!);
    if (action.op === "read") {
      const settled = await waitForTerminalQuiet(action.id!, {
        minWaitMs: 800,
        quietMs: 1500,
        maxWaitMs: 15_000,
      });
      const text = settled.text.slice(-3000);
      const state = await freshTerminalState(ctx, action.id!, session.state);
      const readImport = await tryImportDelegation(ctx, execStartedAt);
      return {
        ok: true,
        action,
        ...(readImport.imported
          ? { importedSlots: readImport.imported }
          : {}),
        summary:
          `Read tab "${session.title}" (state ${state}). ` +
          (settled.quiet
            ? `The screen had gone quiet (~${Math.round(settled.waitedMs / 1000)}s).`
            : `The screen was still changing after ${Math.round(settled.waitedMs / 1000)}s — the agent in this tab may still be working.`) +
          `\nRecent screen output:\n---\n${text || "(nothing on screen yet)"}\n---` +
          (readImport.note ? `\n${readImport.note}` : ""),
      };
    }
    // op === "write"
    // Pre-write quiet wait: typing into a still-starting agent
    // (an OpenCode tab mid-configure) loses the keystrokes.
    // Give the screen a bounded chance to settle first; a busy
    // tab that never quiets still gets the input after the cap
    // (the tty buffers it), never an indefinite stall.
    await waitForTerminalQuiet(action.id!, {
      minWaitMs: 0,
      quietMs: 1200,
      maxWaitMs: 45_000,
    });
    const data = action.submit === false ? action.text! : action.text! + "\r";
    const written = await hostWrite(action.id!, data);
    if (!written) {
      return {
        ok: false,
        action: null,
        summary: `Tab "${session.title}" is not live on the host (state ${session.state}), so nothing was typed.`,
      };
    }
    // Delegation readback: give the agent in the tab time to
    // actually finish (its spinner keeps the screen changing
    // until it answers), up to a bounded wait — then report
    // from the settled screen, or say plainly it was still
    // working when the wait ran out.
    const settled = await waitForTerminalQuiet(action.id!, {
      minWaitMs: 2000,
      quietMs: 1800,
      maxWaitMs: 30_000,
    });
    const tail = settled.text.slice(-3000);
    const state = await freshTerminalState(ctx, action.id!, session.state);
    const writeImport = await tryImportDelegation(ctx, execStartedAt);
    return {
      ok: true,
      action,
      ...(writeImport.imported
        ? { importedSlots: writeImport.imported }
        : {}),
      summary:
        `Typed ${JSON.stringify(action.text)} into tab "${session.title}" (${action.id}), state ${state}. ` +
        (settled.quiet
          ? `Waited ~${Math.round(settled.waitedMs / 1000)}s for the screen to go quiet. `
          : `Waited ${Math.round(settled.waitedMs / 1000)}s but the screen was still changing — the agent there may still be working; this tail is mid-flight. `) +
        `The screen now shows (tail):\n---\n${tail || "(nothing yet)"}\n---` +
        (writeImport.note ? `\n${writeImport.note}` : ""),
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
      "Returns the terminal window's session registry — every remembered terminal tab (id, title, command, cwd, owner user/agent, state, cols/rows) — plus whether a real terminal host is available here. With the host off (the default; TERMINAL_HOST=pty enables it) the sessions are remembered tabs ready to relaunch; with it on, the same list names the live PTY sessions.",
    request: z.object({}),
    response: listResponse,
    async handler(ctx): Promise<z.infer<typeof listResponse>> {
      const doc = await loadTerminalRegistry(ctx);
      return { host: await hostStatus(), sessions: doc.sessions };
    },
  }),

  openTerminalSession: defineAction({
    description:
      "Registers a new terminal session tab (command defaults to the host shell, owner defaults to user; owner agent is the agent's own tab) and, where a terminal host exists, spawns it. Returns the new session and the full registry. With the host off no process spawns — the tab is remembered for relaunch. Agent-owned sessions are governed by the approval gates in the PTY host.",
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
      return withRegistry(async () => {
      const doc = await loadTerminalRegistry(ctx);
      if (doc.sessions.length >= MAX_SESSIONS) {
        throw new Error(
          `The terminal window holds ${MAX_SESSIONS} sessions — close one before opening another.`,
        );
      }
      const owner = args.owner ?? "user";
      const command = args.command ?? "shell";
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
        session.state = await hostOnOpen(session);
      } catch {
        // The host couldn't spawn it; the tab stays, marked
        // exited, instead of the open vanishing silently.
        session.state = "exited";
      }
      doc.sessions.push(session);
      await saveTerminalRegistry(ctx, doc);
      return {
        host: await hostStatus(),
        session,
        sessions: doc.sessions,
      };
      });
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
      return withRegistry(async () => {
      const doc = await loadTerminalRegistry(ctx);
      const exists = doc.sessions.some((s) => s.id === args.id);
      if (!exists) {
        return {
          host: await hostStatus(),
          sessions: doc.sessions,
          closedId: null,
        };
      }
      await hostOnClose(args.id);
      doc.sessions = doc.sessions.filter((s) => s.id !== args.id);
      await saveTerminalRegistry(ctx, doc);
      return {
        host: await hostStatus(),
        sessions: doc.sessions,
        closedId: args.id,
      };
      });
    },
  }),

  renameTerminalSession: defineAction({
    description:
      "Renames a terminal session tab by id; the new title persists in the registry and is what the tab strip, the session list handed to passes, and terminalRead summaries show from then on. Unknown ids are refused.",
    request: z.object({
      id: z.string().trim().min(1).max(80),
      title: z.string().trim().min(1).max(60),
    }),
    response: z.object({
      host: terminalHostSchema,
      session: terminalSessionSchema,
      sessions: z.array(terminalSessionSchema),
    }),
    async handler(ctx, args) {
      return withRegistry(async () => {
      const doc = await loadTerminalRegistry(ctx);
      const session = doc.sessions.find((s) => s.id === args.id);
      if (!session) {
        throw new Error(
          `Unknown terminal session "${args.id}". List sessions with listTerminalSessions first.`,
        );
      }
      session.title = args.title;
      await saveTerminalRegistry(ctx, doc);
      return {
        host: await hostStatus(),
        session,
        sessions: doc.sessions,
      };
      });
    },
  }),

  terminalWrite: defineAction({
    description:
      "Capability channel: type text into a live terminal session (the agent typing, e.g. a command for its shell tab or keystrokes for the OpenCode tab). Appends Enter unless submit is false. A remembered session whose process is not live is relaunched first. Refuses while approval gates are on (turn them off in Settings to enable) — except writes that hand a delegations/<task-id>/ slot build to the coding agent, which are never gated — and refuses when no terminal host runs here or for unknown or exited sessions. Returns what was written and the session's fresh state. Read back what happened with terminalRead.",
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
      const host = await hostStatus();
      if (!host.available) {
        throw new Error(
          host.reason ??
            "No terminal host here — enable it with TERMINAL_HOST=pty on the standalone server, so there is nothing to type into yet.",
        );
      }
      if (!DELEGATION_REF_RE.test(args.text)) {
        await assertTerminalCapability(ctx);
      }
      const session = await requireTerminalSession(ctx, args.id);
      await hostRelaunch(args.id);
      const data = args.submit === false ? args.text : args.text + "\r";
      const written = await hostWrite(args.id, data);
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
      const host = await hostStatus();
      if (!host.available) {
        throw new Error(
          host.reason ??
            "No terminal host here — enable it with TERMINAL_HOST=pty on the standalone server, so there is no session output to read yet.",
        );
      }
      await assertTerminalCapability(ctx);
      const session = await requireTerminalSession(ctx, args.id);
      await hostRelaunch(args.id);
      const text =
        (await hostSnapshot(args.id, args.maxChars ?? 6000)) ?? "";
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
