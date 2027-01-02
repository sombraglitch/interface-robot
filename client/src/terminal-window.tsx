// The terminal window (2026-12-15, first terminal slice).
//
// Marco's shape: not a transcript toggle — its own window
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
// standalone server (Marco's laptop), behind the host seam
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
// Overlays over the terminal (Marco, same day): inside the
// window, a dedicated overlay layer rides above the
// viewport (TerminalOverlayLayer below) — slots render
// there, pointer-events none by default with explicit
// tutorial controls opting back in, so "how do I do this on
// the terminal" can be answered on the terminal itself
// without blocking typing. The window itself sits at z-35
// on the stage, ABOVE the HTML overlay canvas and avatar chrome: a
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
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiResponse } from "./api";
import type { OverlaySlots } from "./app-shared";
import {
  applyTerminalModifiers,
  bindTerminalTouchInput,
  createTerminalInputQueue,
  createTerminalOutputBatcher,
  createTerminalTextareaJanitor,
  fontSizeApplicationFor,
  resetTerminalInputState,
  restoreTerminalMouse,
  setTerminalKeyboard,
  terminalBinaryBytes,
  terminalNavigationKey,
} from "./terminal-input";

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
  setKeyboardOpen: (open: boolean) => void;
  keyboardOpen: () => boolean;
  resetInputState: (opts: { termuxMode: boolean }) => void;
  restoreMouse: () => void;
  applicationCursorKeys: () => boolean;
  setFontSize: (px: number) => void;
  getSelection: () => string;
  findNext: (query: string) => boolean;
  findPrevious: (query: string) => boolean;
  clearSearch: () => void;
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
  fontSize,
  selectionMode,
  termuxMode,
  ctrlRef,
  altRef,
  onCtrlConsumed,
  onAltConsumed,
  onCtrlF,
  onOutput,
  onStatus,
  onSearchResults,
  registerHandle,
}: {
  session: TerminalSession;
  active: boolean;
  fontSize: number;
  /** The Settings → Canvas clipboard toggle: while on, a touch
   *  long-press + drag in the terminal selects text (the Copy
   *  key then copies it); while off, touch drags scroll as usual. */
  selectionMode: boolean;
  /** Termux mode keeps xterm interactive for selection and scrolling,
   *  but suppresses the browser's automatic soft keyboard. */
  termuxMode: boolean;
  /** Sticky Ctrl from the phone key row: the next typed
   *  character goes out as its control code. */
  ctrlRef: RefObject<boolean>;
  altRef: RefObject<boolean>;
  onCtrlConsumed: () => void;
  onAltConsumed: () => void;
  onCtrlF?: () => void;
  onSearchResults: (id: string, index: number, count: number) => void;
  onOutput: (id: string) => void;
  onStatus: (id: string, status: SessionConn, detail?: string) => void;
  registerHandle: (id: string, handle: SessionHandle | null) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const callbacksRef = useRef({
    onOutput,
    onStatus,
    onCtrlConsumed,
    onAltConsumed,
    onCtrlF,
    onSearchResults,
  });
  callbacksRef.current = {
    onOutput,
    onStatus,
    onCtrlConsumed,
    onAltConsumed,
    onCtrlF,
    onSearchResults,
  };
  const fitRef = useRef<(() => void) | null>(null);
  const fontSizeRef = useRef(fontSize);
  fontSizeRef.current = fontSize;
  const selectionModeRef = useRef(selectionMode);
  selectionModeRef.current = selectionMode;
  const termuxModeRef = useRef(termuxMode);
  termuxModeRef.current = termuxMode;
  const activeRef = useRef(active);
  activeRef.current = active;
  const termRef = useRef<import("@xterm/xterm").Terminal | null>(null);
  const sessionId = session.id;

  useEffect(() => {
    if (!selectionMode) termRef.current?.clearSelection();
  }, [selectionMode]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let disposed = false;
    let ws: WebSocket | null = null;
    let pingTimer: number | null = null;
    let reconnectTimer: number | null = null;
    let attempt = 0;
    let term: import("@xterm/xterm").Terminal | null = null;
    let searchAddon: import("@xterm/addon-search").SearchAddon | null = null;
    let cleanupTouch = () => {};
    let resizeObserver: ResizeObserver | null = null;
    let resizeTimer: number | null = null;
    let janitor: ReturnType<typeof createTerminalTextareaJanitor> | null = null;
    let outputBatcher: ReturnType<typeof createTerminalOutputBatcher> | null = null;
    let janitorTextarea: HTMLTextAreaElement | null = null;
    let onDictationEnd: (() => void) | null = null;
    let lastCols = 0;
    let lastRows = 0;

    const report = (status: SessionConn, detail?: string) =>
      callbacksRef.current.onStatus(sessionId, status, detail);

    const sendFrame = (frame: unknown) => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(frame));
      }
    };
    // Keystrokes typed during a reconnect blip queue here (bounded)
    // and flush in order on the next open — typed-ahead input is no
    // longer silently eaten. Flushed only into this same session.
    const inputQueue = createTerminalInputQueue();
    const sendInput = (data: string) => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        sendFrame({ type: "input", data });
        // The burst has left; let the janitor clear xterm's hidden
        // textarea (next tick) so typed text cannot accumulate and
        // re-emit on the next IME/dictation keystroke.
        janitor?.noteDataSent();
      } else if (data) {
        inputQueue.push(data);
      }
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
        // sizes itself to this window, then replay lands, then
        // anything typed during the reconnect flushes in order.
        sendResize();
        for (const queued of inputQueue.drain()) {
          sendFrame({ type: "input", data: queued });
        }
        janitor?.noteDataSent();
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
              // The host is about to replay scrollback: drop any
              // batched pre-disconnect bytes, then reset so the
              // screen rebuilds instead of duplicating.
              outputBatcher?.drop();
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
          if (outputBatcher) outputBatcher.push(bytes);
          else {
            term.write(bytes);
            callbacksRef.current.onOutput(sessionId);
          }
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
      const [{ Terminal }, { FitAddon }, { SearchAddon }] = await Promise.all([
        import("@xterm/xterm"),
        import("@xterm/addon-fit"),
        import("@xterm/addon-search"),
        import("@xterm/xterm/css/xterm.css"),
      ]);
      if (disposed) return;
      term = new Terminal({
        cursorBlink: true,
        allowProposedApi: true,
        fontSize: fontSizeRef.current,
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
      searchAddon = new SearchAddon();
      term.loadAddon(searchAddon);
      searchAddon.onDidChangeResults((e) => {
        callbacksRef.current.onSearchResults(sessionId, e.resultIndex, e.resultCount);
      });
      term.open(container);
      termRef.current = term;
      // Rendering maturity, both lazy and failure-isolated: Unicode
      // 11 width rules (emoji/CJK alignment in TUIs), and the WebGL
      // renderer when this WebView offers WebGL2 (DOM renderer stays
      // otherwise; a lost GL context disposes back to DOM).
      try {
        const { Unicode11Addon } = await import("@xterm/addon-unicode11");
        if (disposed) return;
        term.loadAddon(new Unicode11Addon());
        term.unicode.activeVersion = "11";
      } catch {
        // Built-in unicode version stays.
      }
      try {
        const { WebglAddon } = await import("@xterm/addon-webgl");
        if (disposed) return;
        const webgl = new WebglAddon();
        webgl.onContextLoss(() => webgl.dispose());
        term.loadAddon(webgl);
      } catch {
        // No WebGL2 here — DOM renderer stays.
      }
      outputBatcher = createTerminalOutputBatcher({
        write: (bytes) => term?.write(bytes),
        after: (ms, callback) => {
          const id = window.setTimeout(callback, ms);
          return () => window.clearTimeout(id);
        },
        requestFrame: (callback) => {
          const id = window.requestAnimationFrame(callback);
          return () => window.cancelAnimationFrame(id);
        },
        onFlush: () => callbacksRef.current.onOutput(sessionId),
      });
      if (term.textarea) {
        // In Termux mode a tap is allowed to reach xterm for
        // scrolling and selection, but must not summon the phone
        // keyboard. The explicit ⌨ key temporarily changes this
        // back to "text".
        term.textarea.inputMode = termuxModeRef.current ? "none" : "";
        janitorTextarea = term.textarea;
        janitor = createTerminalTextareaJanitor({
          textarea: term.textarea,
          after: (ms, callback) => {
            const id = window.setTimeout(callback, ms);
            return () => window.clearTimeout(id);
          },
        });
        // Voice dictation ending can leave the helper textarea
        // blurred to <body> on Android WebView (focus "jumps out" of
        // the OpenCode input bar). If the keyboard was meant to be
        // up (inputMode not suppressed) and focus went nowhere,
        // restore it; a deliberate tap onto another element stands.
        onDictationEnd = () => {
          if (!janitorTextarea || janitorTextarea.inputMode === "none") return;
          window.setTimeout(() => {
            if (disposed || !activeRef.current) return;
            if (document.activeElement === document.body) {
              termRef.current?.focus();
            }
          }, 60);
        };
        term.textarea.addEventListener("compositionend", onDictationEnd);
      }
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
        const key = applyTerminalModifiers(data, {
          ctrl: ctrlRef.current, alt: altRef.current,
        });
        if (key.ctrlUsed) {
          ctrlRef.current = false;
          callbacksRef.current.onCtrlConsumed();
        }
        if (key.altUsed) {
          altRef.current = false;
          callbacksRef.current.onAltConsumed();
        }
        data = key.data;
        if (data === "\x06") {
          // Ctrl+F opens scrollback search instead of reaching
          // the shell (almost never wanted as a literal).
          callbacksRef.current.onCtrlF?.();
          return;
        }
        sendInput(data);
      });
      term.onBinary((data) => {
        // Legacy/X10 mouse reports are emitted here, not onData. Sending
        // them as JSON strings/UTF-8 corrupts coordinates above column 95.
        if (ws?.readyState === WebSocket.OPEN) ws.send(terminalBinaryBytes(data));
      });
      registerHandle(sessionId, {
        send: sendInput,
        focus: () => term?.focus(),
        setKeyboardOpen: (open) => {
          if (term) setTerminalKeyboard(term, open);
        },
        keyboardOpen: () => !!term?.textarea &&
          document.activeElement === term.textarea && term.textarea.inputMode !== "none",
        resetInputState: ({ termuxMode }) => {
          if (!term) return;
          searchAddon?.clearDecorations();
          resetTerminalInputState(term, termuxMode, doFit);
        },
        restoreMouse: () => {
          if (term) restoreTerminalMouse(term);
        },
        applicationCursorKeys: () =>
          term?.modes.applicationCursorKeysMode ?? false,
        setFontSize: (px) => {
          if (!term) return;
          // Hidden tabs defer (fontSizeApplicationFor): no fit
          // and no PTY resize while unseen — the activation
          // effect applies the pending size, then fits once.
          if (fontSizeApplicationFor(activeRef.current) !== "resize-now") {
            return;
          }
          term.options.fontSize = px;
          doFit();
        },
        getSelection: () => term?.getSelection() ?? "",
        findNext: (q) => searchAddon?.findNext(q) ?? false,
        findPrevious: (q) => searchAddon?.findPrevious(q) ?? false,
        clearSearch: () => searchAddon?.clearDecorations(),
      });
      cleanupTouch = bindTerminalTouchInput(
        container, term, () => selectionModeRef.current,
      );
      // Trailing debounce: keyboard show/hide animates the viewport
      // through a stream of resizes — fit (+ PTY resize) once the
      // size settles instead of resizing mid-animation.
      resizeObserver = new ResizeObserver(() => {
        if (resizeTimer != null) window.clearTimeout(resizeTimer);
        resizeTimer = window.setTimeout(doFit, 120);
      });
      resizeObserver.observe(container);
      connect();
    })();

    return () => {
      disposed = true;
      registerHandle(sessionId, null);
      fitRef.current = null;
      if (pingTimer != null) window.clearInterval(pingTimer);
      if (reconnectTimer != null) window.clearTimeout(reconnectTimer);
      resizeObserver?.disconnect();
      if (resizeTimer != null) window.clearTimeout(resizeTimer);
      try {
        ws?.close();
      } catch {
        // already closed
      }
      cleanupTouch();
      outputBatcher?.drop();
      janitor?.dispose();
      if (onDictationEnd && janitorTextarea) {
        janitorTextarea.removeEventListener("compositionend", onDictationEnd);
      }
      searchAddon?.dispose();
      term?.dispose();
      termRef.current = null;
    };
    // One mount per session id; callbacks ride refs so a
    // re-render never tears the socket down.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  // Mode changes do not remount a live session. Reset the helper
  // textarea when Termux mode changes, and dismiss a keyboard that
  // was already open when the user entered that mode.
  useEffect(() => {
    const textarea = termRef.current?.textarea;
    if (!textarea) return;
    textarea.inputMode = termuxMode ? "none" : "";
    if (termuxMode) termRef.current?.blur();
  }, [termuxMode]);

  // Coming forward: the grid may have changed while hidden
  // (rotation, keyboard, a deferred font-size change) — apply
  // the pending font size first, then refit and tell the PTY.
  useEffect(() => {
    if (!active) {
      termRef.current?.blur();
      return;
    }
    const term = termRef.current;
    if (term && term.options.fontSize !== fontSizeRef.current) {
      term.options.fontSize = fontSizeRef.current;
    }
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
        // Gestures are translated above; browser panning cancels the
        // touch stream before xterm can send the matching mouse release.
        touchAction: "none",
      }}
    />
  );
}

// ---- The window itself ----
// Mounted once first opened and kept mounted (hidden) after,
// so putting it away never tears a session down — the chip
// pulls it back with scrollback intact. z-35: above canvas
// chrome/avatars (up to z-31), below its toggle and chat chips
// (z-36). Explicit app sheets/pages still outrank it. The tutorial
// overlay layer inside renders slots above the viewport.
export function TerminalWindow({
  open,
  onPutAway,
  onActivity,
  overlaySlots,
  focusRequest,
  clipboardAllowed,
  fullscreen,
  termuxMode,
}: {
  open: boolean;
  onPutAway: () => void;
  /** Output landed while the window was away — the chip
   *  wears the activity dot until it is opened again. */
  onActivity: () => void;
  /** Tutorial overlay slots over the viewport. Empty until a
   *  tutorial pass feeds the layer (next slice). */
  overlaySlots?: OverlaySlots;
  /** Full-screen terminal (chip long-press): the window fills
   *  the stage instead of floating inset, so phone-terminal text
   *  gets every pixel. Session/UI state, toggled by long-press. */
  fullscreen?: boolean;
  /** Termux mode (stage long-press): the window goes full-viewport
   *  pure black with no app chrome at all — no header, no tab strip —
   *  just the terminal + a Termux-style extra-keys row. The only
   *  app UI left on screen is the small robot chip the App renders
   *  above this layer to toggle back. */
  termuxMode?: boolean;
  /** Settings → Canvas clipboard: when on, touch long-press +
   *  drag selects terminal text (selection mode). */
  clipboardAllowed?: boolean;
  /** The agent acted in this tab (opened/reused/typed/read):
   *  switch to it when the session list contains it, once per
   *  nonce, so the work the robot just did is on screen. */
  focusRequest?: { id: string; nonce: number } | null;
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
  // Sticky Alt (Termux extra-keys): prefixes ESC to the next key
  // sent through sendKey/sendArrow, then disarms.
  const [altArmed, setAltArmed] = useState(false);
  const altRef = useRef(false);
  const handlesRef = useRef(new Map<string, SessionHandle>());
  // Font size: persisted on-device, applied to every live
  // session (and as the starting size for tabs opened later).
  const [fontSize, setFontSize] = useState<number>(() => {
    try {
      const v = Number(window.localStorage.getItem("interface-robot.terminal-font-size"));
      return v >= 10 && v <= 20 ? v : 13;
    } catch {
      return 13;
    }
  });
  const [copied, setCopied] = useState(false);
  const [tabsOpen, setTabsOpen] = useState(false);
  // The sessions drawer is the Termux-mode tab surface; leaving
  // Termux mode (strip visible again) dismisses it.
  useEffect(() => {
    if (!termuxMode) setTabsOpen(false);
  }, [termuxMode]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchStatus, setSearchStatus] = useState<{ index: number; count: number } | null>(null);
  // Rename-in-place for the active tab and the folder the next
  // new session opens in (persisted on-device; applied to every
  // open path — presets, the + button, and the auto-opened tab).
  const [editingId, setEditingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [newSessionCwd, setNewSessionCwd] = useState<string>(() => {
    try {
      return window.localStorage.getItem("interface-robot.terminal-cwd") ?? "";
    } catch {
      return "";
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem("interface-robot.terminal-font-size", String(fontSize));
    } catch {}
    for (const handle of handlesRef.current.values()) {
      handle.setFontSize(fontSize);
    }
  }, [fontSize]);
  const openRef = useRef(open);
  openRef.current = open;
  const activeIdRef = useRef(activeId);
  const autoOpenedRef = useRef(false);

  const activeSession =
    sessions.find((s) => s.id === activeId) ?? sessions[0] ?? null;
  activeIdRef.current = activeSession?.id ?? null;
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
      cwd?: string;
      owner?: "user" | "agent";
    }) => api.openTerminalSession(args),
    onSuccess: (data) => {
      applyRegistry(data);
      setActiveId(data.session.id);
      setErrorLine(null);
      setTabsOpen(false);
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

  const renameMutation = useMutation({
    mutationFn: (v: { id: string; title: string }) =>
      api.renameTerminalSession(v),
    onSuccess: (data) => {
      applyRegistry(data);
      setEditingId(null);
      setErrorLine(null);
    },
    onError: (e) => {
      setErrorLine(
        e instanceof Error ? e.message : "That rename didn't save — try again.",
      );
    },
  });
  const startRename = (s: TerminalSession) => {
    setEditingId(s.id);
    setRenameDraft(s.title);
  };
  const commitRename = (id: string) => {
    if (editingId !== id) return;
    const title = renameDraft.trim();
    setEditingId(null);
    if (!title) return;
    renameMutation.mutate({ id, title });
  };

  // First open with an empty registry: one Shell tab,
  // the first slice's session type, so the window opens as a
  // terminal and not as an empty form. Once per mount — if
  // Marco closes every tab, the empty state (with presets)
  // is his to refill.
  useEffect(() => {
    if (!open || autoOpenedRef.current) return;
    if (!sessionsQuery.isSuccess) return;
    autoOpenedRef.current = true;
    if (sessions.length === 0)
      openMutateRef.current({ cwd: newSessionCwd || undefined });
  }, [open, sessionsQuery.isSuccess, sessions.length]);

  // Keep the active tab real as sessions come and go.
  useEffect(() => {
    if (activeId && !sessions.some((s) => s.id === activeId)) {
      setActiveId(sessions[0]?.id ?? null);
    }
  }, [sessions, activeId]);

  // Agent focus: switch to the tab the robot just acted in,
  // once the (refreshed) session list contains it.
  const appliedFocusRef = useRef(0);
  useEffect(() => {
    if (!focusRequest || focusRequest.nonce === appliedFocusRef.current) {
      return;
    }
    if (!sessions.some((s) => s.id === focusRequest.id)) return;
    appliedFocusRef.current = focusRequest.nonce;
    setActiveId(focusRequest.id);
    setTabActivity((prev) =>
      prev[focusRequest.id] ? { ...prev, [focusRequest.id]: false } : prev,
    );
  }, [focusRequest, sessions]);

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
    activeHandle()?.clearSearch();
    setSearchStatus(null);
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
    const key = applyTerminalModifiers(data, {
      ctrl: ctrlRef.current, alt: altRef.current,
    });
    if (key.ctrlUsed) {
      ctrlRef.current = false;
      setCtrlArmed(false);
    }
    if (key.altUsed) {
      altRef.current = false;
      setAltArmed(false);
    }
    handlesRef.current.get(activeSession.id)?.send(key.data);
  };
  const toggleKeyboard = () => {
    if (!activeSession) return;
    const handle = handlesRef.current.get(activeSession.id);
    handle?.setKeyboardOpen(!handle.keyboardOpen());
  };
  const restoreMouse = () => {
    if (!activeSession) return;
    const confirmed = window.confirm(
      "Restore mouse clicks for the terminal app currently running in this tab? " +
      "Use this while OpenCode or another mouse-enabled app is on screen, not at a shell prompt.",
    );
    if (confirmed) handlesRef.current.get(activeSession.id)?.restoreMouse();
  };
  const resetControls = () => {
    if (!activeSession) return;
    ctrlRef.current = false;
    setCtrlArmed(false);
    altRef.current = false;
    setAltArmed(false);
    setArmedCloseId(null);
    setSearchOpen(false);
    setSearchQuery("");
    setSearchStatus(null);
    setErrorLine(null);
    const handle = handlesRef.current.get(activeSession.id);
    handle?.clearSearch();
    handle?.resetInputState({ termuxMode: !!termuxMode });
  };

  const copySelection = async () => {
    const text = activeSession
      ? (handlesRef.current.get(activeSession.id)?.getSelection() ?? "")
      : "";
    if (!text) {
      setErrorLine("Nothing selected — touch-drag in the terminal to select text first.");
      return;
    }
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      // Insecure contexts (LAN HTTP) have no async clipboard:
      // fall back to the legacy textarea copy.
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand("copy");
        ta.remove();
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } else {
      setErrorLine("Copy failed in this browser context — long-press the terminal to copy instead.");
    }
  };
  const activeHandle = () =>
    activeSession ? handlesRef.current.get(activeSession.id) : undefined;
  const runFind = (dir: 1 | -1) => {
    const handle = activeHandle();
    if (!handle || !searchQuery) return;
    if (dir > 0) handle.findNext(searchQuery);
    else handle.findPrevious(searchQuery);
  };
  const closeSearch = () => {
    setSearchOpen(false);
    setSearchStatus(null);
    activeHandle()?.clearSearch();
    activeHandle()?.focus();
  };
  const handleSearchResults = useCallback(
    (id: string, index: number, count: number) => {
      if (id !== activeIdRef.current) return;
      setSearchStatus(count > 0 ? { index, count } : null);
    },
    [],
  );

  const sendArrow = (letter: "A" | "B" | "C" | "D") => {
    if (!activeSession) return;
    const handle = handlesRef.current.get(activeSession.id);
    if (!handle) return;
    // TUIs in application-cursor mode (OpenCode included)
    // expect SS3 arrows; plain shells expect CSI.
    const seq = terminalNavigationKey(letter, handle.applicationCursorKeys());
    sendKey(seq);
  };
  const sendHomeEnd = (letter: "H" | "F") => {
    const application = activeSession &&
      handlesRef.current.get(activeSession.id)?.applicationCursorKeys();
    sendKey(terminalNavigationKey(letter, !!application));
  };
  const toggleCtrl = () => {
    const next = !ctrlRef.current;
    ctrlRef.current = next;
    setCtrlArmed(next);
  };

  // Hold-to-repeat for key-row buttons (arrows, symbols, PgUp/Dn…):
  // press fires on click as before; holding ~400ms starts repeating
  // at 80ms (Termux-style), and the click that ends the hold is
  // swallowed so the final repeat isn't doubled. Toggle keys
  // (⌨/MOUSE/RESET/CTRL/ALT/COPY) never repeat.
  const keyRepeatRef = useRef<{
    delay: number | null;
    interval: number | null;
    fired: boolean;
  }>({ delay: null, interval: null, fired: false });
  const stopKeyRepeat = useCallback(() => {
    const r = keyRepeatRef.current;
    if (r.delay != null) window.clearTimeout(r.delay);
    if (r.interval != null) window.clearInterval(r.interval);
    r.delay = null;
    r.interval = null;
  }, []);
  useEffect(() => stopKeyRepeat, [stopKeyRepeat]);
  const pressProps = (act: () => void, repeat = false) => ({
    onPointerDown: (e: ReactPointerEvent) => {
      e.preventDefault();
      if (!repeat) return;
      stopKeyRepeat();
      keyRepeatRef.current.fired = false;
      keyRepeatRef.current.delay = window.setTimeout(() => {
        keyRepeatRef.current.fired = true;
        act();
        keyRepeatRef.current.interval = window.setInterval(act, 80);
      }, 400);
    },
    onPointerUp: () => stopKeyRepeat(),
    onPointerLeave: () => stopKeyRepeat(),
    onPointerCancel: () => stopKeyRepeat(),
    onClick: () => {
      if (keyRepeatRef.current.fired) {
        keyRepeatRef.current.fired = false;
        return;
      }
      act();
    },
  });
  const repeatableKeyLabels = new Set([
    "ENTER", "ESC", "TAB", "HOME", "↑", "END", "PGUP", "↓", "PGDN",
    "←", "→", "-", "/", ":", ";", "|", "$", "%", "'", '"', ".", ",",
    "Enter", "Esc", "Tab",
  ]);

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
      onClick={() =>
        openMutation.mutate({ ...args, cwd: newSessionCwd || undefined })
      }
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
      className={
        termuxMode
          ? "fixed inset-0 z-[38] flex flex-col overflow-hidden bg-black"
          : fullscreen
            ? "absolute inset-0 z-[35] flex flex-col overflow-hidden bg-[rgba(5,8,7,0.97)]"
            : "absolute inset-x-2 bottom-14 top-12 z-[35] flex flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[rgba(5,8,7,0.97)] shadow-[0_18px_50px_rgba(0,0,0,0.6)] sm:inset-x-6 md:left-1/2 md:right-auto md:top-16 md:w-[min(880px,94vw)] md:-translate-x-1/2"
      }
      style={{
        visibility: open ? undefined : "hidden",
        ...(termuxMode ? { overscrollBehavior: "none" as const } : {}),
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {/* Header: what this is, whether a host answers, and the
          put-away control (sessions keep running). */}
      <div
        className="flex items-center gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-3 py-2"
        style={termuxMode ? { display: "none" } : undefined}
      >
        <span
          aria-hidden
          className="flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--accent-dim)] bg-black font-mono text-[13px] font-bold text-[var(--accent)]"
        >
          &gt;_
        </span>
        <div className="min-w-0 flex-1">
          <p className="sr-only">Terminal</p>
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
          aria-label="Search terminal scrollback"
          aria-pressed={searchOpen}
          onClick={() =>
            searchOpen ? closeSearch() : setSearchOpen(true)
          }
          className={`h-9 w-9 shrink-0 rounded-full border font-mono text-sm font-bold ${
            searchOpen
              ? "border-[var(--accent)] bg-[var(--accent-dim)] text-[var(--text)]"
              : "border-[var(--border)] bg-[var(--bg)] text-[var(--dim)]"
          }`}
        >
          ⌕
        </button>
        <select
          aria-label="Folder for the next new session"
          title="Folder for the next new session"
          value={newSessionCwd}
          onChange={(e) => {
            const v = e.target.value;
            setNewSessionCwd(v);
            try {
              window.localStorage.setItem("interface-robot.terminal-cwd", v);
            } catch {}
          }}
          className="h-9 max-w-28 shrink-0 rounded-full border border-[var(--border)] bg-[var(--bg)] px-2 font-mono text-[11px] text-[var(--dim)]"
        >
          <option value="">Project folder</option>
          <option value="/tmp/opencode">/tmp/opencode</option>
          <option value="/root">/root</option>
          <option value="/data/data/com.termux/files/home">Termux home</option>
        </select>
        <button
          type="button"
          aria-label="Decrease terminal font size"
          disabled={fontSize <= 10}
          onClick={() => setFontSize((px) => Math.max(10, px - 1))}
          className="h-9 w-9 shrink-0 rounded-full border border-[var(--border)] bg-[var(--bg)] font-mono text-xs font-bold text-[var(--dim)] disabled:opacity-45"
        >
          A−
        </button>
        <button
          type="button"
          aria-label="Increase terminal font size"
          disabled={fontSize >= 20}
          onClick={() => setFontSize((px) => Math.min(20, px + 1))}
          className="h-9 w-9 shrink-0 rounded-full border border-[var(--border)] bg-[var(--bg)] font-mono text-sm font-bold text-[var(--dim)] disabled:opacity-45"
        >
          A+
        </button>
        <button
          type="button"
          aria-label={
            host?.available
              ? "Put terminal away — sessions keep running"
              : "Put terminal away — tabs stay remembered on the server"
          }
          onClick={onPutAway}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--bg)] text-base text-[var(--dim)]"
        >
          <span aria-hidden>⌄</span>
        </button>
      </div>

      {searchOpen && activeSession && (
        <div className="flex items-center gap-1.5 border-b border-[var(--border)] bg-[var(--surface)] px-2 py-1.5">
          <input
            autoFocus
            value={searchQuery}
            aria-label="Search terminal scrollback"
            placeholder="Search scrollback…"
            onChange={(e) => {
              const v = e.target.value;
              setSearchQuery(v);
              const handle = activeHandle();
              if (v) handle?.findNext(v);
              else {
                handle?.clearSearch();
                setSearchStatus(null);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                runFind(e.shiftKey ? -1 : 1);
              } else if (e.key === "Escape") {
                closeSearch();
              }
            }}
            className="h-9 min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 font-mono text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
          />
          <span aria-live="polite" className="shrink-0 font-mono text-[11px] text-[var(--dim)]">
            {searchQuery
              ? searchStatus
                ? `${searchStatus.index + 1}/${searchStatus.count}`
                : "0/0"
              : ""}
          </span>
          <button
            type="button"
            aria-label="Previous search match"
            disabled={!searchQuery}
            onClick={() => runFind(-1)}
            className="h-9 w-9 shrink-0 rounded-lg border border-[var(--border)] bg-[var(--bg)] font-mono text-sm font-bold text-[var(--text)] disabled:opacity-45"
          >
            ↑
          </button>
          <button
            type="button"
            aria-label="Next search match"
            disabled={!searchQuery}
            onClick={() => runFind(1)}
            className="h-9 w-9 shrink-0 rounded-lg border border-[var(--border)] bg-[var(--bg)] font-mono text-sm font-bold text-[var(--text)] disabled:opacity-45"
          >
            ↓
          </button>
          <button
            type="button"
            aria-label="Close search"
            onClick={closeSearch}
            className="h-9 w-9 shrink-0 rounded-lg border border-[var(--border)] bg-[var(--bg)] font-mono text-sm font-bold text-[var(--text)]"
          >
            ×
          </button>
        </div>
      )}

      {/* Tab strip: tabs are sessions. */}
      <div
        className="flex items-stretch gap-1 overflow-x-auto border-b border-[var(--border)] bg-[rgba(13,19,14,0.9)] px-2 pt-1.5 [scrollbar-width:none]"
        style={termuxMode ? { display: "none" } : undefined}
      >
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
              {editingId === s.id ? (
                <input
                  autoFocus
                  value={renameDraft}
                  aria-label={`Rename ${s.title} session`}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitRename(s.id);
                    } else if (e.key === "Escape") {
                      setEditingId(null);
                    }
                  }}
                  onBlur={() => commitRename(s.id)}
                  onPointerDown={(e) => e.stopPropagation()}
                  className="w-28 rounded bg-black px-1 font-mono text-xs font-bold text-[var(--text)] outline-none ring-1 ring-[var(--accent)]"
                />
              ) : (
                <>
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
                  {isActive && (
                    <button
                      type="button"
                      aria-label={`Rename ${s.title} session`}
                      onPointerDown={(e) => e.preventDefault()}
                      onClick={() => startRename(s)}
                      className="shrink-0 rounded px-1 font-mono text-[11px] font-bold text-[var(--dim)]"
                    >
                      ✎
                    </button>
                  )}
                </>
              )}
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
          aria-label="New shell terminal session"
          disabled={openMutation.isPending}
          onClick={() =>
            openMutation.mutate({ cwd: newSessionCwd || undefined })
          }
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
              active={open && activeSession?.id === s.id}
              fontSize={fontSize}
              selectionMode={!!clipboardAllowed}
              termuxMode={!!termuxMode}
              ctrlRef={ctrlRef}
              altRef={altRef}
              onCtrlConsumed={() => setCtrlArmed(false)}
              onAltConsumed={() => setAltArmed(false)}
              onCtrlF={() => setSearchOpen(true)}
              onSearchResults={handleSearchResults}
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
                  Tabs saved here relaunch when the terminal
                  host is on — OpenCode in one tab, the agent in
                  its own tab beside it.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {presetButton("Shell", {})}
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
                  {presetButton("Shell", {})}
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

      {/* Sessions drawer (Termux mode): the tab strip is hidden in
          clean fullscreen, so this sheet is the visible door to
          switch / rename / kill sessions and open new ones — a
          button (TABS in the extra-keys row), never a gesture-only
          path. Handlers are the tab strip's own; small mode keeps
          using the strip above. */}
      {tabsOpen && termuxMode && (
        <div
          className="absolute inset-0 z-[25] flex flex-col justify-end bg-black/70"
          onClick={(e) => {
            if (e.target === e.currentTarget) setTabsOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-label="Terminal sessions"
            className="flex max-h-[78%] flex-col rounded-t-2xl border-t border-[var(--border)] bg-[var(--surface)]"
          >
            <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2">
              <span className="font-mono text-xs font-bold text-[var(--text)]">
                Sessions
              </span>
              <span className="flex-1" />
              <select
                aria-label="Folder for the next new session"
                title="Folder for the next new session"
                value={newSessionCwd}
                onChange={(e) => {
                  const v = e.target.value;
                  setNewSessionCwd(v);
                  try {
                    window.localStorage.setItem(
                      "interface-robot.terminal-cwd",
                      v,
                    );
                  } catch {}
                }}
                className="h-9 max-w-28 shrink-0 rounded-full border border-[var(--border)] bg-[var(--bg)] px-2 font-mono text-[11px] text-[var(--dim)]"
              >
                <option value="">Project folder</option>
                <option value="/tmp/opencode">/tmp/opencode</option>
                <option value="/root">/root</option>
                <option value="/data/data/com.termux/files/home">
                  Termux home
                </option>
              </select>
              <button
                type="button"
                aria-label="Close sessions list"
                onClick={() => setTabsOpen(false)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--bg)] text-base text-[var(--dim)]"
              >
                ×
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
              {sessions.length === 0 ? (
                <p className="px-2 py-3 text-xs leading-snug text-[var(--dim)]">
                  No sessions yet — open one below.
                </p>
              ) : (
                sessions.map((s) => {
                  const isActive = activeSession?.id === s.id;
                  const armed = armedCloseId === s.id;
                  return (
                    <div
                      key={s.id}
                      className={`mb-1 flex items-center gap-2 rounded-xl border px-2.5 py-2 ${
                        isActive
                          ? "border-[var(--accent)] bg-[var(--accent-dim)]"
                          : "border-[var(--border)] bg-[var(--surface-raised)]"
                      }`}
                    >
                      <span
                        aria-hidden
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ background: stateDot(s) }}
                      />
                      {editingId === s.id ? (
                        <input
                          autoFocus
                          value={renameDraft}
                          aria-label={`Rename ${s.title} session`}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              commitRename(s.id);
                            } else if (e.key === "Escape") {
                              setEditingId(null);
                            }
                          }}
                          onBlur={() => commitRename(s.id)}
                          onPointerDown={(e) => e.stopPropagation()}
                          className="min-w-0 flex-1 rounded bg-black px-1.5 py-1 font-mono text-xs font-bold text-[var(--text)] outline-none ring-1 ring-[var(--accent)]"
                        />
                      ) : (
                        <>
                          <button
                            type="button"
                            aria-label={`Switch to terminal session ${s.title}${s.owner === "agent" ? " (agent)" : ""}`}
                            aria-pressed={isActive}
                            onClick={() => {
                              pickTab(s.id);
                              setTabsOpen(false);
                            }}
                            className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-mono text-xs font-bold text-[var(--text)]"
                          >
                            <span className="truncate">{s.title}</span>
                            {s.owner === "agent" && (
                              <span className="shrink-0 rounded-full border border-[var(--pin)] px-1 py-px font-mono text-[9px] font-bold uppercase tracking-wide text-[var(--pin)]">
                                agent
                              </span>
                            )}
                            {tabActivity[s.id] && !isActive && (
                              <span
                                aria-hidden
                                className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--pin)]"
                                style={{
                                  animation: "track-pulse 1s ease-in-out infinite",
                                }}
                              />
                            )}
                          </button>
                          <button
                            type="button"
                            aria-label={`Rename ${s.title} session`}
                            onClick={() => startRename(s)}
                            className="shrink-0 rounded px-1.5 text-[var(--dim)]"
                          >
                            ✎
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        aria-label={
                          armed
                            ? `Confirm closing ${s.title} — this kills its process`
                            : `Close ${s.title} session`
                        }
                        disabled={closeMutation.isPending}
                        onClick={() => closeTab(s.id)}
                        className={`shrink-0 rounded px-1.5 font-mono text-sm font-bold ${
                          armed
                            ? "bg-[var(--danger)] text-black"
                            : "text-[var(--dim)]"
                        }`}
                      >
                        {armed ? "Kill?" : "×"}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--border)] px-3 py-2.5">
              {presetButton("Shell", {})}
              {presetButton("OpenCode", {
                title: "OpenCode",
                command: "opencode",
              })}
              {presetButton("Agent", { owner: "agent" })}
              <span className="flex-1" />
              <button
                type="button"
                aria-label="Done — back to the terminal"
                onClick={() => setTabsOpen(false)}
                className="rounded-full border border-[var(--accent-dim)] bg-[var(--accent-dim)] px-3 py-1.5 font-mono text-xs font-bold text-[var(--text)]"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {errorLine && (
        <p
          role="alert"
          className="border-t border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs leading-snug text-[var(--danger)]"
        >
          {errorLine}
        </p>
      )}

      {/* Termux-mode extra keys: the real Termux extra-keys row,
          one horizontally scrollable strip (ESC TAB CTRL ALT …
          HOME/END/PGUP/PGDN, arrows, symbols) above the keyboard.
          Replaces the standard phone key row below in this mode. */}
      {termuxMode && (
        <div
          role="group"
          aria-label="Termux extra keys"
          className="flex items-center gap-1.5 overflow-x-auto border-t border-neutral-800 bg-black px-2 py-1.5 [scrollbar-width:none]"
        >
          {(
            [
              {
                label: "⌨",
                aria: "Toggle phone keyboard",
                act: toggleKeyboard,
              },
              // Font size lives in the header in small mode, but
              // Termux mode hides the header — these mirror the
              // header A−/A+ (same bounds) so the size is reachable
              // in clean fullscreen too. Always enabled (clamped).
              {
                label: "A−",
                aria: "Decrease terminal font size",
                act: () => setFontSize((px) => Math.max(10, px - 1)),
                always: true,
              },
              {
                label: "A+",
                aria: "Increase terminal font size",
                act: () => setFontSize((px) => Math.min(20, px + 1)),
                always: true,
              },
              {
                label: "TABS",
                aria: "Open sessions list — switch, rename, close, or open a new session",
                act: () => setTabsOpen(true),
                always: true,
              },
              { label: "MOUSE", aria: "Restore application mouse clicks", act: restoreMouse },
              { label: "RESET", aria: "Reset terminal controls", act: resetControls },
              { label: "ENTER", aria: "Send Enter", act: () => sendKey("\r") },
              { label: "COPY", aria: "Copy selected terminal text", act: () => void copySelection() },
              { label: "ESC", aria: "Send Escape", act: () => sendKey("\x1b") },
              { label: "TAB", aria: "Send Tab", act: () => sendKey("\t") },
              {
                label: "CTRL",
                aria: "Sticky Control",
                act: toggleCtrl,
                armed: ctrlArmed,
              },
              {
                label: "ALT",
                aria: "Sticky Alt — prefixes the next key",
                armed: altArmed,
                act: () => {
                  const next = !altRef.current;
                  altRef.current = next;
                  setAltArmed(next);
                },
              },
              { label: "HOME", aria: "Send Home", act: () => sendHomeEnd("H") },
              { label: "↑", aria: "Send Up arrow", act: () => sendArrow("A") },
              { label: "END", aria: "Send End", act: () => sendHomeEnd("F") },
              { label: "PGUP", aria: "Send Page Up", act: () => sendKey("\x1b[5~") },
              { label: "↓", aria: "Send Down arrow", act: () => sendArrow("B") },
              { label: "PGDN", aria: "Send Page Down", act: () => sendKey("\x1b[6~") },
              { label: "←", aria: "Send Left arrow", act: () => sendArrow("D") },
              { label: "→", aria: "Send Right arrow", act: () => sendArrow("C") },
              { label: "-", aria: "Send minus", act: () => sendKey("-") },
              { label: "/", aria: "Send slash", act: () => sendKey("/") },
              { label: ":", aria: "Send colon", act: () => sendKey(":") },
              { label: ";", aria: "Send semicolon", act: () => sendKey(";") },
              { label: "|", aria: "Send pipe", act: () => sendKey("|") },
              { label: "$", aria: "Send dollar sign", act: () => sendKey("$") },
              { label: "%", aria: "Send percent", act: () => sendKey("%") },
              { label: "'", aria: "Send single quote", act: () => sendKey("'") },
              { label: '"', aria: "Send double quote", act: () => sendKey('"') },
              { label: ".", aria: "Send period", act: () => sendKey(".") },
              { label: ",", aria: "Send comma", act: () => sendKey(",") },
            ] as const
          ).map((k) => (
            <button
              key={k.label}
              type="button"
              aria-label={k.aria}
              aria-pressed={"armed" in k ? k.armed : undefined}
              disabled={!keysLive && !("always" in k && k.always)}
              // Preserve focus; activate on click (a swipe starting
              // over a key must not send it); holding a key key repeats.
              {...pressProps(k.act, repeatableKeyLabels.has(k.label))}
              className={`h-10 min-w-11 shrink-0 rounded-md border px-2.5 font-mono text-[13px] font-bold disabled:opacity-45 ${
                "armed" in k && k.armed
                  ? "border-[var(--accent)] bg-[var(--accent-dim)] text-white"
                  : "border-neutral-800 bg-neutral-900 text-neutral-200 active:bg-neutral-700"
              }`}
            >
              {k.label}
            </button>
          ))}
        </div>
      )}

      {/* Phone key row: the keys phone keyboards lack. Buttons
          keep terminal focus (pointerdown preventDefault) and
          stay visible-but-disabled with no live session, so
          the row's place is learned before it can be used. */}
      <div
        role="group"
        aria-label="Terminal keys"
        className="flex items-center gap-1.5 overflow-x-auto border-t border-[var(--border)] bg-[var(--surface)] px-2 py-2"
        style={termuxMode ? { display: "none" } : undefined}
      >
        {(
          [
            { label: "⌨", aria: "Toggle phone keyboard", act: toggleKeyboard },
            { label: "Mouse", aria: "Restore application mouse clicks", act: restoreMouse },
            { label: "Reset", aria: "Reset terminal controls", act: resetControls },
            { label: "Enter", aria: "Send Enter key", act: () => sendKey("\r") },
            { label: "Esc", aria: "Send Escape key", act: () => sendKey("\x1b") },
            { label: "Tab", aria: "Send Tab key", act: () => sendKey("\t") },
          ] as const
        ).map((k) => (
          <button
            key={k.label}
            type="button"
            aria-label={k.aria}
            disabled={!keysLive}
            {...pressProps(k.act, repeatableKeyLabels.has(k.label))}
            className="h-9 min-w-11 shrink-0 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 font-mono text-xs font-bold text-[var(--text)] disabled:opacity-45"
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
          className={`h-9 min-w-11 shrink-0 rounded-lg border px-2 font-mono text-xs font-bold disabled:opacity-45 ${
            ctrlArmed
              ? "border-[var(--accent)] bg-[var(--accent-dim)] text-[var(--text)]"
              : "border-[var(--border)] bg-[var(--bg)] text-[var(--text)]"
          }`}
        >
          Ctrl
        </button>
        <button
          type="button"
          aria-label="Copy selected terminal text"
          disabled={!keysLive}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => void copySelection()}
          className="h-9 min-w-11 shrink-0 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 font-mono text-xs font-bold text-[var(--text)] disabled:opacity-45"
        >
          {copied ? "Copied" : "Copy"}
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
            {...pressProps(() => sendArrow(k.letter), true)}
            className="h-9 w-10 shrink-0 rounded-lg border border-[var(--border)] bg-[var(--bg)] font-mono text-sm font-bold text-[var(--text)] disabled:opacity-45"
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
  detached = false,
  sessionCount,
  activity,
  onToggle,
  onLongPress,
}: {
  open: boolean;
  /** Launcher for the detached terminal app: tap opens it, long-press
   *  opens Termux mode. The familiar >_ chip icon/badge stay the same. */
  detached?: boolean;
  sessionCount: number;
  activity: boolean;
  onToggle: () => void;
  /** Long-press (550ms). The click that follows a long-press is
   *  swallowed, so holding the chip never also triggers its tap. */
  onLongPress?: () => void;
}) {
  const lpTimerRef = useRef<number | null>(null);
  const lpFiredRef = useRef(false);
  const clearLp = () => {
    if (lpTimerRef.current != null) {
      window.clearTimeout(lpTimerRef.current);
      lpTimerRef.current = null;
    }
  };
  return (
    <button
      type="button"
      aria-label={
        detached
          ? activity
            ? "Open detached terminal app — new output while it was away"
            : "Open detached terminal app"
          : open
            ? "Put the terminal window away"
            : activity
              ? "Open the terminal window — new output while it was away"
              : "Open the terminal window"
      }
      aria-expanded={detached ? undefined : open}
      title={
        detached
          ? "Tap: detached terminal · Long-press: Termux mode"
          : undefined
      }
      onPointerDown={(e) => {
        e.stopPropagation();
        lpFiredRef.current = false;
        clearLp();
        if (onLongPress) {
          lpTimerRef.current = window.setTimeout(() => {
            lpFiredRef.current = true;
            try {
              navigator.vibrate?.(30);
            } catch {}
            onLongPress();
          }, 550);
        }
      }}
      onPointerUp={clearLp}
      onPointerLeave={clearLp}
      onPointerCancel={clearLp}
      onClick={() => {
        if (lpFiredRef.current) {
          lpFiredRef.current = false;
          return;
        }
        onToggle();
      }}
      className={`absolute left-3 top-[calc(50%+3.5rem)] z-[36] flex h-10 w-10 -translate-y-1/2 touch-none select-none items-center justify-center rounded-full border bg-[var(--surface)]/90 shadow-lg backdrop-blur-sm ${
        open || (detached && activity)
          ? "border-[var(--accent)]"
          : "border-[var(--border)]"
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
