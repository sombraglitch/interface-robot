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
  /** Synchronous notice of each scroll chunk (same sign as
   *  `scroll`), before the scroll itself is applied. */
  scrollIntent?: (lines: number) => void;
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
  /** Keep a gesture inside the terminal: coordinates that left the grid
   *  must never reach the application mouse protocol. */
  const clamped = (
    point: TerminalPoint,
    grid: TerminalMetrics,
  ): TerminalPoint => ({
    x: Math.min(Math.max(point.x, grid.left), grid.left + Math.max(0, grid.width - 1)),
    y: Math.min(Math.max(point.y, grid.top), grid.top + Math.max(0, grid.height - 1)),
  });
  const inside = (point: TerminalPoint, grid: TerminalMetrics): boolean =>
    point.x >= grid.left &&
    point.x < grid.left + grid.width &&
    point.y >= grid.top &&
    point.y < grid.top + grid.height;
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
      // The layout can change mid-gesture (rotation, keyboard, output):
      // map the finger against the current geometry and grid size, but
      // keep the scrollback position the gesture started on.
      const now = ports.metrics();
      current.grid = {
        ...current.grid,
        left: now.left,
        top: now.top,
        width: now.width,
        height: now.height,
        cols: now.cols,
        rows: now.rows,
      };
      select(point);
      return;
    }
    if (Math.hypot(point.x - current.origin.x, point.y - current.origin.y) > 10) {
      current.cancelHold?.();
      current.mode = "scroll";
    }
    if (current.mode !== "scroll") return;
    const bounded = clamped(point, current.grid);
    const cellHeight = Math.max(1, current.grid.height / current.grid.rows);
    const lines = Math.max(-24, Math.min(24,
      Math.trunc((current.lastY - bounded.y) / cellHeight)));
    if (!lines) return;
    current.lastY -= lines * cellHeight;
    ports.scrollIntent?.(lines);
    ports.scroll(bounded, lines);
  };

  return {
    start(point: TerminalPoint) {
      cancel();
      const grid = { ...ports.metrics() };
      // Padding is not a terminal cell and must not activate an edge button.
      if (!inside(point, grid) || !terminalCellAt(point, grid)) return;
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
      // A release outside the terminal is not a click on its edge cell.
      const contained = inside(point, ports.metrics());
      move(point);
      const current = gesture;
      cancel();
      if (contained && current?.mode === "tap") ports.tap(point);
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

/** Turn application mouse reporting OFF in the emulator only (no PTY
 *  write): for a shell that inherited a TUI's tracking mode. */
export function resetTerminalMouse(
  term: Pick<Terminal, "modes" | "write">,
): void {
  if (term.modes.mouseTrackingMode === "none") return;
  term.write("\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1005l\x1b[?1006l\x1b[?1015l");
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

// ---- Scroll keeper: pause follow-output while scrolled up ----
// Reading scrollback must hold its place while the process keeps
// writing. xterm alone mostly does this, but user input snaps the
// viewport to the bottom (scrollOnUserInput — disabled where the
// keeper runs) and a scroll gesture can lose a same-frame race
// with fresh output. The keeper remembers the line the user
// scrolled to — from scroll events plus synchronous gesture
// intent, before xterm processes the gesture — flags output that
// arrives while pinned (the "new output" affordance), restores
// the pinned line if a write snapped the viewport down, and
// releases the pin when the user scrolls back to the bottom or
// jumps there explicitly.
export type TerminalScrollKeeperPorts = {
  /** Current viewport position. `alternate` marks the fullscreen
   *  buffer (no scrollback of its own), so a pin from the shell's
   *  buffer never leaks into a TUI or out of it. */
  viewport: () => { viewportY: number; baseY: number; alternate?: boolean };
  scrollToLine: (line: number) => void;
  scrollToBottom: () => void;
  onStateChange: (state: { pinned: boolean; newOutput: boolean }) => void;
  now?: () => number;
};

export type TerminalScrollKeeper = ReturnType<typeof createTerminalScrollKeeper>;

/** How long a down-gesture still counts as "heading to the
 *  bottom" when the viewport reports bottom: long enough for the
 *  gesture's own scroll event to land, short enough that a later
 *  output snap is not mistaken for it. */
const SCROLL_DOWN_INTENT_MS = 400;

export function createTerminalScrollKeeper(ports: TerminalScrollKeeperPorts) {
  const now = ports.now ?? (() => Date.now());
  let desiredY: number | null = null;
  let newOutput = false;
  let lastBaseY = 0;
  let writeDepth = 0;
  let intentDownAt = Number.NEGATIVE_INFINITY;
  let disposed = false;
  let emitted = "";

  const emit = () => {
    const state = { pinned: desiredY != null, newOutput };
    const key = `${state.pinned}/${state.newOutput}`;
    if (key === emitted) return;
    emitted = key;
    ports.onStateChange(state);
  };
  const noteBase = (baseY: number) => {
    if (desiredY != null && baseY > lastBaseY) newOutput = true;
    lastBaseY = baseY;
  };
  const release = () => {
    desiredY = null;
    newOutput = false;
  };

  return {
    /** term.onScroll: the buffer-reported viewport moved. */
    handleScroll() {
      if (disposed) return;
      const { viewportY, baseY, alternate } = ports.viewport();
      noteBase(baseY);
      if (alternate) {
        // Fullscreen apps own the screen and have no scrollback to
        // hold: a shell-buffer pin must not outlive the switch, or
        // the jump button lies over (and after) the TUI.
        release();
      } else if (viewportY < baseY) {
        desiredY = viewportY;
      } else if (desiredY != null &&
          (now() - intentDownAt <= SCROLL_DOWN_INTENT_MS || writeDepth === 0)) {
        // Bottom reached on purpose, or an explicit
        // scroll-to-bottom outside a write (the reset button):
        // resume following. A snap during a write keeps the pin
        // and endWrite restores the line.
        release();
      }
      emit();
    },
    /** Synchronous up-gesture (wheel, touch swipe, PageUp),
     *  before xterm processes it: remember the target line so a
     *  same-frame output snap cannot lose the gesture. */
    scrollUpIntent(linesUp: number) {
      if (disposed) return;
      const { viewportY, baseY, alternate } = ports.viewport();
      noteBase(baseY);
      // Whole lines only: xterm's scrollToLine rejects fractions,
      // and the wheel hands us pixel deltas (fractional line counts).
      const target = Math.max(0, Math.min(baseY,
        Math.round(viewportY - Math.max(0, linesUp))));
      if (!alternate && target < baseY) desiredY = target;
      emit();
    },
    /** Synchronous down-gesture timestamp. handleScroll releases
     *  the pin only when the viewport actually reaches the bottom. */
    scrollDownIntent() {
      if (!disposed) intentDownAt = now();
    },
    /** Around each term.write: begin before, end in its callback
     *  (after the chunk has parsed). */
    beginWrite() {
      if (!disposed) writeDepth++;
    },
    endWrite() {
      if (disposed) return;
      writeDepth = Math.max(0, writeDepth - 1);
      const { viewportY, baseY, alternate } = ports.viewport();
      noteBase(baseY);
      if (alternate) {
        release();
      } else if (desiredY != null && desiredY < baseY && viewportY >= baseY) {
        // Defense in depth: the pin is whole-lined at its source,
        // but xterm's scrollToLine throws on anything fractional.
        ports.scrollToLine(Math.trunc(desiredY));
      }
      emit();
    },
    /** The "new output" jump: release the pin and follow again. */
    jumpToBottom() {
      if (disposed) return;
      desiredY = null;
      newOutput = false;
      intentDownAt = now();
      ports.scrollToBottom();
      emit();
    },
    /** Forget the pin without scrolling (replay reset, explicit
     *  control reset — those paths scroll or rebuild themselves). */
    clear() {
      if (disposed) return;
      desiredY = null;
      newOutput = false;
      intentDownAt = Number.NEGATIVE_INFINITY;
      try {
        lastBaseY = ports.viewport().baseY;
      } catch {
        // terminal mid-dispose; the next handleScroll re-syncs
      }
      emit();
    },
    isPinned: () => desiredY != null,
    dispose() {
      disposed = true;
    },
  };
}

type TouchTerminal = Pick<Terminal,
  "element" | "textarea" | "cols" | "rows" | "buffer" | "modes" |
  "focus" | "select" | "clearSelection" | "scrollLines"
>;

export function bindTerminalTouchInput(
  container: HTMLElement,
  term: TouchTerminal,
  selectionEnabled: () => boolean,
  onScrollIntent?: (lines: number) => void,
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
    scrollIntent: onScrollIntent,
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
