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
//    while gates are ON an agent tab spawns locked — a shell
//    that prints the notice and waits — instead of a live
//    shell. (Gates now default OFF; see loadApprovalGates.)
//    The owner's own sessions are never gated.

import { homedir } from "node:os";
import { TerminalInputModes } from "./terminal-modes";
import type { Terminal as XtermTerminal } from "@xterm/xterm";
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
  /** Size write-back: a resize updates the remembered tab so a
   *  relaunch spawns at the size the user last saw. */
  onResize?: (id: string, cols: number, rows: number) => void;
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

export function scrubbedEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) continue;
    if (/(API_KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL|(^|_)KEY(_|$))/i.test(key)) continue;
    env[key] = value;
  }
  env.TERM = "xterm-256color";
  // Dev tools stay reachable in tabs however the server itself
  // was launched (a supervisor restart may not carry the PATH
  // prefix this shell exports): guarantee bun/opencode bins.
  const currentPath = env.PATH ?? "";
  const extraBins = [`${homedir()}/.bun/bin`, `${homedir()}/.opencode/bin`].filter(
    (p) => !currentPath.split(":").includes(p),
  );
  if (extraBins.length > 0) {
    env.PATH = [...extraBins, ...(currentPath ? [currentPath] : [])].join(":");
  }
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
  inputModes: TerminalInputModes;
  /** Headless screen reconstruction (the same xterm.js the client
   *  renders with): PTY output is replayed into it so snapshot()
   *  returns the rendered screen lines — full-screen TUIs like
   *  OpenCode draw with cursor addressing, which a stripped byte
   *  tail cannot represent. */
  screen?: InstanceType<typeof XtermTerminal>;
};


// Loaded lazily on first spawn: importing @xterm/xterm at module
// level keeps short-lived Bun processes (field-props generator,
// migrations) alive after their work is done. Type-only import
// above keeps the screen field typed without the runtime load.
let xtermModule: Promise<typeof import("@xterm/xterm")> | undefined;
function loadXterm() {
  return (xtermModule ??= import("@xterm/xterm"));
}

/** Drop the oldest scrollback chunks in batches (half at a time) until
 *  the buffer fits — evicting one chunk per call with shift() is O(n) per
 *  eviction inside the per-chunk data callback. Keeps at least one chunk. */
export function evictScrollback<T extends { byteLength: number }>(
  chunks: T[],
  buffered: number,
  max = MAX_SCROLLBACK,
): number {
  while (buffered > max && chunks.length > 1) {
    const drop = Math.min(
      chunks.length - 1,
      Math.max(1, Math.ceil(chunks.length / 2)),
    );
    const dropped = chunks.splice(0, drop);
    for (const c of dropped) buffered -= c.byteLength;
  }
  return buffered;
}

/** Coalesce resize registry write-backs per session: a drag sends a stream
 *  of resize frames, and writing the registry document on every one (a
 *  cross-process lock acquisition each) starves the loop. The latest size
 *  per session wins after a short quiet window. */
export function createResizeWriteCoalescer(
  delayMs: number,
  write: (id: string, cols: number, rows: number) => void,
): (id: string, cols: number, rows: number) => void {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const latest = new Map<string, { cols: number; rows: number }>();
  return (id, cols, rows) => {
    latest.set(id, { cols, rows });
    const old = timers.get(id);
    if (old) clearTimeout(old);
    const timer = setTimeout(() => {
      timers.delete(id);
      const v = latest.get(id);
      latest.delete(id);
      if (v) write(id, v.cols, v.rows);
    }, delayMs);
    (timer as unknown as { unref?: () => void }).unref?.();
    timers.set(id, timer);
  };
}

export function createPtyTerminalHost(): TerminalHost {
  const sessions = new Map<string, Runtime>();
  const relaunching = new Map<string, Promise<boolean>>();
  // A resize that arrives while its session is still launching (relaunch
  // after a restart) has no runtime to talk to yet. It is the one early
  // frame worth keeping: it decides the PTY size the replay and the app
  // draw at. Last one wins; applied as soon as the session spawns.
  const pendingResize = new Map<string, { cols: number; rows: number }>();
  // Read-only idle fact: last PTY output or client input, never a timer.
  let lastActivityMs: number | null = null;
  const markActivity = () => {
    lastActivityMs = Date.now();
  };

  /** One resize path: no-op when unchanged, otherwise resize PTY + screen
   *  and report the size for the registry write-back. */
  // Registry size write-backs are coalesced (see the helper above): the
  // PTY/screen resize itself stays immediate, only the document write waits.
  const writeResizeCoalesced = createResizeWriteCoalescer(120, (id, cols, rows) => {
    try {
      ptyHooks.onResize?.(id, cols, rows);
    } catch {}
  });

  const applyResize = (rt: Runtime, cols: number, rows: number) => {
    if (cols === rt.meta.cols && rows === rt.meta.rows) return;
    rt.meta = { ...rt.meta, cols, rows };
    try {
      rt.proc.terminal.resize?.(cols, rows);
    } catch {}
    try {
      rt.screen?.resize(cols, rows);
    } catch {}
    writeResizeCoalesced(rt.meta.id, cols, rows);
  };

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
    rt.inputModes.write(chunk);
    try {
      rt.screen?.write(chunk);
    } catch {
      // Emulator unavailable for this session; snapshots fall
      // back to the stripped byte tail below.
    }
    rt.chunks.push(chunk);
    rt.buffered += chunk.byteLength;
    rt.buffered = evictScrollback(rt.chunks, rt.buffered);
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
    // "shell" (the current default) and "" mean the host shell
    // itself — for BOTH owners, or agent tabs would try to
    // execute a nonexistent `shell` binary via bash -lc. Legacy
    // "powershell"/"pwsh" commands saved by older registries are
    // kept as aliases so those tabs still relaunch.
    const isHostShell =
      raw === "" ||
      raw.toLowerCase() === "shell" ||
      /^(powershell|pwsh)(\.exe)?$/i.test(raw);
    if (meta.owner === "agent") {
      const gates = await loadApprovalGates(createCtx());
      if (gates.enabled) {
        cmd = [
          shell,
          "-lc",
          `printf '%s\\n' '${LOCKED_NOTICE}'; exec sleep 3600`,
        ];
      } else if (isHostShell) {
        cmd = [shell];
      } else {
        cmd = [shell, "-lc", raw];
      }
    } else if (isHostShell) {
      cmd = [shell];
    } else {
      cmd = [shell, "-lc", raw];
    }

    let screen: InstanceType<typeof XtermTerminal> | undefined;
    try {
      const { Terminal: XtermTerminal } = await loadXterm();
      screen = new XtermTerminal({
        cols: meta.cols,
        rows: meta.rows,
        scrollback: 1000,
        allowProposedApi: true,
      });
    } catch {
      screen = undefined;
    }
    const rt: Runtime = {
      meta,
      proc: undefined as unknown as PtyProcess,
      state: "starting",
      chunks: [],
      buffered: 0,
      sockets: new Set(),
      inputModes: new TerminalInputModes(),
      screen,
    };
    rt.proc = spawnPty(cmd, {
      cols: meta.cols,
      rows: meta.rows,
      cwd: meta.cwd || process.cwd(),
      env: scrubbedEnv(),
      onData: (chunk) => {
        markActivity();
        appendScrollback(rt, chunk);
      },
    });
    sessions.set(meta.id, rt);
    setState(rt, "running");
    const pending = pendingResize.get(meta.id);
    if (pending) {
      pendingResize.delete(meta.id);
      applyResize(rt, pending.cols, pending.rows);
    }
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
      rt.screen?.dispose();
    } catch {}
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
    facts() {
      let liveSessions = 0;
      let attachedSockets = 0;
      for (const rt of sessions.values()) {
        if (rt.state === "starting" || rt.state === "running") liveSessions++;
        attachedSockets += rt.sockets.size;
      }
      return {
        liveSessions,
        attachedSockets,
        lastActivityAt:
          lastActivityMs === null
            ? null
            : new Date(lastActivityMs).toISOString(),
      };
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
      // Startup input-mode escapes may no longer be in the 256 KB tail.
      // Restore the authoritative state after replay, without sending
      // anything to the user's PTY or changing its dimensions/process.
      socket.send(rt.inputModes.restore());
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
      const cap = Math.max(200, Math.min(20_000, maxChars));
      if (rt.screen) {
        try {
          const buf = rt.screen.buffer.active;
          const lines: string[] = [];
          for (let y = 0; y < buf.baseY + buf.length; y++) {
            lines.push(buf.getLine(y)?.translateToString(true) ?? "");
          }
          while (lines.length > 0 && lines[lines.length - 1] === "") {
            lines.pop();
          }
          const text = lines.join("\n");
          return text.length > cap ? text.slice(-cap) : text;
        } catch {
          // Fall through to the stripped byte tail.
        }
      }
      const merged = new Uint8Array(rt.buffered);
      let offset = 0;
      for (const chunk of rt.chunks) {
        merged.set(chunk, offset);
        offset += chunk.byteLength;
      }
      const text = toPlainText(merged);
      return text.length > cap ? text.slice(-cap) : text;
    },
    handleMessage(id, socket, data) {
      const rt = sessions.get(id);
      if (!rt) {
        // Keep a resize sent while the session is relaunching; drop input
        // (the protocol never queues input into whatever session comes back).
        if (typeof data === "string") {
          try {
            const early = JSON.parse(data) as {
              type?: unknown;
              cols?: unknown;
              rows?: unknown;
            };
            if (early.type === "resize") {
              pendingResize.set(id, {
                cols: Math.min(300, Math.max(20, Number(early.cols) || 80)),
                rows: Math.min(100, Math.max(5, Number(early.rows) || 24)),
              });
            }
          } catch {}
        }
        return;
      }
      if (typeof data !== "string") {
        markActivity();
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
        markActivity();
        try {
          rt.proc.terminal.write(msg.data);
        } catch {}
      } else if (msg.type === "resize") {
        applyResize(
          rt,
          Math.min(300, Math.max(20, Number(msg.cols) || rt.meta.cols)),
          Math.min(100, Math.max(5, Number(msg.rows) || rt.meta.rows)),
        );
      } else if (msg.type === "ping") {
        try {
          socket.send(JSON.stringify({ type: "pong" }));
        } catch {}
      }
    },
  };
}
