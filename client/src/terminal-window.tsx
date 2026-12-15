// The terminal window (2026-12-15, first terminal slice).
//
// the owner's shape: not a transcript toggle — its own window
// that pops up from a chip, dockable like every other window
// (put it away, pull it back, sessions keep running), with
// its own tab strip where tabs are sessions. One tab can
// hold the real OpenCode harness live; another is the
// agent's own tab, labeled as such, that it writes in while
// his stays live beside it. Nothing is locked to OpenCode:
// a session is a command + cwd in the JSON registry
// (server/src/actions/terminal.ts).
//
// Where the terminal actually lives: PTY sessions on the
// standalone server (the owner's laptop), behind the host seam
// (server/src/actions/terminal-host.ts). The Space has no
// host, so here the window wears its honest unavailable
// state — the registry still works (tabs are remembered for
// relaunch on the computer version), but no process spawns
// and no socket opens. Where a host answers, each session
// tab is an xterm.js renderer (lazy-loaded on first open so
// the phone bundle doesn't pay up front) streaming over
// WS /terminal/:sessionId — the exact protocol is documented
// in server/src/actions/terminal.ts; this file is the client
// half of it: keystrokes/resize up as JSON text frames, raw
// PTY bytes down as binary frames, scrollback replay on
// every (re)connect bracketed by replay-start/replay-end so
// the screen rebuilds instead of duplicating, exponential
// backoff reconnect that gives up only on 4403/4404.
//
// Overlays over the terminal (the owner, same day): inside the
// window, a dedicated overlay layer rides above the
// viewport (TerminalOverlayLayer below) — slots render
// there, pointer-events none by default with explicit
// tutorial controls opting back in, so "how do I do this on
// the terminal" can be answered on the terminal itself
// without blocking typing. The window itself sits at z-17
// on the stage, ABOVE the HTML overlay canvas (z-15): a
// full-stage canvas window would otherwise bury the
// terminal whole (verified in the sandbox — chip tapped,
// nothing visibly changed). Canvas pieces therefore stay
// under the terminal while it is up; routing a tutorial
// pass into this window's slots is the next slice, with
// buffer anchoring. No tutorial flow yet — this layer is
// the foundation it lands on.
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiResponse } from "./api";
import type { OverlaySlots } from "./app-shared";

export type TerminalSession = ApiResponse<
  typeof api,
  "listTerminalSessions"
>["sessions"][number];
export type TerminalHostInfo = ApiResponse<
  typeof api,
  "listTerminalSessions"
>["host"];

const TERMINAL_QUERY_KEY = ["terminal-sessions"] as const;

/** The registry + host status, shared by the chip badge, the
 *  menu row, and the window itself (one cache entry). */
export function useTerminalSessions() {
  return useQuery({
    queryKey: TERMINAL_QUERY_KEY,
    queryFn: () => api.listTerminalSessions({}),
  });
}

/** Live connection state of one session tab, as the window
 *  reports it. "unavailable" is the no-host face; the rest
 *  only occur where a host answers. */
type SessionConn =
  | "connecting"
  | "live"
  | "reconnecting"
  | "exited"
  | "unavailable"
  | "error";

type SessionHandle = {
  send: (data: string) => void;
  focus: () => void;
  applicationCursorKeys: () => boolean;
};

// ---- The tutorial overlay layer (foundation) ----
// Slots render above the terminal viewport, pointer-events
// none by default so typing, selection, and scrolling reach
// the terminal untouched; only explicit tutorial controls
// (buttons, inputs, [data-touch]) opt back in — the same
// discipline as the canvas overlay's base CSS, scoped to
// this layer's root. Slot CSS addresses the layer as
// #term-ov-root. Empty slots (the default until a tutorial
// pass feeds it) render an empty, inert layer.
export function TerminalOverlayLayer({
  slots,
}: {
  slots: OverlaySlots;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const styleRef = useRef<HTMLStyleElement | null>(null);

  useEffect(() => {
    const styleEl = styleRef.current;
    if (!styleEl) return;
    // Base CSS first (mirrors OV_BASE_CSS for the canvas): the
    // layer root takes no touches, real tutorial controls opt
    // back in. Without this the invisible layer would eat every
    // tap meant for the terminal — no focus, no phone keyboard.
    const base =
      "[data-terminal-overlay] button, [data-terminal-overlay] input, " +
      "[data-terminal-overlay] textarea, [data-terminal-overlay] select, " +
      "[data-terminal-overlay] a, [data-terminal-overlay] iframe, " +
      "[data-terminal-overlay] [data-touch], [data-terminal-overlay] [data-say] " +
      "{ pointer-events: auto; }";
    const text =
      base +
      "\n" +
      slots.css.replace(/#term-ov-root(?![\w-])/g, "[data-terminal-overlay]");
    if (styleEl.textContent !== text) styleEl.textContent = text;
  }, [slots.css]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    root.innerHTML = slots.html;
    if (!slots.js.trim()) return;
    const cleanups: Array<() => void> = [];
    const apiForSlot = {
      root,
      every: (ms: number, fn: () => void) => {
        const id = window.setInterval(fn, ms);
        cleanups.push(() => window.clearInterval(id));
        return id;
      },
      after: (ms: number, fn: () => void) => {
        const id = window.setTimeout(fn, ms);
        cleanups.push(() => window.clearTimeout(id));
        return id;
      },
      onCleanup: (fn: () => void) => {
        cleanups.push(fn);
      },
    };
    const stage = window as unknown as Record<
      string,
      { root: HTMLDivElement; api: typeof apiForSlot }
    >;
    stage.__term_ov = { root, api: apiForSlot };
    const scriptEl = document.createElement("script");
    scriptEl.textContent = `(function (root, api) { try {\n${slots.js}\n} catch (e) { /* tutorial slot errors stay in the layer */ } })(window.__term_ov.root, window.__term_ov.api);`;
    document.body.appendChild(scriptEl);
    scriptEl.remove();
    return () => {
      for (const c of cleanups) {
        try {
          c();
        } catch {
          // a cleanup that throws must not stop the others
        }
      }
    };
  }, [slots.html, slots.js]);

  return (
    <>
      <style ref={styleRef} />
      <div
        ref={rootRef}
        data-terminal-overlay
        aria-hidden={!slots.html}
        className="terminal-overlay-layer pointer-events-none absolute inset-0 z-[5] overflow-hidden"
      />
    </>
  );
}

// ---- One live session tab: xterm.js + the WS data plane ----
// Mounted for as long as the session exists (background tabs
// stay connected and keep receiving output, like background
// canvas tabs keep running); hidden with visibility when its
// tab isn't displayed, so layout and scrollback survive tab
// switches untouched. Only mounted where a host answers —
// the no-host window never loads xterm at all.
function TerminalSessionView({
  session,
  active,
  ctrlRef,
  onCtrlConsumed,
  onOutput,
  onStatus,
  registerHandle,
}: {
  session: TerminalSession;
  active: boolean;
  /** Sticky Ctrl from the phone key row: the next typed
   *  character goes out as its control code. */
  ctrlRef: RefObject<boolean>;
  onCtrlConsumed: () => void;
  onOutput: (id: string) => void;
  onStatus: (id: string, status: SessionConn, detail?: string) => void;
  registerHandle: (id: string, handle: SessionHandle | null) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const callbacksRef = useRef({ onOutput, onStatus, onCtrlConsumed });
  callbacksRef.current = { onOutput, onStatus, onCtrlConsumed };
  const fitRef = useRef<(() => void) | null>(null);
  const focusRef = useRef<(() => void) | null>(null);
  const sessionId = session.id;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let disposed = false;
    let ws: WebSocket | null = null;
    let pingTimer: number | null = null;
    let reconnectTimer: number | null = null;
    let attempt = 0;
    let term: import("@xterm/xterm").Terminal | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let lastCols = 0;
    let lastRows = 0;

    const report = (status: SessionConn, detail?: string) =>
      callbacksRef.current.onStatus(sessionId, status, detail);

    const sendFrame = (frame: unknown) => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(frame));
      }
    };
    const sendInput = (data: string) => {
      // Input while the socket is down is dropped, never
      // queued into whatever session comes back (protocol).
      sendFrame({ type: "input", data });
    };
    const sendResize = () => {
      if (!term) return;
      if (term.cols === lastCols && term.rows === lastRows) return;
      lastCols = term.cols;
      lastRows = term.rows;
      sendFrame({ type: "resize", cols: term.cols, rows: term.rows });
    };

    const connect = () => {
      if (disposed) return;
      report(attempt === 0 ? "connecting" : "reconnecting");
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      ws = new WebSocket(
        `${proto}//${window.location.host}/terminal/${encodeURIComponent(sessionId)}`,
      );
      ws.binaryType = "arraybuffer";
      ws.onopen = () => {
        attempt = 0;
        lastCols = 0;
        lastRows = 0;
        // Resize first, before any input (protocol): the PTY
        // sizes itself to this window, then replay lands.
        sendResize();
        pingTimer = window.setInterval(
          () => sendFrame({ type: "ping" }),
          25000,
        );
      };
      ws.onmessage = (ev: MessageEvent) => {
        if (typeof ev.data === "string") {
          let msg: {
            type?: string;
            state?: string;
            exitCode?: number;
            message?: string;
          };
          try {
            msg = JSON.parse(ev.data) as typeof msg;
          } catch {
            return;
          }
          switch (msg.type) {
            case "replay-start":
              // The host is about to replay scrollback: reset
              // so the screen rebuilds instead of duplicating.
              term?.reset();
              break;
            case "replay-end":
              report("live");
              break;
            case "state":
              if (msg.state === "exited") {
                report(
                  "exited",
                  msg.exitCode != null
                    ? `Exited (code ${msg.exitCode})`
                    : "Exited",
                );
              } else if (msg.state === "running") {
                report("live");
              }
              break;
            case "error":
              report("error", msg.message ?? "Terminal host error");
              break;
            default:
              break; // pong and anything newer: ignore
          }
          return;
        }
        const bytes =
          ev.data instanceof ArrayBuffer
            ? new Uint8Array(ev.data)
            : null;
        if (bytes && term) {
          term.write(bytes);
          callbacksRef.current.onOutput(sessionId);
        }
      };
      ws.onclose = (ev: CloseEvent) => {
        if (pingTimer != null) window.clearInterval(pingTimer);
        pingTimer = null;
        ws = null;
        if (disposed) return;
        if (ev.code === 4403 || ev.code === 4404) {
          // Refused (non-localhost) or unknown session: the
          // protocol says stop retrying for good.
          report(
            "unavailable",
            ev.code === 4404
              ? "This session is gone on the host"
              : "The terminal host refused this connection",
          );
          return;
        }
        report("reconnecting");
        const backoff = Math.min(8000, 500 * 2 ** attempt);
        attempt += 1;
        reconnectTimer = window.setTimeout(
          connect,
          backoff + Math.random() * 250,
        );
      };
      ws.onerror = () => {
        // onclose follows and owns the reconnect decision.
        try {
          ws?.close();
        } catch {
          // already closing
        }
      };
    };

    void (async () => {
      // Lazy: xterm.js (and its CSS) load only when a live
      // session tab first mounts — the phone bundle doesn't
      // pay for the terminal until the window earns it.
      const [{ Terminal }, { FitAddon }] = await Promise.all([
        import("@xterm/xterm"),
        import("@xterm/addon-fit"),
        import("@xterm/xterm/css/xterm.css"),
      ]);
      if (disposed) return;
      term = new Terminal({
        cursorBlink: true,
        fontSize: 13,
        lineHeight: 1.15,
        fontFamily:
          "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
        scrollback: 5000,
        theme: {
          background: "#050807",
          foreground: "#d7f5df",
          cursor: "#3dff73",
          cursorAccent: "#050807",
          selectionBackground: "rgba(61,255,115,0.28)",
        },
      });
      const fit = new FitAddon();
      term.loadAddon(fit);
      term.open(container);
      const doFit = () => {
        try {
          fit.fit();
        } catch {
          // container mid-layout; the observer retries
        }
        sendResize();
      };
      fitRef.current = doFit;
      doFit();
      term.onData((data) => {
        if (ctrlRef.current && data.length === 1) {
          const code = data.toUpperCase().charCodeAt(0) & 0x1f;
          ctrlRef.current = false;
          callbacksRef.current.onCtrlConsumed();
          sendInput(String.fromCharCode(code));
          return;
        }
        sendInput(data);
      });
      focusRef.current = () => term?.focus();
      registerHandle(sessionId, {
        send: sendInput,
        focus: () => term?.focus(),
        applicationCursorKeys: () =>
          term?.modes.applicationCursorKeysMode ?? false,
      });
      resizeObserver = new ResizeObserver(() => doFit());
      resizeObserver.observe(container);
      connect();
    })();

    return () => {
      disposed = true;
      registerHandle(sessionId, null);
      fitRef.current = null;
      focusRef.current = null;
      if (pingTimer != null) window.clearInterval(pingTimer);
      if (reconnectTimer != null) window.clearTimeout(reconnectTimer);
      resizeObserver?.disconnect();
      try {
        ws?.close();
      } catch {
        // already closed
      }
      term?.dispose();
    };
    // One mount per session id; callbacks ride refs so a
    // re-render never tears the socket down.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  // Coming forward: the grid may have changed while hidden
  // (rotation, keyboard) — refit and tell the PTY.
  useEffect(() => {
    if (!active) return;
    const raf = requestAnimationFrame(() => fitRef.current?.());
    return () => cancelAnimationFrame(raf);
  }, [active]);

  return (
    <div
      ref={containerRef}
      data-terminal-viewport={sessionId}
      aria-label={`${session.title} terminal`}
      className="absolute inset-0 overflow-hidden px-1.5 py-1"
      style={{
        visibility: active ? undefined : "hidden",
        touchAction: "pan-y",
      }}
      // Tap-to-type: focusing xterm's hidden textarea in the tap
      // gesture is what opens the phone keyboard. Xterm also
      // focuses on its own mousedown; this covers taps landing
      // on the container padding/canvas edge. Both pointerdown
      // and click try: some mobile browsers only honor the
      // keyboard-opening focus from a click handler.
      onPointerDown={() => {
        if (active) focusRef.current?.();
      }}
      onClick={() => {
        if (active) focusRef.current?.();
      }}
    />
  );
}

// ---- The window itself ----
// Mounted once first opened and kept mounted (hidden) after,
// so putting it away never tears a session down — the chip
// pulls it back with scrollback intact. z-17: above the HTML
// overlay canvas (z-15) so a full-stage canvas window can't
// bury it, under the stage chips (z-18) so the toggle chip
// stays tappable while the window is up. The tutorial
// overlay layer inside renders slots above the viewport.
export function TerminalWindow({
  open,
  onPutAway,
  onActivity,
  overlaySlots,
}: {
  open: boolean;
  onPutAway: () => void;
  /** Output landed while the window was away — the chip
   *  wears the activity dot until it is opened again. */
  onActivity: () => void;
  /** Tutorial overlay slots over the viewport. Empty until a
   *  tutorial pass feeds the layer (next slice). */
  overlaySlots?: OverlaySlots;
}) {
  const queryClient = useQueryClient();
  const sessionsQuery = useTerminalSessions();
  const host = sessionsQuery.data?.host;
  const sessions = sessionsQuery.data?.sessions ?? [];
  const [activeId, setActiveId] = useState<string | null>(null);
  const [conn, setConn] = useState<
    Record<string, { status: SessionConn; detail?: string }>
  >({});
  const [tabActivity, setTabActivity] = useState<Record<string, boolean>>(
    {},
  );
  const [armedCloseId, setArmedCloseId] = useState<string | null>(null);
  const [errorLine, setErrorLine] = useState<string | null>(null);
  const [ctrlArmed, setCtrlArmed] = useState(false);
  const ctrlRef = useRef(false);
  const handlesRef = useRef(new Map<string, SessionHandle>());
  const openRef = useRef(open);
  openRef.current = open;
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;
  const autoOpenedRef = useRef(false);

  const activeSession =
    sessions.find((s) => s.id === activeId) ?? sessions[0] ?? null;
  const activeConn = activeSession
    ? (conn[activeSession.id]?.status ??
      (host?.available ? "connecting" : "unavailable"))
    : null;

  const applyRegistry = useCallback(
    (data: { host: TerminalHostInfo; sessions: TerminalSession[] }) => {
      queryClient.setQueryData(TERMINAL_QUERY_KEY, data);
    },
    [queryClient],
  );

  const openMutation = useMutation({
    mutationFn: (args: {
      title?: string;
      command?: string;
      owner?: "user" | "agent";
    }) => api.openTerminalSession(args),
    onSuccess: (data) => {
      applyRegistry(data);
      setActiveId(data.session.id);
      setErrorLine(null);
    },
    onError: (e) => {
      setErrorLine(
        e instanceof Error
          ? e.message
          : "That session didn't open — try again.",
      );
    },
  });
  const openMutateRef = useRef(openMutation.mutate);
  openMutateRef.current = openMutation.mutate;

  const closeMutation = useMutation({
    mutationFn: (id: string) => api.closeTerminalSession({ id }),
    onSuccess: (data) => {
      applyRegistry(data);
      setArmedCloseId(null);
      setErrorLine(null);
    },
    onError: (e) => {
      setErrorLine(
        e instanceof Error
          ? e.message
          : "That session didn't close — try again.",
      );
    },
  });

  // First open with an empty registry: one PowerShell tab,
  // the first slice's session type, so the window opens as a
  // terminal and not as an empty form. Once per mount — if
  // the owner closes every tab, the empty state (with presets)
  // is his to refill.
  useEffect(() => {
    if (!open || autoOpenedRef.current) return;
    if (!sessionsQuery.isSuccess) return;
    autoOpenedRef.current = true;
    if (sessions.length === 0) openMutateRef.current({});
  }, [open, sessionsQuery.isSuccess, sessions.length]);

  // Keep the active tab real as sessions come and go.
  useEffect(() => {
    if (activeId && !sessions.some((s) => s.id === activeId)) {
      setActiveId(sessions[0]?.id ?? null);
    }
  }, [sessions, activeId]);

  const handleOutput = useCallback(
    (id: string) => {
      if (!openRef.current) onActivity();
      if (id !== activeIdRef.current) {
        setTabActivity((prev) =>
          prev[id] ? prev : { ...prev, [id]: true },
        );
      }
    },
    [onActivity],
  );
  const handleStatus = useCallback(
    (id: string, status: SessionConn, detail?: string) => {
      setConn((prev) =>
        prev[id]?.status === status && prev[id]?.detail === detail
          ? prev
          : { ...prev, [id]: { status, detail } },
      );
    },
    [],
  );
  const registerHandle = useCallback(
    (id: string, handle: SessionHandle | null) => {
      if (handle) handlesRef.current.set(id, handle);
      else handlesRef.current.delete(id);
    },
    [],
  );

  const pickTab = (id: string) => {
    setActiveId(id);
    setArmedCloseId(null);
    setTabActivity((prev) =>
      prev[id] ? { ...prev, [id]: false } : prev,
    );
  };

  const closeTab = (id: string) => {
    // Two taps: closing kills the process tree on the laptop,
    // so the × arms first ("Kill?") and only the second tap
    // closes. In the Space it just forgets the remembered tab.
    if (armedCloseId !== id) {
      setArmedCloseId(id);
      window.setTimeout(
        () => setArmedCloseId((cur) => (cur === id ? null : cur)),
        3000,
      );
      return;
    }
    closeMutation.mutate(id);
  };

  const sendKey = (data: string) => {
    if (!activeSession) return;
    handlesRef.current.get(activeSession.id)?.send(data);
  };
  const sendArrow = (letter: "A" | "B" | "C" | "D") => {
    if (!activeSession) return;
    const handle = handlesRef.current.get(activeSession.id);
    if (!handle) return;
    // TUIs in application-cursor mode (OpenCode included)
    // expect SS3 arrows; plain shells expect CSI.
    handle.send(
      handle.applicationCursorKeys()
        ? `\x1bO${letter}`
        : `\x1b[${letter}`,
    );
  };
  const toggleCtrl = () => {
    const next = !ctrlRef.current;
    ctrlRef.current = next;
    setCtrlArmed(next);
    if (activeSession) {
      handlesRef.current.get(activeSession.id)?.focus();
    }
  };

  const keysLive = !!host?.available && activeConn === "live";
  const stateDot = (s: TerminalSession): string => {
    const c = conn[s.id]?.status;
    if (!host?.available) return "var(--dim)";
    if (c === "live") return "var(--accent)";
    if (c === "exited" || c === "unavailable" || c === "error")
      return "var(--danger)";
    return "var(--pin)";
  };

  const presetButton = (
    label: string,
    args: { title?: string; command?: string; owner?: "user" | "agent" },
  ) => (
    <button
      key={label}
      type="button"
      aria-label={`Open a ${label} terminal session`}
      disabled={openMutation.isPending}
      onClick={() => openMutation.mutate(args)}
      className="rounded-full border border-[var(--border)] bg-[var(--surface-raised)] px-3 py-1.5 font-mono text-xs font-bold text-[var(--text)] disabled:opacity-60"
    >
      + {label}
    </button>
  );

  return (
    <section
      data-terminal-window
      data-touch
      role="dialog"
      aria-label="Terminal window"
      aria-hidden={!open}
      inert={!open}
      className="absolute inset-x-2 bottom-14 top-12 z-[17] flex flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[rgba(5,8,7,0.97)] shadow-[0_18px_50px_rgba(0,0,0,0.6)] backdrop-blur-sm sm:inset-x-6 md:left-1/2 md:right-auto md:top-16 md:w-[min(880px,94vw)] md:-translate-x-1/2"
      style={{ visibility: open ? undefined : "hidden" }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {/* Header: what this is, whether a host answers, and the
          put-away control (sessions keep running). */}
      <div className="flex items-center gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3 py-2">
        <span
          aria-hidden
          className="flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--accent-dim)] bg-black font-mono text-[13px] font-bold text-[var(--accent)]"
        >
          &gt;_
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold leading-tight">Terminal</p>
          <p className="truncate font-mono text-[11px] leading-tight text-[var(--dim)]">
            {sessionsQuery.isPending
              ? "Loading sessions…"
              : host?.available
                ? `Live on this computer${host.shell ? ` · ${host.shell}` : ""}`
                : "No host here — computer version only"}
          </p>
        </div>
        <button
          type="button"
          aria-label={
            host?.available
              ? "Put terminal away — sessions keep running"
              : "Put terminal away — tabs stay remembered for your computer version"
          }
          onClick={onPutAway}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--bg)] text-base text-[var(--dim)]"
        >
          <span aria-hidden>⌄</span>
        </button>
      </div>

      {/* Tab strip: tabs are sessions. */}
      <div className="flex items-stretch gap-1 overflow-x-auto border-b border-[var(--border)] bg-[rgba(13,19,14,0.9)] px-2 pt-1.5 [scrollbar-width:none]">
        {sessions.map((s) => {
          const isActive = activeSession?.id === s.id;
          const armed = armedCloseId === s.id;
          return (
            <div
              key={s.id}
              className={`flex shrink-0 items-center gap-1.5 rounded-t-lg border border-b-0 px-2.5 py-1.5 ${
                isActive
                  ? "border-[var(--border)] bg-black"
                  : "border-transparent bg-transparent opacity-75"
              }`}
            >
              <span
                aria-hidden
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ background: stateDot(s) }}
              />
              <button
                type="button"
                aria-label={`Terminal session ${s.title}${s.owner === "agent" ? " (agent)" : ""}`}
                aria-pressed={isActive}
                onClick={() => pickTab(s.id)}
                className="flex items-center gap-1.5 font-mono text-xs font-bold text-[var(--text)]"
              >
                {s.title}
                {s.owner === "agent" && (
                  <span className="rounded-full border border-[var(--pin)] px-1 py-px font-mono text-[9px] font-bold uppercase tracking-wide text-[var(--pin)]">
                    agent
                  </span>
                )}
                {tabActivity[s.id] && !isActive && (
                  <span
                    aria-hidden
                    className="h-1.5 w-1.5 rounded-full bg-[var(--pin)]"
                    style={{
                      animation: "track-pulse 1s ease-in-out infinite",
                    }}
                  />
                )}
              </button>
              <button
                type="button"
                aria-label={
                  armed
                    ? `Confirm closing ${s.title} — this kills its process`
                    : `Close ${s.title} session`
                }
                disabled={closeMutation.isPending}
                onClick={() => closeTab(s.id)}
                className={`shrink-0 rounded px-1 font-mono text-[11px] font-bold disabled:opacity-60 ${
                  armed
                    ? "bg-[var(--danger)] text-black"
                    : "text-[var(--dim)]"
                }`}
              >
                {armed ? "Kill?" : "×"}
              </button>
            </div>
          );
        })}
        <button
          type="button"
          aria-label="New PowerShell terminal session"
          disabled={openMutation.isPending}
          onClick={() => openMutation.mutate({})}
          className="mb-1 flex h-8 w-8 shrink-0 items-center justify-center self-center rounded-full border border-[var(--border)] bg-[var(--surface-raised)] text-base font-bold text-[var(--accent)] disabled:opacity-60"
        >
          <span aria-hidden>+</span>
        </button>
      </div>

      {/* Viewport: live xterm tabs, or the honest unavailable
          face, with the tutorial overlay layer above both. */}
      <div className="relative min-h-0 flex-1 bg-black">
        {host?.available ? (
          sessions.map((s) => (
            <TerminalSessionView
              key={s.id}
              session={s}
              active={activeSession?.id === s.id}
              ctrlRef={ctrlRef}
              onCtrlConsumed={() => setCtrlArmed(false)}
              onOutput={handleOutput}
              onStatus={handleStatus}
              registerHandle={registerHandle}
            />
          ))
        ) : (
          <div className="absolute inset-0 overflow-y-auto px-4 py-4">
            {sessionsQuery.isError ? (
              <p className="text-sm leading-relaxed text-[var(--danger)]">
                The session registry didn't load — put the window
                away and pull it back to retry.
              </p>
            ) : activeSession ? (
              <div className="mx-auto max-w-md">
                <p
                  aria-hidden
                  className="font-mono text-2xl font-bold text-[var(--accent)]"
                >
                  &gt;_
                </p>
                <p className="mt-2 text-base font-bold">
                  Terminals run on your computer version
                </p>
                <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">
                  {host?.reason ??
                    "This Space has no terminal host, so sessions here are remembered tabs only."}
                </p>
                <dl className="mt-4 space-y-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 font-mono text-xs">
                  <div className="flex gap-2">
                    <dt className="w-16 shrink-0 text-[var(--dim)]">
                      session
                    </dt>
                    <dd className="min-w-0 break-all">
                      {activeSession.title}
                      {activeSession.owner === "agent"
                        ? " · agent tab"
                        : ""}
                    </dd>
                  </div>
                  <div className="flex gap-2">
                    <dt className="w-16 shrink-0 text-[var(--dim)]">
                      command
                    </dt>
                    <dd className="min-w-0 break-all">
                      {activeSession.command}
                    </dd>
                  </div>
                  <div className="flex gap-2">
                    <dt className="w-16 shrink-0 text-[var(--dim)]">cwd</dt>
                    <dd className="min-w-0 break-all">
                      {activeSession.cwd || "host default folder"}
                    </dd>
                  </div>
                  <div className="flex gap-2">
                    <dt className="w-16 shrink-0 text-[var(--dim)]">
                      state
                    </dt>
                    <dd>
                      {activeSession.state} · remembered for relaunch
                    </dd>
                  </div>
                </dl>
                <p className="mt-3 text-xs leading-relaxed text-[var(--dim)]">
                  On your laptop this same window streams the real
                  session — OpenCode in one tab, the agent writing
                  in its own tab beside it. Tabs you add here are
                  saved in the registry for that relaunch.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {presetButton("PowerShell", {})}
                  {presetButton("OpenCode", {
                    title: "OpenCode",
                    command: "opencode",
                  })}
                  {presetButton("Agent", { owner: "agent" })}
                </div>
              </div>
            ) : (
              <div className="mx-auto max-w-md">
                <p className="text-base font-bold">No sessions yet</p>
                <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">
                  {host?.reason ??
                    "Open a session tab to start the registry."}
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {presetButton("PowerShell", {})}
                  {presetButton("OpenCode", {
                    title: "OpenCode",
                    command: "opencode",
                  })}
                  {presetButton("Agent", { owner: "agent" })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Connection status over the live viewport. */}
        {host?.available && activeSession && activeConn !== "live" && (
          <p
            role="status"
            className="pointer-events-none absolute left-1/2 top-3 z-[6] -translate-x-1/2 whitespace-nowrap rounded-full border border-[var(--border)] bg-[rgba(6,10,7,0.9)] px-3 py-1.5 font-mono text-[11px] text-[var(--pin)]"
          >
            {activeConn === "connecting"
              ? `Connecting to ${activeSession.title}…`
              : activeConn === "reconnecting"
                ? "Connection dropped — reconnecting…"
                : (conn[activeSession.id]?.detail ??
                  "Session not live")}
          </p>
        )}

        <TerminalOverlayLayer
          slots={overlaySlots ?? { html: "", css: "", js: "" }}
        />
      </div>

      {errorLine && (
        <p
          role="alert"
          className="border-t border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs leading-snug text-[var(--danger)]"
        >
          {errorLine}
        </p>
      )}

      {/* Phone key row: the keys phone keyboards lack. Buttons
          keep terminal focus (pointerdown preventDefault) and
          stay visible-but-disabled with no live session, so
          the row's place is learned before it can be used. */}
      <div
        role="group"
        aria-label="Terminal keys"
        className="flex items-center gap-1.5 border-t border-[var(--border)] bg-[var(--surface)] px-2 py-2"
      >
        {(
          [
            { label: "Esc", aria: "Send Escape key", act: () => sendKey("\x1b") },
            { label: "Tab", aria: "Send Tab key", act: () => sendKey("\t") },
          ] as const
        ).map((k) => (
          <button
            key={k.label}
            type="button"
            aria-label={k.aria}
            disabled={!keysLive}
            onPointerDown={(e) => e.preventDefault()}
            onClick={k.act}
            className="h-9 min-w-11 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 font-mono text-xs font-bold text-[var(--text)] disabled:opacity-45"
          >
            {k.label}
          </button>
        ))}
        <button
          type="button"
          aria-label="Sticky Control key — applies to the next typed character"
          aria-pressed={ctrlArmed}
          disabled={!keysLive}
          onPointerDown={(e) => e.preventDefault()}
          onClick={toggleCtrl}
          className={`h-9 min-w-11 rounded-lg border px-2 font-mono text-xs font-bold disabled:opacity-45 ${
            ctrlArmed
              ? "border-[var(--accent)] bg-[var(--accent-dim)] text-[var(--text)]"
              : "border-[var(--border)] bg-[var(--bg)] text-[var(--text)]"
          }`}
        >
          Ctrl
        </button>
        <span aria-hidden className="flex-1" />
        {(
          [
            { label: "←", aria: "Send left arrow key", letter: "D" },
            { label: "↑", aria: "Send up arrow key", letter: "A" },
            { label: "↓", aria: "Send down arrow key", letter: "B" },
            { label: "→", aria: "Send right arrow key", letter: "C" },
          ] as const
        ).map((k) => (
          <button
            key={k.aria}
            type="button"
            aria-label={k.aria}
            disabled={!keysLive}
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => sendArrow(k.letter)}
            className="h-9 w-10 rounded-lg border border-[var(--border)] bg-[var(--bg)] font-mono text-sm font-bold text-[var(--text)] disabled:opacity-45"
          >
            {k.label}
          </button>
        ))}
      </div>
    </section>
  );
}

// ---- The toggle chip ----
// Built like the other stage chips (40px icon-only circle),
// fixed under the dock chip's mid-left home. The badge counts
// remembered/live sessions; the amber dot is agent (or any
// session) output while the window was away — the presence
// signal for work happening outside the interface.
export function TerminalChip({
  open,
  sessionCount,
  activity,
  onToggle,
}: {
  open: boolean;
  sessionCount: number;
  activity: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={
        open
          ? "Put the terminal window away"
          : activity
            ? "Open the terminal window — new output while it was away"
            : "Open the terminal window"
      }
      aria-expanded={open}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={onToggle}
      className={`absolute left-3 top-[calc(50%+3.5rem)] z-[18] flex h-10 w-10 -translate-y-1/2 touch-none select-none items-center justify-center rounded-full border bg-[var(--surface)]/90 shadow-lg backdrop-blur-sm ${
        open ? "border-[var(--accent)]" : "border-[var(--border)]"
      }`}
    >
      <span
        aria-hidden
        className="font-mono text-[13px] font-bold leading-none text-[var(--accent)]"
      >
        &gt;_
      </span>
      {sessionCount > 0 && (
        <span
          aria-hidden
          className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[var(--accent)] px-0.5 font-mono text-[9px] font-bold text-black"
        >
          {sessionCount}
        </span>
      )}
      {activity && !open && (
        <span
          aria-hidden
          className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border border-black bg-[var(--pin)]"
          style={{ animation: "track-pulse 1s ease-in-out infinite" }}
        />
      )}
    </button>
  );
}
