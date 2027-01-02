// Mobile input for xterm 6. Its mouse protocol listens to mouse events,
// not touch/click events, and its viewport has no touch-scroll handler.
// Own each screen gesture once: tap -> mouse down/up, swipe -> scroll,
// clipboard long-press -> selection. xterm still owns protocol encoding.
import type { Terminal } from "@xterm/xterm";

export type TerminalPoint = { x: number; y: number };
export type TerminalMetrics = {
  left: number;
  top: number;
  width: number;
  height: number;
  cols: number;
  rows: number;
  viewportY: number;
};

export function terminalCellAt(point: TerminalPoint, grid: TerminalMetrics) {
  if (grid.width <= 0 || grid.height <= 0 || grid.cols < 1 || grid.rows < 1) {
    return null;
  }
  return {
    col: Math.max(0, Math.min(grid.cols - 1,
      Math.floor((point.x - grid.left) / grid.width * grid.cols))),
    row: grid.viewportY + Math.max(0, Math.min(grid.rows - 1,
      Math.floor((point.y - grid.top) / grid.height * grid.rows))),
  };
}

type TouchPorts = {
  metrics: () => TerminalMetrics;
  selectionEnabled: () => boolean;
  tap: (point: TerminalPoint) => void;
  scroll: (point: TerminalPoint, lines: number) => void;
  select: (col: number, row: number, length: number) => void;
  // Injectable clock keeps gesture regression tests independent of a browser.
  after: (ms: number, callback: () => void) => () => void;
};

export function createTerminalTouchController(ports: TouchPorts) {
  let gesture: {
    origin: TerminalPoint;
    lastY: number;
    grid: TerminalMetrics;
    mode: "tap" | "scroll" | "select";
    cancelHold?: () => void;
  } | null = null;

  const cancel = () => {
    gesture?.cancelHold?.();
    gesture = null;
  };
  const select = (point: TerminalPoint) => {
    if (!gesture) return;
    const start = terminalCellAt(gesture.origin, gesture.grid);
    const end = terminalCellAt(point, gesture.grid);
    if (!start || !end) return;
    const a = start.row * gesture.grid.cols + start.col;
    const b = end.row * gesture.grid.cols + end.col;
    const from = a <= b ? start : end;
    ports.select(from.col, from.row, Math.abs(b - a) + 1);
  };
  const move = (point: TerminalPoint) => {
    const current = gesture;
    if (!current) return;
    if (current.mode === "select") {
      select(point);
      return;
    }
    if (Math.hypot(point.x - current.origin.x, point.y - current.origin.y) > 10) {
      current.cancelHold?.();
      current.mode = "scroll";
    }
    if (current.mode !== "scroll") return;
    const cellHeight = Math.max(1, current.grid.height / current.grid.rows);
    const lines = Math.max(-24, Math.min(24,
      Math.trunc((current.lastY - point.y) / cellHeight)));
    if (!lines) return;
    current.lastY -= lines * cellHeight;
    ports.scroll(point, lines);
  };

  return {
    start(point: TerminalPoint) {
      cancel();
      const grid = { ...ports.metrics() };
      // Padding is not a terminal cell and must not activate an edge button.
      if (point.x < grid.left || point.x >= grid.left + grid.width ||
          point.y < grid.top || point.y >= grid.top + grid.height ||
          !terminalCellAt(point, grid)) return;
      const current = gesture = {
        origin: point, lastY: point.y, grid, mode: "tap",
      } as NonNullable<typeof gesture>;
      if (ports.selectionEnabled()) {
        current.cancelHold = ports.after(350, () => {
          if (gesture !== current || current.mode !== "tap" ||
              !ports.selectionEnabled()) return;
          current.mode = "select";
          select(current.origin);
        });
      }
    },
    move,
    end(point: TerminalPoint) {
      move(point);
      const current = gesture;
      cancel();
      if (current?.mode === "tap") ports.tap(point);
    },
    cancel,
  };
}

/** Both edges are required: TUIs commonly activate buttons on release. */
export function dispatchTerminalTap(
  point: TerminalPoint,
  dispatch: (type: string, init: MouseEventInit) => void,
) {
  const init = {
    bubbles: true, cancelable: true, clientX: point.x, clientY: point.y,
    button: 0, detail: 1,
  };
  dispatch("mousemove", { ...init, buttons: 0, detail: 0 });
  dispatch("mousedown", { ...init, buttons: 1 });
  dispatch("mouseup", { ...init, buttons: 0 });
}

/** DEFAULT mouse reports contain single-byte coordinates, not UTF-8 text. */
export function terminalBinaryBytes(data: string): Uint8Array {
  return Uint8Array.from(data, (char) => char.charCodeAt(0) & 0xff);
}

export function setTerminalKeyboard(
  term: Pick<Terminal, "textarea" | "focus" | "blur">,
  open: boolean,
) {
  if (!term.textarea) return;
  // Android needs a real focus edge when inputMode was previously "none".
  if (open) term.blur();
  term.textarea.inputMode = open ? "text" : "none";
  if (open) term.focus();
  else term.blur();
}

/** Whether a font-size change should resize its terminal now
 *  or wait for activation. The window fans a font-size change
 *  out to every session handle; resizing a hidden tab fits it
 *  and sends its PTY a SIGWINCH, so the background TUI repaints
 *  for nobody and again on return. Hidden tabs defer: the
 *  pending size lives in the window's font-size state, and the
 *  activation path applies it before its fit — one resize, at
 *  the moment the tab is actually seen. Pure gate so the rule
 *  is unit-testable without a browser. */
export type FontSizeApplication = "resize-now" | "defer-to-activation";

export function fontSizeApplicationFor(active: boolean): FontSizeApplication {
  return active ? "resize-now" : "defer-to-activation";
}

export function terminalNavigationKey(
  key: "A" | "B" | "C" | "D" | "H" | "F",
  application: boolean,
): string {
  return `\x1b${application ? "O" : "["}${key}`;
}

/** Reset local terminal input state without sending anything to the PTY:
 *  clear selection, return to the newest output, suppress or restore the
 *  soft-keyboard hint for the current layout, and refit/resize. Mouse-mode
 *  recovery stays separate (MOUSE) because it must not be enabled blindly
 *  at a shell prompt. */
export function resetTerminalInputState(
  term: Pick<Terminal, "textarea" | "blur" | "focus" | "clearSelection" | "scrollToBottom">,
  termuxMode: boolean,
  refit: () => void,
): void {
  term.clearSelection();
  term.scrollToBottom();
  if (term.textarea) term.textarea.inputMode = termuxMode ? "none" : "";
  term.blur();
  refit();
  if (!termuxMode) term.focus();
}

/** Explicit recovery for an already-running TUI whose startup mouse modes
 *  were lost from an old server's scrollback. Local emulator state only:
 *  never inject a command into the PTY or guess from the window's title. */
export function restoreTerminalMouse(
  term: Pick<Terminal, "modes" | "write">,
): void {
  if (term.modes.mouseTrackingMode === "none") term.write("\x1b[?1000;1006h");
}


export function applyTerminalModifiers(
  data: string,
  modifiers: { ctrl: boolean; alt: boolean },
) {
  const single = Array.from(data).length === 1;
  const ctrlUsed = modifiers.ctrl && single;
  const altUsed = modifiers.alt &&
    (single || /^\x1b(?:O[A-DFH]|\[[0-9;]*[A-DFH~])$/.test(data));
  if (ctrlUsed) {
    const upper = data.toUpperCase();
    if (data === " ") data = "\0";
    else if (data === "?") data = "\x7f";
    else if (/^[@A-Z[\]\\^_]$/.test(upper)) {
      data = String.fromCharCode(upper.charCodeAt(0) & 0x1f);
    }
  }
  return { data: altUsed ? `\x1b${data}` : data, ctrlUsed, altUsed };
}

type TouchTerminal = Pick<Terminal,
  "element" | "textarea" | "cols" | "rows" | "buffer" | "modes" |
  "focus" | "select" | "clearSelection" | "scrollLines"
>;

export function bindTerminalTouchInput(
  container: HTMLElement,
  term: TouchTerminal,
  selectionEnabled: () => boolean,
) {
  const screen = term.element?.querySelector<HTMLElement>(".xterm-screen");
  const view = container.ownerDocument.defaultView;
  if (!screen || !view) return () => {};
  let touchId: number | null = null;
  let suppressMouseUntil = 0;
  const controller = createTerminalTouchController({
    metrics: () => {
      const { left, top, width, height } = screen.getBoundingClientRect();
      return {
        left, top, width, height,
        cols: term.cols, rows: term.rows, viewportY: term.buffer.active.viewportY,
      };
    },
    selectionEnabled,
    tap: (point) => {
      term.clearSelection();
      if (term.modes.mouseTrackingMode === "none") {
        term.focus(); // A shell tap still types; Termux mode uses inputMode=none.
        return;
      }
      // A TUI button is not a text field. Do not raise the keyboard,
      // resize the PTY, and move its buttons before their mouseup arrives.
      if (term.textarea) term.textarea.inputMode = "none";
      dispatchTerminalTap(point, (type, init) =>
        screen.dispatchEvent(new view.MouseEvent(type, { ...init, view })));
    },
    scroll: (point, lines) => {
      if (term.modes.mouseTrackingMode === "none" &&
          term.buffer.active.type === "normal") {
        term.scrollLines(lines);
        return;
      }
      // Let xterm encode application mouse-wheel reports (or its
      // alternate-buffer arrow fallback), never guess the app's protocol.
      for (let i = 0; i < Math.abs(lines); i++) {
        screen.dispatchEvent(new view.WheelEvent("wheel", {
          bubbles: true, cancelable: true, view,
          clientX: point.x, clientY: point.y,
          deltaMode: 1, deltaY: Math.sign(lines),
        }));
      }
    },
    select: (col, row, length) => term.select(col, row, length),
    after: (ms, callback) => {
      const id = view.setTimeout(callback, ms);
      return () => view.clearTimeout(id);
    },
  });
  const own = (event: TouchEvent) => {
    if (event.cancelable) event.preventDefault();
    event.stopPropagation();
    suppressMouseUntil = Date.now() + 800;
  };
  const start = (event: TouchEvent) => {
    if (event.touches.length !== 1) {
      if (touchId !== null) own(event);
      controller.cancel();
      touchId = null;
      return;
    }
    if (!screen.contains(event.target as Node)) return;
    const touch = event.touches[0];
    if (!touch) return;
    own(event); // Suppress the browser's duplicate compatibility mouse click.
    touchId = touch.identifier;
    controller.start({ x: touch.clientX, y: touch.clientY });
  };
  const move = (event: TouchEvent) => {
    if (touchId === null) return;
    own(event);
    const touch = Array.from(event.touches).find((t) => t.identifier === touchId);
    if (touch) controller.move({ x: touch.clientX, y: touch.clientY });
  };
  const end = (event: TouchEvent) => {
    if (touchId === null) return;
    own(event);
    const touch = Array.from(event.changedTouches).find((t) => t.identifier === touchId);
    touchId = null;
    if (touch && event.type !== "touchcancel") {
      controller.end({ x: touch.clientX, y: touch.clientY });
    } else controller.cancel();
  };
  const suppressCompatibilityMouse = (event: MouseEvent) => {
    // Our dispatched mouse pair is intentionally allowed through to xterm.
    if (!event.isTrusted || Date.now() > suppressMouseUntil) return;
    const capabilities = (event as MouseEvent & {
      sourceCapabilities?: { firesTouchEvents: boolean } | null;
    }).sourceCapabilities;
    if (capabilities?.firesTouchEvents === false) return; // A real mouse.
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const options = { capture: true, passive: false };
  container.addEventListener("touchstart", start, options);
  container.addEventListener("touchmove", move, options);
  container.addEventListener("touchend", end, options);
  container.addEventListener("touchcancel", end, options);
  for (const type of ["mousedown", "mouseup", "click", "contextmenu"] as const) {
    container.addEventListener(type, suppressCompatibilityMouse, true);
  }
  return () => {
    controller.cancel();
    container.removeEventListener("touchstart", start, true);
    container.removeEventListener("touchmove", move, true);
    container.removeEventListener("touchend", end, true);
    container.removeEventListener("touchcancel", end, true);
    for (const type of ["mousedown", "mouseup", "click", "contextmenu"] as const) {
      container.removeEventListener(type, suppressCompatibilityMouse, true);
    }
  };
}
