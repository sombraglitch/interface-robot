// The terminal window (2026-12-15, first terminal slice).
//
// the user's shape: not a transcript toggle — its own window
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
// standalone server (the user's laptop), behind the host seam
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
// Overlays over the terminal (the user, same day): inside the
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
  type RefObject,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiResponse } from "./api";
import { SIDECAR } from "./cartridge-mount";
import {
  TERMINAL_COMMAND_EVENT,
  terminalCommandMeta,
  type TerminalCommandId,
} from "./terminal-commands";
import { PREVIEW_COMMAND_EVENT } from "./preview-commands";
import type { OverlaySlots } from "./app-shared";
import {
  applyTerminalModifiers,
  bindTerminalTouchInput,
  createTerminalScrollKeeper,
  resetTerminalInputState,
  resetTerminalMouse,
  setTerminalKeyboard,
  terminalBinaryBytes,
  terminalNavigationKey,
} from "./terminal-input";
import { TerminalActivityAnnouncer } from "./terminal-activity";

export type TerminalSession = ApiResponse<
  typeof api,
  "listTerminalSessions"
>["sessions"][number];
export type TerminalHostInfo = ApiResponse<
  typeof api,
  "listTerminalSessions"
>["host"];

const TERMINAL_QUERY_KEY = ["terminal-sessions"] as const;
/** A session's activity is announced once, then stays quiet until it has
 *  had no output for this long. Continuous output is one observation. */
const TERMINAL_ACTIVITY_QUIET_MS = 6000;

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

/** Bounded retries for a 4404: the tab may still be relaunching. */
const MAX_RELAUNCH_ATTEMPTS = 3;

/** Folders offered for a new session. The legacy phone presets
 *  (/root, Termux home) are gone; a stored value outside this list
 *  falls back to the project folder. */
const TERMINAL_CWD_PRESETS = new Set(["", "/tmp/opencode"]);

/** Mirrors the host-shell check in server/src/adapters/terminal-pty.ts:
 *  these tabs are shells, so a leftover TUI mouse mode is not theirs. */
function isShellCommand(command: string): boolean {
  const raw = command.trim().toLowerCase();
  return (
    raw === "" || raw === "shell" || /^(powershell|pwsh)(\.exe)?$/.test(raw)
  );
}

type SessionHandle = {
  send: (data: string) => void;
  focus: () => void;
  setKeyboardOpen: (open: boolean) => void;
  keyboardOpen: () => boolean;
  resetInputState: (opts: { termuxMode: boolean }) => void;
  /** The fitted grid size, so a new PTY can spawn at the size it is shown at. */
  size: () => { cols: number; rows: number } | null;
  applicationCursorKeys: () => boolean;
  setFontSize: (px: number) => void;
  getSelection: () => string;
  /** The last response block from the terminal buffer, chrome
   *  stripped (the Clip dropdown's text). */
  getBufferTail: () => string;
  findNext: (query: string) => boolean;
  findPrevious: (query: string) => boolean;
  clearSearch: () => void;
};

// ---- Last-response clipboard: read from the terminal buffer ----
// The TUI redraws freely, so the buffer is the only stable source.
// Wrapped lines are joined back into logical lines, the input box and
// status chrome are cut off the bottom, and the remaining tail (capped)
// is what the dropdown shows: editable, so a heuristic miss is one
// trim away from right.
const CLIP_MAX_LINES = 150;
const TERMINAL_CHROME =
  /esc interrupt|ctrl\+[bc]|shift\+tab|shell ·|\(\d+%\)|^\s*Build ·|^\s*Press ctrl\+b|^\s*background\s*$|^\s*[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]\s/;
const TERMINAL_DECORATION = /^[\s─═╭╮╰╯┃╹┏┓┗┛▀▄█▌▐]+$/;

function terminalBufferLines(
  term: import("@xterm/xterm").Terminal,
): string[] {
  const buffer = term.buffer.active;
  const lines: string[] = [];
  for (let y = 0; y < buffer.length; y++) {
    const line = buffer.getLine(y);
    const text = line ? line.translateToString(true) : "";
    if (line?.isWrapped && lines.length) lines[lines.length - 1] += text;
    else lines.push(text);
  }
  return lines;
}

/** The last response tail: everything above the TUI's input box, with
 *  the status chrome stripped and the blank edges trimmed. */
function lastResponseFromBuffer(
  term: import("@xterm/xterm").Terminal,
): string {
  const lines = terminalBufferLines(term);
  // The input box is the bottom-most run of bordered lines: cut there.
  let boxTop = lines.length;
  for (let y = lines.length - 1; y >= 0; y--) {
    const line = lines[y] ?? "";
    if (/^\s*[┃╹╰]/.test(line)) boxTop = y;
    else if (boxTop < lines.length && line.trim()) break;
  }
  let end = boxTop - 1;
  while (end >= 0) {
    const line = lines[end] ?? "";
    if (line.trim() && !TERMINAL_CHROME.test(line)) break;
    end--;
  }
  const start = Math.max(0, end - CLIP_MAX_LINES + 1);
  return lines
    .slice(start, end + 1)
    .filter((line) => !TERMINAL_DECORATION.test(line))
    .join("\n")
    .trim();
}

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
  onTerminalClipboard,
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
  /** OSC 52: the text a TUI in this session asked the terminal to
   *  copy (opencode's /copy) — relayed to the Clip dropdown. */
  onTerminalClipboard: (id: string, text: string) => void;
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
    onTerminalClipboard,
  });
  callbacksRef.current = {
    onOutput,
    onStatus,
    onCtrlConsumed,
    onAltConsumed,
    onCtrlF,
    onSearchResults,
    onTerminalClipboard,
  };
  const fitRef = useRef<(() => void) | null>(null);
  const fontSizeRef = useRef(fontSize);
  fontSizeRef.current = fontSize;
  const selectionModeRef = useRef(selectionMode);
  selectionModeRef.current = selectionMode;
  const termuxModeRef = useRef(termuxMode);
  termuxModeRef.current = termuxMode;
  const termRef = useRef<import("@xterm/xterm").Terminal | null>(null);
  const keeperRef = useRef<ReturnType<typeof createTerminalScrollKeeper> | null>(null);
  // True only while the user is scrolled up in this session AND
  // output has arrived since — gates the "new output" jump button.
  const [scrollResumeVisible, setScrollResumeVisible] = useState(false);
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
    let cleanupScrollIntents = () => {};
    let keeper: ReturnType<typeof createTerminalScrollKeeper> | null = null;
    let scrollSub: { dispose: () => void } | null = null;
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
      // Terminal data plane through the same-origin /sidecar proxy:
      // the proxy and the main server's own /terminal route apply
      // the same peer rule, so one base serves every origin.
      ws = new WebSocket(
        `${SIDECAR.replace(/^http/, "ws")}/terminal/${encodeURIComponent(sessionId)}`,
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
              // The rebuilt buffer starts at its bottom, so any
              // scroll pin from before the disconnect is stale.
              keeper?.clear();
              term?.reset();
              break;
            case "replay-end":
              report("live");
              // A shell tab must not inherit a TUI's mouse tracking across a
              // reconnect/restart. A running TUI owns the alternate buffer
              // and keeps its own modes; the Mouse control can re-enable.
              if (
                term &&
                term.buffer.active.type === "normal" &&
                isShellCommand(session.command)
              ) {
                resetTerminalMouse(term);
              }
              break;
            case "state":
              if (msg.state === "exited") {
                // Nothing is running in the tab: drop any leftover mouse
                // tracking so the shell prompt does not receive mouse bytes.
                if (term) resetTerminalMouse(term);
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
          // Keeper brackets the write: if this chunk's output
          // snapped a scrolled-up viewport to the bottom, the
          // callback restores the pinned line (see keeper).
          keeper?.beginWrite();
          term.write(bytes, () => keeper?.endWrite());
          callbacksRef.current.onOutput(sessionId);
        }
      };
      ws.onclose = (ev: CloseEvent) => {
        if (pingTimer != null) window.clearInterval(pingTimer);
        pingTimer = null;
        ws = null;
        if (disposed) return;
        if (ev.code === 4403 || ev.code === 4404) {
          // Refused (non-localhost) is final. An unknown session may be a
          // tab still relaunching after a restart, so retry it a few times
          // before calling it gone.
          if (ev.code === 4404 && attempt < MAX_RELAUNCH_ATTEMPTS) {
            attempt += 1;
            report("reconnecting", "Session relaunching…");
            reconnectTimer = window.setTimeout(connect, 400 * attempt);
            return;
          }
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
      const [
        { Terminal },
        { FitAddon },
        { SearchAddon },
        { WebglAddon },
      ] = await Promise.all([
        import("@xterm/xterm"),
        import("@xterm/addon-fit"),
        import("@xterm/addon-search"),
        import("@xterm/addon-webgl"),
        import("@xterm/xterm/css/xterm.css"),
      ]);
      if (disposed) return;
      // A fine pointer is a desktop mouse/trackpad: keep xterm's
      // stock scroll behavior there. The scroll keeper exists for
      // the touch path, whose gestures xterm doesn't own.
      const finePointer =
        window.matchMedia?.("(pointer: fine)").matches ?? false;
      term = new Terminal({
        cursorBlink: true,
        allowProposedApi: true,
        fontSize: fontSizeRef.current,
        lineHeight: 1.15,
        fontFamily:
          "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
        scrollback: 5000,
        // Touch: follow-output is the scroll keeper's job, not
        // xterm's (any typed key while scrolled up would yank the
        // viewport to the bottom). Desktop keeps xterm's default.
        scrollOnUserInput: !finePointer,
        theme: {
          background: "#050807",
          foreground: "#d7f5df",
          cursor: "#3dff73",
          cursorAccent: "#050807",
          selectionBackground: "rgba(61,255,115,0.28)",
          scrollbarSliderBackground: "rgba(61,255,115,0.35)",
          scrollbarSliderHoverBackground: "rgba(61,255,115,0.5)",
          scrollbarSliderActiveBackground: "rgba(61,255,115,0.65)",
        },
      });
      const fit = new FitAddon();
      term.loadAddon(fit);
      searchAddon = new SearchAddon();
      term.loadAddon(searchAddon);
      searchAddon.onDidChangeResults((e) => {
        callbacksRef.current.onSearchResults(sessionId, e.resultIndex, e.resultCount);
      });
      // OSC 52: the clipboard escape a TUI emits (opencode's /copy).
      // Relay the exact text to the Clip dropdown instead of the
      // browser clipboard, which insecure contexts block.
      term.parser.registerOscHandler(52, (data) => {
        const semi = data.indexOf(";");
        if (semi < 0) return true;
        const payload = data.slice(semi + 1);
        if (!payload || payload === "?") return true;
        try {
          const bytes = Uint8Array.from(atob(payload), (c) => c.charCodeAt(0));
          const text = new TextDecoder().decode(bytes);
          if (text) callbacksRef.current.onTerminalClipboard(sessionId, text);
        } catch {}
        return true;
      });
      term.open(container);
      termRef.current = term;
      if (term.textarea) {
        // In Termux mode a tap is allowed to reach xterm for
        // scrolling and selection, but must not summon the phone
        // keyboard. The explicit ⌨ key temporarily changes this
        // back to "text".
        term.textarea.inputMode = termuxModeRef.current ? "none" : "";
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
      // GPU rendering: the DOM renderer chokes on the full-frame
      // repaints a TUI like OpenCode emits. Falls back silently to
      // the DOM renderer when WebGL is unavailable or the context
      // is lost (many mounted tabs can exhaust contexts).
      try {
        const webgl = new WebglAddon();
        webgl.onContextLoss(() => webgl.dispose());
        term.loadAddon(webgl);
      } catch {
        // No WebGL here: keep the DOM renderer.
      }
      // Scroll keeper (touch only): while the user has scrolled up
      // reading scrollback, fresh output must not pull the viewport
      // back to the bottom. It pins from xterm's scroll events,
      // hears gestures synchronously (capture listeners below,
      // before xterm's own handlers run), and restores the pinned
      // line after any write that snapped it down. The "new output"
      // jump button it drives lives in the JSX below.
      if (!finePointer) {
        keeper = createTerminalScrollKeeper({
          viewport: () => term
            ? {
                viewportY: term.buffer.active.viewportY,
                baseY: term.buffer.active.baseY,
                alternate: term.buffer.active.type === "alternate",
              }
            : { viewportY: 0, baseY: 0 },
          scrollToLine: (line) => term?.scrollToLine(line),
          scrollToBottom: () => term?.scrollToBottom(),
          onStateChange: (s) => {
            const visible = s.pinned && s.newOutput;
            setScrollResumeVisible((v) => (v === visible ? v : visible));
          },
        });
        keeperRef.current = keeper;
        scrollSub = term.onScroll(() => keeper?.handleScroll());
      }
      const screenEl = container.querySelector<HTMLElement>(".xterm-screen");
      const onWheel = (ev: WheelEvent) => {
        if (!keeper || !term) return;
        const cellHeight = screenEl
          ? screenEl.getBoundingClientRect().height / Math.max(1, term.rows)
          : 0;
        const lines = ev.deltaMode === 1 ? ev.deltaY
          : ev.deltaMode === 2 ? ev.deltaY * term.rows
          : cellHeight > 0 ? ev.deltaY / cellHeight : 0;
        if (lines < 0) keeper.scrollUpIntent(-lines);
        else if (lines > 0) keeper.scrollDownIntent();
      };
      const onKey = (ev: KeyboardEvent) => {
        if (!keeper || !term) return;
        if (ev.key === "PageUp") keeper.scrollUpIntent(term.rows - 1);
        else if (ev.key === "PageDown" || ev.key === "End") keeper.scrollDownIntent();
      };
      // Scrollbar-slider drags: xterm's own drag handling is
      // async through its scrollable element, so mirror the
      // slider's position into a pin intent as it moves.
      let dragSlider: HTMLElement | null = null;
      const onPointerDown = (ev: PointerEvent) => {
        const t = ev.target as HTMLElement | null;
        const slider = t?.closest?.(".xterm-scrollable-element .slider") as HTMLElement | null;
        dragSlider = slider && container.contains(slider) ? slider : null;
      };
      const onPointerMove = () => {
        if (!keeper || !dragSlider || !term) return;
        const track = dragSlider.parentElement;
        if (!track) return;
        const tr = track.getBoundingClientRect();
        const sr = dragSlider.getBoundingClientRect();
        const frac = Math.max(0, Math.min(1,
          (sr.top - tr.top) / Math.max(1, tr.height - sr.height)));
        const { viewportY, baseY } = term.buffer.active;
        const targetY = Math.round(frac * baseY);
        if (targetY < viewportY) keeper.scrollUpIntent(viewportY - targetY);
        else if (targetY > viewportY) keeper.scrollDownIntent();
      };
      const onPointerUp = () => { dragSlider = null; };
      if (keeper) {
        container.addEventListener("wheel", onWheel, { capture: true, passive: true });
        container.addEventListener("keydown", onKey, true);
        container.addEventListener("pointerdown", onPointerDown, true);
        container.addEventListener("pointermove", onPointerMove, true);
        container.addEventListener("pointerup", onPointerUp, true);
        container.addEventListener("pointercancel", onPointerUp, true);
        cleanupScrollIntents = () => {
          container.removeEventListener("wheel", onWheel, true);
          container.removeEventListener("keydown", onKey, true);
          container.removeEventListener("pointerdown", onPointerDown, true);
          container.removeEventListener("pointermove", onPointerMove, true);
          container.removeEventListener("pointerup", onPointerUp, true);
          container.removeEventListener("pointercancel", onPointerUp, true);
        };
      }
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
      // Desktop clipboard: Ctrl+Shift+C copies the selection and
      // Ctrl+Shift+V pastes (plain Ctrl+C stays SIGINT). The phone
      // key rows keep their own COPY key; this is the keyboard's
      // standard pair. Middle-click paste is left to the browser's
      // native primary-selection handling on Linux.
      term.attachCustomKeyEventHandler((ev) => {
        if (ev.type !== "keydown" || !ev.ctrlKey || !ev.shiftKey) return true;
        if (ev.code === "KeyC") {
          // Swallow the browser's own copy too: xterm's selection,
          // not the DOM selection, is what should land on the clipboard.
          ev.preventDefault();
          const selection = term?.getSelection() ?? "";
          if (selection) void navigator.clipboard?.writeText(selection).catch(() => {});
          return false;
        }
        if (ev.code === "KeyV") {
          // Without preventDefault the browser's native paste action
          // also runs, and the text lands in the shell twice.
          ev.preventDefault();
          void navigator.clipboard
            ?.readText()
            .then((text) => {
              if (text) term?.paste(text);
            })
            .catch(() => {});
          return false;
        }
        return true;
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
          // The reset already scrolled to the bottom: drop any
          // scroll pin so the next write doesn't restore it.
          keeper?.clear();
        },
        size: () => (term ? { cols: term.cols, rows: term.rows } : null),
        applicationCursorKeys: () =>
          term?.modes.applicationCursorKeysMode ?? false,
        setFontSize: (px) => {
          if (!term) return;
          term.options.fontSize = px;
          doFit();
        },
        getSelection: () => term?.getSelection() ?? "",
        getBufferTail: () => (term ? lastResponseFromBuffer(term) : ""),
        findNext: (q) => searchAddon?.findNext(q) ?? false,
        findPrevious: (q) => searchAddon?.findPrevious(q) ?? false,
        clearSearch: () => searchAddon?.clearDecorations(),
      });
      cleanupTouch = bindTerminalTouchInput(
        container, term, () => selectionModeRef.current,
        (lines) => {
          if (!keeper) return;
          if (lines < 0) keeper.scrollUpIntent(-lines);
          else if (lines > 0) keeper.scrollDownIntent();
        },
      );
      resizeObserver = new ResizeObserver(() => doFit());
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
      try {
        ws?.close();
      } catch {
        // already closed
      }
      cleanupTouch();
      cleanupScrollIntents();
      try {
        scrollSub?.dispose();
      } catch {
        // already torn down with the terminal
      }
      keeper?.dispose();
      if (keeperRef.current === keeper) keeperRef.current = null;
      keeper = null;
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
  // (rotation, keyboard) — refit and tell the PTY.
  useEffect(() => {
    if (!active) {
      termRef.current?.blur();
      return;
    }
    const raf = requestAnimationFrame(() => {
      fitRef.current?.();
      // Desktop has a physical keyboard: a tab switch should
      // leave the terminal ready to type. A phone keeps its
      // keyboard down until the user asks for it.
      if (window.matchMedia?.("(pointer: fine)").matches) {
        termRef.current?.focus();
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [active]);

  return (
    <>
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
      {active && scrollResumeVisible && (
        <button
          type="button"
          aria-label="Jump to latest terminal output"
          onClick={() => keeperRef.current?.jumpToBottom()}
          className="absolute bottom-2 right-3 z-[6] rounded-full border border-[var(--accent-dim)] bg-[rgba(5,8,7,0.92)] px-3 py-1.5 font-mono text-xs font-bold text-[var(--accent)] shadow-[0_2px_10px_rgba(0,0,0,0.5)]"
        >
          ↓ new output
        </button>
      )}
    </>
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
  onShow,
  onActivity,
  overlaySlots,
  focusRequest,
  clipboardAllowed,
  fullscreen,
  termuxMode,
}: {
  open: boolean;
  onPutAway: () => void;
  /** Show the window again (the terminal.show command): the host's
   *  open seam. Optional — the detached page is always open. */
  onShow?: () => void;
  /** Output/exited landed while the window was away: one call per
   *  session per burst (never per output chunk), with the tab's title
   *  and what happened. The chip also wears an activity dot. */
  onActivity: (id: string, title: string, what: "output" | "exited") => void;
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
  // The last-response clipboard: the dropdown under the keys holds the
  // terminal's last response block, grabbed from the buffer on open and
  // auto-selected so it copies in one tap (works on insecure LAN http,
  // where the async clipboard is blocked).
  const [clipOpen, setClipOpen] = useState(false);
  const [clipText, setClipText] = useState("");
  // Where the text came from: the TUI's own /copy (OSC 52) or the
  // buffer tail grabbed by the chip.
  const [clipSource, setClipSource] = useState<"copy" | "tail">("tail");
  // A /copy landed while the dropdown was closed: hold it (dot on the
  // chip) instead of opening over the terminal.
  const [clipPending, setClipPending] = useState(false);
  // Bumped on every new clip text: selects the text AFTER React commits
  // it (a setTimeout select could run against the old value).
  const [clipNonce, setClipNonce] = useState(0);
  const clipRef = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    if (!clipOpen) return;
    const ta = clipRef.current;
    if (!ta) return;
    ta.focus();
    ta.select();
  }, [clipOpen, clipNonce]);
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
      const saved =
        window.localStorage.getItem("interface-robot.terminal-cwd") ?? "";
      return TERMINAL_CWD_PRESETS.has(saved) ? saved : "";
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
  // Every terminal tab shares one viewport, so any mounted handle's fitted
  // grid is the size a new tab will be shown at. Passing it at open time
  // spawns the PTY at that size; the first prompt then never has to reflow
  // and redraw after the client's initial resize (the duplicate-prompt look).
  // The last fitted size survives closing every tab.
  const lastFittedSizeRef = useRef<{ cols: number; rows: number } | null>(null);
  const fittedSize = (): { cols?: number; rows?: number } => {
    const active = activeSession
      ? handlesRef.current.get(activeSession.id)
      : undefined;
    const size =
      active?.size() ?? [...handlesRef.current.values()][0]?.size() ?? null;
    if (size) lastFittedSizeRef.current = size;
    const s = size ?? lastFittedSizeRef.current;
    return s ? { cols: s.cols, rows: s.rows } : {};
  };
  // The latest sessions for title lookup inside callbacks.
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  // Per-session terminal observations: one announcement per burst, the
  // burst ending after TERMINAL_ACTIVITY_QUIET_MS without output, and one
  // exit announcement per session life (see terminal-activity.ts).
  const onActivityRef = useRef(onActivity);
  onActivityRef.current = onActivity;
  const announcerRef = useRef<TerminalActivityAnnouncer | null>(null);
  announcerRef.current ??= new TerminalActivityAnnouncer(
    TERMINAL_ACTIVITY_QUIET_MS,
    (id, what) => {
      if (openRef.current) return; // the window is up: the user sees it
      const title =
        sessionsRef.current.find((s) => s.id === id)?.title ?? "terminal";
      onActivityRef.current(id, title, what);
    },
  );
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
      cols?: number;
      rows?: number;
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
  // the user closes every tab, the empty state (with presets)
  // is his to refill.
  useEffect(() => {
    if (!open || autoOpenedRef.current) return;
    if (!sessionsQuery.isSuccess) return;
    autoOpenedRef.current = true;
    if (sessions.length === 0)
      openMutateRef.current({ cwd: newSessionCwd || undefined, ...fittedSize() });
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
      if (id !== activeIdRef.current) {
        setTabActivity((prev) =>
          prev[id] ? prev : { ...prev, [id]: true },
        );
      }
      // One observation per burst, not per output chunk.
      announcerRef.current?.output(id);
    },
    [],
  );
  const handleStatus = useCallback(
    (id: string, status: SessionConn, detail?: string) => {
      setConn((prev) =>
        prev[id]?.status === status && prev[id]?.detail === detail
          ? prev
          : { ...prev, [id]: { status, detail } },
      );
      announcerRef.current?.status(id, status);
    },
    [],
  );
  useEffect(
    () => () => {
      announcerRef.current?.dispose();
      announcerRef.current = null;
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

  // Show text in the Clip dropdown, selected and ready to copy.
  const putClip = (text: string, source: "copy" | "tail") => {
    setClipText(text);
    setClipSource(source);
    setClipPending(false);
    setClipOpen(true);
    setClipNonce((n) => n + 1);
  };
  // A TUI copied something (OSC 52): never open over the terminal on
  // its own. Closed: hold it pending (a dot on the chip). Open: keep
  // the box current, unless the user is editing it.
  const captureClip = (text: string) => {
    if (clipOpen) {
      if (document.activeElement === clipRef.current) return;
      setClipText(text);
      setClipSource("copy");
      setClipNonce((n) => n + 1);
      return;
    }
    setClipText(text);
    setClipSource("copy");
    setClipPending(true);
  };
  // Grab the terminal's last response block into the Clip dropdown.
  const grabBufferTail = () => {
    const text = activeSession
      ? (handlesRef.current.get(activeSession.id)?.getBufferTail() ?? "")
      : "";
    putClip(text, "tail");
    return text;
  };
  const toggleClip = () => {
    if (clipOpen) {
      setClipOpen(false);
      return;
    }
    // A pending /copy is the exact text: show it, don't overwrite it
    // with the heuristic tail.
    if (clipPending) {
      setClipPending(false);
      setClipOpen(true);
      setClipNonce((n) => n + 1);
      return;
    }
    grabBufferTail();
  };

  // Copy the last response block (the dropdown's text), with the same
  // insecure-context fallback as the terminal selection copy above.
  const copyLastResponse = async () => {
    const text = clipText;
    if (!text) {
      setErrorLine("No agent response yet — ask something first.");
      return;
    }
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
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
      setErrorLine("Copy failed in this browser context — select the text in the box and long-press to copy.");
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

  const keysLive = !!host?.available && activeConn === "live";
  const stateDot = (s: TerminalSession): string => {
    const c = conn[s.id]?.status;
    if (!host?.available) return "var(--dim)";
    if (c === "live") return "var(--accent)";
    if (c === "exited" || c === "unavailable" || c === "error")
      return "var(--danger)";
    return "var(--pin)";
  };

  // ---- The command table's dispatch ----
  // Every button/key in this window runs through runTerminalCommand, by a
  // stable id from terminal-commands.ts. The window also listens for
  // interface-robot:terminal-command events ({command: id}) so the orb,
  // voice, or the ask bar can invoke a window command by id.
  // One handler per registry id: TerminalCommandId derives from
  // TERMINAL_COMMANDS, so adding a registry row without a handler here is
  // a compile error, not a silent no-op behind the meta gate (the dock shape).
  const terminalCommandHandlers: Record<TerminalCommandId, () => void> = {
    "terminal.search": () => {
      if (searchOpen) closeSearch();
      else setSearchOpen(true);
    },
    "terminal.fontSmaller": () =>
      setFontSize((px) => Math.max(10, px - 1)),
    "terminal.fontLarger": () =>
      setFontSize((px) => Math.min(20, px + 1)),
    "terminal.reset": () => resetControls(),
    "terminal.show": () => onShow?.(),
    "terminal.putAway": () => onPutAway(),
    "terminal.keyboard": () => toggleKeyboard(),
    "terminal.enter": () => sendKey("\r"),
    "terminal.esc": () => sendKey("\x1b"),
    "terminal.tab": () => sendKey("\t"),
    "terminal.ctrl": () => toggleCtrl(),
    "terminal.copy": () => void copySelection(),
    "terminal.clip": () => toggleClip(),
    "terminal.preview": () =>
      window.dispatchEvent(
        new CustomEvent(PREVIEW_COMMAND_EVENT, {
          detail: { command: "preview.terminal.open" },
        }),
      ),
    "terminal.left": () => sendArrow("D"),
    "terminal.up": () => sendArrow("A"),
    "terminal.down": () => sendArrow("B"),
    "terminal.right": () => sendArrow("C"),
    "terminal.openShell": () =>
      openMutation.mutate({
        cwd: newSessionCwd || undefined,
        ...fittedSize(),
      }),
    "terminal.openOpenCode": () =>
      openMutation.mutate({
        title: "OpenCode",
        command: "opencode",
        cwd: newSessionCwd || undefined,
        ...fittedSize(),
      }),
    "terminal.openAgent": () =>
      openMutation.mutate({
        owner: "agent",
        cwd: newSessionCwd || undefined,
        ...fittedSize(),
      }),
  };
  const runTerminalCommand = (id: TerminalCommandId) => {
    terminalCommandHandlers[id]();
  };
  const runTerminalCommandRef = useRef(runTerminalCommand);
  runTerminalCommandRef.current = runTerminalCommand;
  useEffect(() => {
    const onCommand = (event: Event) => {
      const detail = (event as CustomEvent<{ command?: unknown }>).detail;
      if (typeof detail?.command !== "string") return;
      if (!terminalCommandMeta(detail.command)) return;
      runTerminalCommandRef.current(detail.command as TerminalCommandId);
    };
    window.addEventListener(TERMINAL_COMMAND_EVENT, onCommand);
    return () => window.removeEventListener(TERMINAL_COMMAND_EVENT, onCommand);
  }, []);

  const presetButton = (label: string) => {
    const commandId: TerminalCommandId =
      label === "OpenCode"
        ? "terminal.openOpenCode"
        : label === "Agent"
          ? "terminal.openAgent"
          : "terminal.openShell";
    return (
    <button
      key={label}
      type="button"
      aria-label={`Open a ${label} terminal session`}
      disabled={openMutation.isPending}
      onClick={() => runTerminalCommand(commandId)}
      className="rounded-full border border-[var(--border)] bg-[var(--surface-raised)] px-3 py-1.5 font-mono text-xs font-bold text-[var(--text)] disabled:opacity-60"
    >
      + {label}
    </button>
    );
  };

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
            : "absolute inset-x-2 bottom-14 top-12 z-[35] flex flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[rgba(5,8,7,0.97)] shadow-[0_18px_50px_rgba(0,0,0,0.6)] backdrop-blur-sm sm:inset-x-6 md:left-1/2 md:right-auto md:top-16 md:w-[min(880px,94vw)] md:-translate-x-1/2"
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
          onClick={() => runTerminalCommand("terminal.search")}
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
        </select>
        <button
          type="button"
          aria-label="Decrease terminal font size"
          disabled={fontSize <= 10}
          onClick={() => runTerminalCommand("terminal.fontSmaller")}
          className="h-9 w-9 shrink-0 rounded-full border border-[var(--border)] bg-[var(--bg)] font-mono text-xs font-bold text-[var(--dim)] disabled:opacity-45"
        >
          A−
        </button>
        <button
          type="button"
          aria-label="Increase terminal font size"
          disabled={fontSize >= 20}
          onClick={() => runTerminalCommand("terminal.fontLarger")}
          className="h-9 w-9 shrink-0 rounded-full border border-[var(--border)] bg-[var(--bg)] font-mono text-sm font-bold text-[var(--dim)] disabled:opacity-45"
        >
          A+
        </button>
        {/* Desktop recovery: the phone key row that carries Mouse /
            Reset is hidden at md+, so keep just those two here. */}
        <button
          type="button"
          aria-label="Reset terminal controls"
          title="Reset controls (selection, scroll, keyboard hint)"
          disabled={!keysLive}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => runTerminalCommand("terminal.reset")}
          className="hidden h-9 shrink-0 items-center rounded-full border border-[var(--border)] bg-[var(--bg)] px-2.5 font-mono text-[11px] font-bold text-[var(--dim)] disabled:opacity-45 md:inline-flex"
        >
          Reset
        </button>
        <button
          type="button"
          aria-label="Show terminal preview beside the orb"
          title="Preview beside the orb"
          onClick={() => runTerminalCommand("terminal.preview")}
          className="h-9 w-9 shrink-0 rounded-full border border-[var(--border)] bg-[var(--bg)] font-mono text-base text-[var(--dim)]"
        >
          👁
        </button>
        <button
          type="button"
          aria-label={
            host?.available
              ? "Put terminal away — sessions keep running"
              : "Put terminal away — tabs stay remembered on the server"
          }
          onClick={() => runTerminalCommand("terminal.putAway")}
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
            openMutation.mutate({ cwd: newSessionCwd || undefined, ...fittedSize() })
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
              onTerminalClipboard={(_id, text) => captureClip(text)}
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
                  {presetButton("Shell")}
                  {presetButton("OpenCode")}
                  {presetButton("Agent")}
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
                  {presetButton("Shell")}
                  {presetButton("OpenCode")}
                  {presetButton("Agent")}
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

      {/* Last-response clipboard: the latest agent answer (captured in
          use-chat.ts) in a dropdown that refreshes on every response.
          The text is selected on open, so copying works even where the
          clipboard API is blocked (insecure LAN http). */}
      {clipOpen && (
        <div className="border-t border-[var(--border)] bg-[var(--surface)]">
          <div className="flex items-center gap-2 px-2 pt-1.5">
            <span className="font-mono text-[11px] font-bold text-[var(--accent)]">
              LAST RESPONSE
            </span>
            <span className="min-w-0 flex-1 truncate text-[10px] text-[var(--dim)]">
              {clipSource === "copy" ? "from /copy · editable" : "terminal tail · editable"}
            </span>
            <button
              type="button"
              aria-label="Grab the terminal tail again"
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => grabBufferTail()}
              className="rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1 font-mono text-[11px] font-bold text-[var(--text)]"
            >
              ↻
            </button>
            <button
              type="button"
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => void copyLastResponse()}
              className="rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1 font-mono text-[11px] font-bold text-[var(--text)]"
            >
              {copied ? "Copied" : "Copy"}
            </button>
            <button
              type="button"
              aria-label="Close the last-response clipboard"
              onClick={() => setClipOpen(false)}
              className="px-1 font-mono text-sm font-bold text-[var(--dim)]"
            >
              ×
            </button>
          </div>
          <textarea
            ref={clipRef}
            value={clipText}
            onChange={(e) => setClipText(e.target.value)}
            placeholder="No terminal output yet."
            aria-label="Last terminal response"
            onFocus={(e) => e.currentTarget.select()}
            className="mx-2 mb-2 mt-1.5 h-28 w-[calc(100%-1rem)] resize-none rounded-lg border border-[var(--border)] bg-black p-2 font-mono text-xs text-[var(--text)] outline-none focus:border-[var(--accent)]"
          />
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
          Replaces the standard phone key row below in this mode.
          Hidden on wide/desktop screens (md:hidden) — a physical
          keyboard needs none of it; phone widths keep the row. */}
      {termuxMode && (
        <div
          role="group"
          aria-label="Termux extra keys"
          className="flex items-center gap-1.5 overflow-x-auto border-t border-neutral-800 bg-black px-2 py-1.5 [scrollbar-width:none] md:hidden"
        >
          {(
            [
              {
                label: "⌨",
                aria: "Toggle phone keyboard",
                act: () => runTerminalCommand("terminal.keyboard"),
              },
              { label: "RESET", aria: "Reset terminal controls", act: () => runTerminalCommand("terminal.reset") },
              { label: "ENTER", aria: "Send Enter", act: () => runTerminalCommand("terminal.enter") },
              { label: "COPY", aria: "Copy selected terminal text", act: () => runTerminalCommand("terminal.copy") },
              { label: "ESC", aria: "Send Escape", act: () => runTerminalCommand("terminal.esc") },
              { label: "TAB", aria: "Send Tab", act: () => runTerminalCommand("terminal.tab") },
              {
                label: "CTRL",
                aria: "Sticky Control",
                act: () => runTerminalCommand("terminal.ctrl"),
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
              { label: "↑", aria: "Send Up arrow", act: () => runTerminalCommand("terminal.up") },
              { label: "END", aria: "Send End", act: () => sendHomeEnd("F") },
              { label: "PGUP", aria: "Send Page Up", act: () => sendKey("\x1b[5~") },
              { label: "↓", aria: "Send Down arrow", act: () => runTerminalCommand("terminal.down") },
              { label: "PGDN", aria: "Send Page Down", act: () => sendKey("\x1b[6~") },
              { label: "←", aria: "Send Left arrow", act: () => runTerminalCommand("terminal.left") },
              { label: "→", aria: "Send Right arrow", act: () => runTerminalCommand("terminal.right") },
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
              disabled={!keysLive}
              // Preserve focus, but activate only on click: starting a
              // horizontal swipe over ESC must not send ESC to the TUI.
              onPointerDown={(e) => e.preventDefault()}
              onClick={k.act}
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
          the row's place is learned before it can be used.
          Hidden on wide/desktop screens (md:hidden); phone
          widths keep it. */}
      <div
        role="group"
        aria-label="Terminal keys"
        className="flex items-center gap-1.5 overflow-x-auto border-t border-[var(--border)] bg-[var(--surface)] px-2 py-2 md:hidden"
        style={termuxMode ? { display: "none" } : undefined}
      >
        {(
          [
            { label: "⌨", aria: "Toggle phone keyboard", id: "terminal.keyboard" },
            { label: "Reset", aria: "Reset terminal controls", id: "terminal.reset" },
            { label: "Enter", aria: "Send Enter key", id: "terminal.enter" },
            { label: "Esc", aria: "Send Escape key", id: "terminal.esc" },
            { label: "Tab", aria: "Send Tab key", id: "terminal.tab" },
          ] as const
        ).map((k) => (
          <button
            key={k.label}
            type="button"
            aria-label={k.aria}
            disabled={!keysLive}
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => runTerminalCommand(k.id)}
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
          onClick={() => runTerminalCommand("terminal.ctrl")}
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
          onClick={() => runTerminalCommand("terminal.copy")}
          className="h-9 min-w-11 shrink-0 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 font-mono text-xs font-bold text-[var(--text)] disabled:opacity-45"
        >
          {copied ? "Copied" : "Copy"}
        </button>
        <button
          type="button"
          aria-label="Last response clipboard"
          aria-expanded={clipOpen}
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => runTerminalCommand("terminal.clip")}
          className={`h-9 min-w-11 shrink-0 rounded-lg border px-2 font-mono text-xs font-bold ${
            clipOpen
              ? "border-[var(--accent)] bg-[var(--accent-dim)] text-[var(--text)]"
              : "border-[var(--border)] bg-[var(--bg)] text-[var(--text)]"
          }`}
        >
          Clip
          {clipPending && (
            <span
              aria-hidden
              className="ml-1 inline-block h-1.5 w-1.5 rounded-full bg-[var(--accent)] align-middle"
            />
          )}
        </button>
        <span aria-hidden className="flex-1" />
        {(
          [
            { label: "←", aria: "Send left arrow key", id: "terminal.left" },
            { label: "↑", aria: "Send up arrow key", id: "terminal.up" },
            { label: "↓", aria: "Send down arrow key", id: "terminal.down" },
            { label: "→", aria: "Send right arrow key", id: "terminal.right" },
          ] as const
        ).map((k) => (
          <button
            key={k.aria}
            type="button"
            aria-label={k.aria}
            disabled={!keysLive}
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => runTerminalCommand(k.id)}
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
// fixed under the dock chip's mid-left home. The top badge counts
// remembered/live sessions — that count alone says how many tabs
// are open (the only dot on the chip).
export function TerminalChip({
  open,
  detached = false,
  sessionCount,
  activity,
  onToggle,
  onLongPress,
  spot,
  dragging,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  wasDragClick,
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
  /** Saved stage spot (center, % of stage) once the user has dragged
   *  the chip; null = original fixed home. The drag handlers come
   *  from the App's movable-chip system (dock/camera/chat/terminal);
   *  a real drag cancels the long-press above. */
  spot?: { x: number; y: number } | null;
  dragging?: boolean;
  onPointerDown?: (e: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerMove?: (e: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerUp?: (e: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerCancel?: (e: ReactPointerEvent<HTMLButtonElement>) => void;
  /** True once when this click is the tail of a chip drag. */
  wasDragClick?: () => boolean;
}) {
  const lpTimerRef = useRef<number | null>(null);
  const lpFiredRef = useRef(false);
  const lpDownRef = useRef<{ x: number; y: number } | null>(null);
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
            ? "Open terminal — new output while it was away"
            : "Open terminal"
          : open
            ? "Put the terminal window away"
            : activity
              ? "Open the terminal window — new output while it was away"
              : "Open the terminal window"
      }
      aria-expanded={detached ? undefined : open}
      title={
        detached
          ? "Tap: terminal in this tab · Long-press: Termux mode · Drag to move"
          : undefined
      }
      onPointerDown={(e) => {
        e.stopPropagation();
        onPointerDown?.(e);
        lpDownRef.current = { x: e.clientX, y: e.clientY };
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
      onPointerMove={(e) => {
        onPointerMove?.(e);
        const d = lpDownRef.current;
        if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6) clearLp();
      }}
      onPointerUp={(e) => {
        onPointerUp?.(e);
        lpDownRef.current = null;
        clearLp();
      }}
      onPointerLeave={clearLp}
      onPointerCancel={(e) => {
        onPointerCancel?.(e);
        lpDownRef.current = null;
        clearLp();
      }}
      onClick={() => {
        lpDownRef.current = null;
        if (wasDragClick?.()) return; // A drag just ended, not a tap.
        if (lpFiredRef.current) {
          lpFiredRef.current = false;
          return;
        }
        onToggle();
      }}
      className={`absolute z-[36] flex h-10 w-10 touch-none select-none items-center justify-center rounded-full border bg-[var(--surface)]/90 shadow-lg backdrop-blur-sm ${
        spot
          ? "-translate-x-1/2 -translate-y-1/2"
          : "left-3 top-[calc(50%+3.5rem)] -translate-y-1/2"
      } ${dragging ? "cursor-grabbing" : "cursor-grab"} ${
        open || (detached && activity)
          ? "border-[var(--accent)]"
          : "border-[var(--border)]"
      }`}
      style={spot ? { left: `${spot.x}%`, top: `${spot.y}%` } : undefined}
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
    </button>
  );
}
