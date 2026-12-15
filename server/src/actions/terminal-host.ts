// The terminal host seam — laptop implementation (2026-12-15).
//
// Main ships an unavailable stub behind this interface; this
// branch replaces it with the real PTY host on the owner's laptop.
// Sessions spawn under Bun's built-in PTY (`terminal:` option
// on Bun.spawn — ConPTY on Windows, openpty elsewhere), so
// OpenCode's TUI gets a true TTY. If Bun's PTY is unavailable
// on the running platform, spawn reports exited with an
// honest error instead of pretending.
//
// Protocol: WS /terminal/:sessionId, documented in
// terminal.ts. This module owns the live side: PTY processes,
// the bounded in-memory scrollback ring per session (last
// ~256 KB, never persisted), subscribers, resize, kill.
// The registry (terminal.ts) owns session metadata.
//
// Safety, per blueprint:
//  - Localhost only: server.ts refuses non-loopback WS
//    upgrades (close 4403); unknown ids close 4404.
//  - No secrets echo: sessions spawn with the server env
//    minus key variables, so `env` can't print keys.
//  - Kill switch: onClose kills the process tree; server
//    shutdown kills every session. No orphan shells.
//  - Approval gates govern the AGENT channel: spawning an
//    owner:"agent" session checks loadApprovalGates and
//    refuses while gates are on. the owner's typing never gated.

import type { Ctx } from "../sdk-shim";
import { loadApprovalGates } from "./settings";

export type TerminalSessionMeta = {
  id: string;
  title: string;
  command: string;
  cwd: string;
  owner: "user" | "agent";
  state: "starting" | "running" | "idle" | "exited";
  cols: number;
  rows: number;
};

export type TerminalHostStatus = {
  available: boolean;
  reason: string | null;
  shell: string | null;
};

export interface TerminalHost {
  status(): TerminalHostStatus;
  onOpen(
    session: TerminalSessionMeta,
    ctx?: Ctx,
  ): Promise<TerminalSessionMeta["state"]>;
  onClose(id: string): Promise<void>;
}

export const SCROLLBACK_LIMIT = 256 * 1024;

const SECRET_ENV =
  /(^|_)(API_KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?)($|_)/i;
const NAMED_SECRETS = new Set([
  "LLM_API_KEY",
  "TTS_API_KEY",
  "SEARCH_API_KEY",
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "OPENCODE_API_KEY",
]);

/** Server env minus anything key-shaped, for session spawn. */
export function sessionEnv(
  env: Record<string, string | undefined> = process.env,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) continue;
    if (NAMED_SECRETS.has(k) || SECRET_ENV.test(k)) continue;
    out[k] = v;
  }
  out.TERM = out.TERM ?? "xterm-256color";
  return out;
}

export function defaultShellName(
  platform: string = process.platform,
): string {
  return platform === "win32" ? "PowerShell" : "Shell";
}

/** Resolve a registry command to an argv. Nothing is locked
 *  to OpenCode: a session is just a command + cwd. The
 *  registry default "powershell" maps to pwsh/powershell.exe
 *  on Windows and to the user's shell elsewhere. */
export function resolveCommand(
  command: string,
  platform: string = process.platform,
  env: Record<string, string | undefined> = process.env,
): string[] {
  const cmd = command.trim() || "powershell";
  const lower = cmd.toLowerCase();
  if (platform === "win32") {
    const ps = env.IR_POWERSHELL ?? "powershell.exe";
    if (lower === "powershell" || lower === "pwsh") {
      return [lower === "pwsh" ? "pwsh.exe" : ps, "-NoLogo"];
    }
    return [ps, "-NoLogo", "-Command", cmd];
  }
  const shell = env.SHELL || "/bin/bash";
  if (lower === "powershell" || lower === "pwsh") return [shell, "-i"];
  return [shell, "-i", "-c", cmd];
}

/** Bounded scrollback ring: appends bytes, keeps the last
 *  SCROLLBACK_LIMIT, memory-only. */
export class Scrollback {
  private chunks: Uint8Array[] = [];
  private size = 0;
  constructor(private limit = SCROLLBACK_LIMIT) {}
  append(data: Uint8Array): void {
    this.chunks.push(data);
    this.size += data.length;
    while (this.size > this.limit && this.chunks.length > 1) {
      this.size -= this.chunks[0]!.length;
      this.chunks.shift();
    }
    if (this.size > this.limit && this.chunks.length === 1) {
      this.chunks[0] = this.chunks[0]!.slice(this.size - this.limit);
      this.size = this.limit;
    }
  }
  bytes(): Uint8Array[] {
    return this.chunks;
  }
  get length(): number {
    return this.size;
  }
}

/** Gates decision for the agent channel, pure for tests. */
export function agentSpawnAllowed(
  owner: "user" | "agent",
  gatesEnabled: boolean,
): boolean {
  return owner !== "agent" || !gatesEnabled;
}

type Subscriber = {
  send(data: string | Uint8Array): void;
};

type LiveSession = {
  meta: TerminalSessionMeta;
  proc: ReturnType<typeof Bun.spawn> | null;
  scrollback: Scrollback;
  subscribers: Set<Subscriber>;
  state: TerminalSessionMeta["state"];
  exitCode: number | null;
  error: string | null;
};

const sessions = new Map<string, LiveSession>();

function broadcast(session: LiveSession, data: string | Uint8Array) {
  for (const sub of session.subscribers) {
    try {
      sub.send(data);
    } catch {
      session.subscribers.delete(sub);
    }
  }
}

function sendState(session: LiveSession) {
  broadcast(
    session,
    JSON.stringify({
      type: "state",
      state: session.state,
      ...(session.state === "exited" && session.exitCode !== null
        ? { exitCode: session.exitCode }
        : {}),
    }),
  );
}

function killTree(proc: ReturnType<typeof Bun.spawn>) {
  try {
    if (process.platform === "win32" && proc.pid) {
      Bun.spawn(["taskkill", "/PID", String(proc.pid), "/T", "/F"], {
        stdout: "ignore",
        stderr: "ignore",
      });
    } else {
      proc.kill("SIGTERM");
      setTimeout(() => {
        try {
          proc.kill("SIGKILL");
        } catch {}
      }, 2000).unref?.();
    }
  } catch {}
}

async function spawnSession(
  meta: TerminalSessionMeta,
  ctx?: Ctx,
): Promise<LiveSession> {
  const existing = sessions.get(meta.id);
  if (existing && existing.state === "running") return existing;

  if (meta.owner === "agent" && ctx) {
    const gates = await loadApprovalGates(ctx);
    if (!agentSpawnAllowed(meta.owner, gates.enabled)) {
      const refused: LiveSession = {
        meta,
        proc: null,
        scrollback: existing?.scrollback ?? new Scrollback(),
        subscribers: existing?.subscribers ?? new Set(),
        state: "exited",
        exitCode: null,
        error:
          "Approval gates are on — the agent's terminal needs approval first (or flip the Settings toggle off).",
      };
      sessions.set(meta.id, refused);
      return refused;
    }
  }

  const session: LiveSession = {
    meta,
    proc: null,
    scrollback: existing?.scrollback ?? new Scrollback(),
    subscribers: existing?.subscribers ?? new Set(),
    state: "starting",
    exitCode: null,
    error: null,
  };
  sessions.set(meta.id, session);

  const argv = resolveCommand(meta.command);
  const proc = Bun.spawn(argv, {
    cwd: meta.cwd || process.cwd(),
    env: sessionEnv(),
    terminal: {
      cols: meta.cols || 80,
      rows: meta.rows || 24,
      data(_term: unknown, data: Uint8Array) {
        const bytes = new Uint8Array(data);
        session.scrollback.append(bytes);
        broadcast(session, bytes);
      },
    },
  } as Parameters<typeof Bun.spawn>[1]);
  session.proc = proc;
  if (!(proc as { terminal?: unknown }).terminal) {
    session.state = "exited";
    session.error =
      "Bun's PTY is unavailable on this platform — terminal host cannot spawn sessions here.";
    killTree(proc);
    return session;
  }
  session.state = "running";
  sendState(session);
  void proc.exited.then((code) => {
    session.state = "exited";
    session.exitCode = code;
    sendState(session);
  });
  return session;
}

export const terminalHost: TerminalHost = {
  status(): TerminalHostStatus {
    return {
      available: true,
      reason: null,
      shell: defaultShellName(),
    };
  },
  async onOpen(session, ctx) {
    const live = await spawnSession(session, ctx);
    return live.state;
  },
  async onClose(id) {
    const session = sessions.get(id);
    if (!session) return;
    if (session.proc) killTree(session.proc);
    sessions.delete(id);
  },
};

/** WS attach: replay scrollback, then live. Returns false
 *  when the id is unknown everywhere (caller closes 4404).
 *  A remembered registry session with no live process is
 *  relaunched on connect — tabs survive server restarts. */
export async function attachTerminal(
  id: string,
  sub: Subscriber,
  lookup: () => Promise<TerminalSessionMeta | null>,
  ctx?: Ctx,
): Promise<boolean> {
  let session = sessions.get(id);
  if (!session || session.state === "exited") {
    const meta = session?.meta ?? (await lookup());
    if (!meta) return false;
    session = await spawnSession(meta, ctx);
  }
  session.subscribers.add(sub);
  sub.send(JSON.stringify({ type: "replay-start" }));
  for (const chunk of session.scrollback.bytes()) sub.send(chunk);
  sub.send(JSON.stringify({ type: "replay-end" }));
  if (session.error) {
    sub.send(JSON.stringify({ type: "error", message: session.error }));
  }
  sub.send(
    JSON.stringify({
      type: "state",
      state: session.state,
      ...(session.state === "exited" && session.exitCode !== null
        ? { exitCode: session.exitCode }
        : {}),
    }),
  );
  return true;
}

export function detachTerminal(id: string, sub: Subscriber): void {
  sessions.get(id)?.subscribers.delete(sub);
}

/** One client text frame: input / resize / ping. the owner's
 *  typing is never gated. */
export function terminalClientFrame(
  id: string,
  raw: string,
  sub: Subscriber,
): void {
  const session = sessions.get(id);
  if (!session) return;
  let frame: {
    type?: string;
    data?: string;
    cols?: number;
    rows?: number;
  };
  try {
    frame = JSON.parse(raw);
  } catch {
    return;
  }
  const term = (
    session.proc as {
      terminal?: {
        write(d: string): void;
        resize(c: number, r: number): void;
      };
    } | null
  )?.terminal;
  if (frame.type === "ping") {
    sub.send(JSON.stringify({ type: "pong" }));
  } else if (frame.type === "input" && typeof frame.data === "string") {
    term?.write(frame.data);
  } else if (
    frame.type === "resize" &&
    typeof frame.cols === "number" &&
    typeof frame.rows === "number"
  ) {
    try {
      term?.resize(frame.cols, frame.rows);
    } catch {}
  }
}

export function killAllTerminals(): void {
  for (const session of sessions.values()) {
    if (session.proc) killTree(session.proc);
  }
  sessions.clear();
}
