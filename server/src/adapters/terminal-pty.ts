// Real PTY host for the terminal window (slice 1, this environment):
// spawns sessions under a pseudo-terminal via Bun.spawn's PTY support
// and speaks the WS data plane documented in actions/terminal.ts
// (replay-start / binary scrollback / replay-end, input, resize,
// ping/pong, state frames). Selected only when TERMINAL_HOST=pty
// (see actions/terminal-host.ts); the stub stays the default so the
// Space/main behavior is unchanged.
//
// Blueprint rules honored here:
//  - Secrets never reach a session: the spawn env drops every
//    *_API_KEY / *_SECRET / *_TOKEN / *_PASSWORD variable.
//  - Scrollback is a bounded in-memory ring (~256 KB) per session,
//    replayed on connect, never persisted.
//  - onClose kills the process tree; closeAll runs at shutdown.
//  - Agent-owned sessions honor approval gates (slice 1 form):
//    while gates are ON (the default) an agent tab spawns locked —
//    a shell that prints the notice and waits — instead of a live
//    shell. The ask-first UI for agent writes is a later slice.
//    The owner's own sessions are never gated.

import { loadApprovalGates } from "../actions/settings";
import { createCtx } from "../ctx";
import type {
  TerminalHost,
  TerminalSessionMeta,
  TerminalSocketLike,
} from "../actions/terminal-host";

export type TerminalStateHook = (
  id: string,
  state: TerminalSessionMeta["state"],
) => void;

/** State write-back hook, registered by actions/terminal.ts (which
 *  owns the registry) so this adapter needs no import cycle. */
export const ptyHooks: {
  onState?: TerminalStateHook;
  /** Registry lookup for relaunch-after-restart: the remembered
   *  metadata for an id, or null when unknown/exited. */
  loadSession?: (id: string) => Promise<TerminalSessionMeta | null>;
} = {};

const MAX_SCROLLBACK = 256 * 1024;
const LOCKED_NOTICE =
  "Agent terminal locked while approval gates are ON (Settings). " +
  "Turn the gates off to let the agent use this tab.";

type PtyTerminal = {
  write: (data: string | Uint8Array) => void;
  resize?: (cols: number, rows: number) => void;
  close?: () => void;
};
type PtyProcess = {
  terminal: PtyTerminal;
  exited: Promise<number>;
  kill: (signal?: string) => void;
};

function spawnPty(
  cmd: string[],
  opts: { cols: number; rows: number; cwd: string; env: Record<string, string>; onData: (chunk: Uint8Array) => void },
): PtyProcess {
  const bun = (
    globalThis as unknown as {
      Bun: {
        spawn: (
          cmd: string[],
          opts: Record<string, unknown>,
        ) => PtyProcess;
      };
    }
  ).Bun;
  return bun.spawn(cmd, {
    cwd: opts.cwd,
    env: opts.env,
    terminal: {
      cols: opts.cols,
      rows: opts.rows,
      data: (_term: unknown, chunk: Uint8Array) => opts.onData(chunk),
    },
  });
}

/** Scrollback → readable text for the agent's awareness read:
 *  drop ANSI escapes and control bytes (keeping tab/newline),
 *  so prompts and output survive without terminal paint codes. */
function toPlainText(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: false })
    .decode(bytes)
    .replace(
      // CSI, OSC, and single-char escapes, then leftover controls.
      /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-_]/g,
      "",
    )
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
}

function scrubbedEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (/(API_KEY|SECRET|TOKEN|PASSWORD)/i.test(key)) continue;
    env[key] = value;
  }
  env.TERM = "xterm-256color";
  return env;
}

function hostShell(): string {
  return process.env.TERMINAL_SHELL || "bash";
}

type Runtime = {
  meta: TerminalSessionMeta;
  proc: PtyProcess;
  state: TerminalSessionMeta["state"];
  exitCode?: number;
  chunks: Uint8Array[];
  buffered: number;
  sockets: Set<TerminalSocketLike>;
};

export function createPtyTerminalHost(): TerminalHost {
  const sessions = new Map<string, Runtime>();
  const relaunching = new Map<string, Promise<boolean>>();

  const setState = (rt: Runtime, state: TerminalSessionMeta["state"]) => {
    rt.state = state;
    try {
      ptyHooks.onState?.(rt.meta.id, state);
    } catch {
      // Registry write-back is best-effort; the socket state
      // frames still tell the window the truth.
    }
  };

  const broadcast = (rt: Runtime, frame: string) => {
    for (const socket of rt.sockets) {
      try {
        socket.send(frame);
      } catch {
        // Socket died mid-send; its close handler detaches it.
      }
    }
  };

  const appendScrollback = (rt: Runtime, chunk: Uint8Array) => {
    rt.chunks.push(chunk);
    rt.buffered += chunk.byteLength;
    while (rt.buffered > MAX_SCROLLBACK && rt.chunks.length > 1) {
      rt.buffered -= rt.chunks.shift()!.byteLength;
    }
    for (const socket of rt.sockets) {
      try {
        socket.send(chunk);
      } catch {
        // Detached by its close handler.
      }
    }
  };

  async function onOpen(
    meta: TerminalSessionMeta,
  ): Promise<TerminalSessionMeta["state"]> {
    const existing = sessions.get(meta.id);
    if (existing) return existing.state;

    const shell = hostShell();
    let cmd: string[];
    const raw = meta.command.trim();
    if (meta.owner === "agent") {
      const gates = await loadApprovalGates(createCtx());
      if (gates.enabled) {
        cmd = [
          shell,
          "-lc",
          `printf '%s\\n' '${LOCKED_NOTICE}'; exec sleep 3600`,
        ];
      } else {
        cmd = [shell, "-lc", raw || shell];
      }
    } else if (
      raw === "" ||
      /^(powershell|pwsh)(\.exe)?$/i.test(raw)
    ) {
      // The registry's default command is PowerShell (Windows);
      // on this Linux host it means the host shell itself.
      cmd = [shell];
    } else {
      cmd = [shell, "-lc", raw];
    }

    const rt: Runtime = {
      meta,
      proc: undefined as unknown as PtyProcess,
      state: "starting",
      chunks: [],
      buffered: 0,
      sockets: new Set(),
    };
    rt.proc = spawnPty(cmd, {
      cols: meta.cols,
      rows: meta.rows,
      cwd: meta.cwd || process.cwd(),
      env: scrubbedEnv(),
      onData: (chunk) => appendScrollback(rt, chunk),
    });
    sessions.set(meta.id, rt);
    setState(rt, "running");
    rt.proc.exited.then((code) => {
      if (rt.state !== "running" && rt.state !== "starting") return;
      rt.exitCode = code;
      setState(rt, "exited");
      broadcast(
        rt,
        JSON.stringify({ type: "state", state: "exited", exitCode: code }),
      );
    });
    return rt.state;
  }

  async function onClose(id: string): Promise<void> {
    const rt = sessions.get(id);
    if (!rt) return;
    sessions.delete(id);
    for (const socket of rt.sockets) {
      try {
        socket.close(1000);
      } catch {}
    }
    rt.sockets.clear();
    try {
      rt.proc.terminal.close?.();
    } catch {}
    try {
      rt.proc.kill("SIGTERM");
    } catch {}
    setTimeout(() => {
      try {
        rt.proc.kill("SIGKILL");
      } catch {}
    }, 800).unref?.();
  }

  return {
    status() {
      return { available: true, reason: null, shell: hostShell() };
    },
    onOpen,
    onClose,
    async closeAll() {
      await Promise.all([...sessions.keys()].map((id) => onClose(id)));
    },
    attach(id, socket) {
      const rt = sessions.get(id);
      if (!rt) return false;
      rt.sockets.add(socket);
      socket.send(JSON.stringify({ type: "replay-start" }));
      if (rt.buffered > 0) {
        const merged = new Uint8Array(rt.buffered);
        let offset = 0;
        for (const chunk of rt.chunks) {
          merged.set(chunk, offset);
          offset += chunk.byteLength;
        }
        socket.send(merged);
      }
      socket.send(JSON.stringify({ type: "replay-end" }));
      socket.send(
        JSON.stringify({
          type: "state",
          state: rt.state,
          ...(rt.exitCode !== undefined ? { exitCode: rt.exitCode } : {}),
        }),
      );
      return true;
    },
    async relaunch(id) {
      if (sessions.has(id)) return true;
      const pending = relaunching.get(id);
      if (pending) return pending;
      const run = (async (): Promise<boolean> => {
        const meta = await ptyHooks.loadSession?.(id);
        if (!meta || sessions.has(id)) return sessions.has(id);
        try {
          await onOpen(meta);
        } catch {
          return false;
        }
        return sessions.has(id);
      })();
      relaunching.set(id, run);
      try {
        return await run;
      } finally {
        relaunching.delete(id);
      }
    },
    detach(id, socket) {
      sessions.get(id)?.sockets.delete(socket);
    },
    write(id, data) {
      const rt = sessions.get(id);
      if (!rt || rt.state === "exited") return false;
      try {
        rt.proc.terminal.write(data);
        return true;
      } catch {
        return false;
      }
    },
    snapshot(id, maxChars = 6000) {
      const rt = sessions.get(id);
      if (!rt) return null;
      const merged = new Uint8Array(rt.buffered);
      let offset = 0;
      for (const chunk of rt.chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      const text = toPlainText(merged);
      const cap = Math.max(200, Math.min(20_000, maxChars));
      return text.length > cap ? text.slice(-cap) : text;
    },
    handleMessage(id, socket, data) {
      const rt = sessions.get(id);
      if (!rt) return;
      if (typeof data !== "string") {
        try {
          rt.proc.terminal.write(data);
        } catch {}
        return;
      }
      let msg: { type?: unknown; data?: unknown; cols?: unknown; rows?: unknown };
      try {
        msg = JSON.parse(data);
      } catch {
        return;
      }
      if (msg.type === "input" && typeof msg.data === "string") {
        try {
          rt.proc.terminal.write(msg.data);
        } catch {}
      } else if (msg.type === "resize") {
        const cols = Math.min(300, Math.max(20, Number(msg.cols) || rt.meta.cols));
        const rows = Math.min(100, Math.max(5, Number(msg.rows) || rt.meta.rows));
        rt.meta = { ...rt.meta, cols, rows };
        try {
          rt.proc.terminal.resize?.(cols, rows);
        } catch {}
      } else if (msg.type === "ping") {
        try {
          socket.send(JSON.stringify({ type: "pong" }));
        } catch {}
      }
    },
  };
}
