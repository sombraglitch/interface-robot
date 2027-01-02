// Code-only regressions: no browser, device automation, app requests, or
// interaction with any of the user's running terminal sessions.
import { describe, expect, test } from "bun:test";
import {
  applyTerminalModifiers,
  bindTerminalTouchInput,
  createTerminalInputQueue,
  createTerminalOutputBatcher,
  createTerminalTextareaJanitor,
  createTerminalTouchController,
  dispatchTerminalTap,
  fontSizeApplicationFor,
  resetTerminalInputState,
  restoreTerminalMouse,
  setTerminalKeyboard,
  terminalBinaryBytes,
  terminalCellAt,
  terminalNavigationKey,
  type TerminalMetrics,
} from "../client/src/terminal-input";

function gestureHarness(selection = false) {
  const grid: TerminalMetrics = {
    left: 6, top: 4, width: 400, height: 200, cols: 40, rows: 10, viewportY: 20,
  };
  const taps: unknown[] = [];
  const scrolls: number[] = [];
  const selections: number[][] = [];
  const timers = new Set<() => void>();
  const controller = createTerminalTouchController({
    metrics: () => grid,
    selectionEnabled: () => selection,
    tap: (p) => taps.push(p),
    scroll: (_point, lines) => scrolls.push(lines),
    select: (...args) => selections.push(args),
    after: (_ms, callback) => {
      timers.add(callback);
      return () => { timers.delete(callback); };
    },
  });
  return {
    ...controller, grid, taps, scrolls, selections, timers,
    hold: () => { for (const callback of [...timers]) callback(); },
  };
}

function janitorHarness() {
  const listeners = new Map<string, Set<() => void>>();
  const textarea = {
    value: "",
    addEventListener: (type: string, fn: () => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    removeEventListener: (type: string, fn: () => void) => {
      listeners.get(type)?.delete(fn);
    },
  };
  const timers: Array<() => void> = [];
  const janitor = createTerminalTextareaJanitor({
    textarea: textarea as never,
    after: (_ms, cb) => {
      timers.push(cb);
      return () => {
        const i = timers.indexOf(cb);
        if (i >= 0) timers.splice(i, 1);
      };
    },
  });
  const emit = (type: string) => {
    for (const fn of [...(listeners.get(type) ?? [])]) fn();
  };
  const flush = () => {
    while (timers.length) timers.shift()!();
  };
  return { janitor, textarea, emit, flush, listeners };
}

function batcherHarness(maxBytes?: number) {
  const writes: Uint8Array[] = [];
  let flushCount = 0;
  const frames: Array<() => void> = [];
  const timers: Array<() => void> = [];
  const batcher = createTerminalOutputBatcher({
    write: (b) => writes.push(b),
    after: (_ms, cb) => {
      timers.push(cb);
      return () => {
        const i = timers.indexOf(cb);
        if (i >= 0) timers.splice(i, 1);
      };
    },
    requestFrame: (cb) => {
      frames.push(cb);
      return () => {
        const i = frames.indexOf(cb);
        if (i >= 0) frames.splice(i, 1);
      };
    },
    onFlush: () => {
      flushCount += 1;
    },
    maxBytes,
  });
  return {
    batcher,
    writes,
    flushCount: () => flushCount,
    runFrames: () => {
      while (frames.length) frames.shift()!();
    },
    runTimers: () => {
      while (timers.length) timers.shift()!();
    },
  };
}

describe("terminal touch gestures", () => {
  test("a tap activates once, only on release", () => {
    const h = gestureHarness();
    h.start({ x: 36, y: 44 });
    expect(h.taps).toEqual([]);
    h.end({ x: 36, y: 44 });
    h.end({ x: 36, y: 44 });
    expect(h.taps).toEqual([{ x: 36, y: 44 }]);
  });

  test("small finger jitter is still a tap", () => {
    const h = gestureHarness();
    h.start({ x: 36, y: 44 });
    h.move({ x: 39, y: 48 });
    h.end({ x: 39, y: 48 });
    expect(h.taps).toHaveLength(1);
  });

  test("upward and downward swipes scroll in opposite directions, never click", () => {
    const h = gestureHarness();
    h.start({ x: 36, y: 104 });
    h.move({ x: 36, y: 64 });
    h.end({ x: 36, y: 64 });
    h.start({ x: 36, y: 64 });
    h.move({ x: 36, y: 124 });
    h.end({ x: 36, y: 124 });
    expect(h.scrolls).toEqual([2, -3]);
    expect(h.taps).toEqual([]);
  });

  test("sub-cell scrolling accumulates instead of losing every move", () => {
    const h = gestureHarness();
    h.start({ x: 36, y: 104 });
    h.move({ x: 36, y: 92 });
    h.move({ x: 36, y: 80 });
    h.move({ x: 36, y: 64 });
    h.end({ x: 36, y: 64 });
    expect(h.scrolls).toEqual([1, 1]);
  });

  test("horizontal swipes, or a swipe returning to its origin, are not taps", () => {
    const h = gestureHarness();
    h.start({ x: 36, y: 44 });
    h.move({ x: 100, y: 44 });
    h.end({ x: 36, y: 44 });
    expect(h.taps).toEqual([]);
    expect(h.scrolls).toEqual([]);
  });

  test("long-press selects at the actual screen cell, not container padding", () => {
    const h = gestureHarness(true);
    h.start({ x: 36, y: 44 });
    h.hold();
    h.move({ x: 56, y: 44 });
    h.end({ x: 56, y: 44 });
    expect(h.selections.at(-1)).toEqual([3, 22, 3]);
    expect(h.taps).toEqual([]);
    expect(h.scrolls).toEqual([]);
    expect(h.timers.size).toBe(0);
  });

  test("selection uses the original scrollback position and supports reverse drag", () => {
    const h = gestureHarness(true);
    h.start({ x: 56, y: 44 });
    h.hold();
    h.grid.viewportY = 50;
    h.end({ x: 36, y: 44 });
    expect(h.selections.at(-1)).toEqual([3, 22, 3]);
  });

  test("scrolling cancels the selection timer", () => {
    const h = gestureHarness(true);
    h.start({ x: 36, y: 104 });
    h.move({ x: 36, y: 64 });
    h.hold();
    h.end({ x: 36, y: 64 });
    expect(h.selections).toEqual([]);
    expect(h.timers.size).toBe(0);
  });

  test("cancellation (multi-touch, touchcancel, disposal) cannot activate a button", () => {
    const h = gestureHarness(true);
    h.start({ x: 36, y: 44 });
    h.cancel();
    h.hold();
    h.end({ x: 36, y: 44 });
    expect(h.taps).toEqual([]);
    expect(h.selections).toEqual([]);
    expect(h.timers.size).toBe(0);
  });

  test("padding and zero-size hidden grids cannot click edge buttons", () => {
    const h = gestureHarness();
    h.start({ x: 1, y: 44 });
    h.end({ x: 1, y: 44 });
    h.grid.width = 0;
    h.start({ x: 36, y: 44 });
    h.end({ x: 36, y: 44 });
    expect(h.taps).toEqual([]);
    expect(terminalCellAt({ x: 36, y: 44 }, h.grid)).toBeNull();
  });

  test("repeated touches do not accumulate listeners or hold timers", () => {
    const h = gestureHarness(true);
    for (let i = 0; i < 100; i++) {
      h.start({ x: 36, y: 44 });
      h.end({ x: 36, y: 44 });
    }
    expect(h.taps).toHaveLength(100);
    expect(h.timers.size).toBe(0);
  });
});

describe("terminal protocol and keyboard controls", () => {
  test("real xterm emits SGR press/release as text and legacy coordinates as binary", () => {
    // No terminal window is opened. Run the real parser in an isolated child:
    // xterm's module leaves background handles behind even after dispose().
    // Only this child exits, never the app/server or a user's PTY.
    const child = Bun.spawnSync([process.execPath, "-e", String.raw`
      const { Terminal } = require("@xterm/xterm");
      const { terminalBinaryBytes } = require("./client/src/terminal-input.ts");
      const term = new Terminal({ allowProposedApi: true, cols: 160, rows: 24 });
      const frames = [];
      term.onData(data => frames.push({ text: data }));
      term.onBinary(data => frames.push({ binary: [...terminalBinaryBytes(data)] }));
      const mouse = term._core.coreMouseService; // Test-only protocol driver.
      const click = () => {
        for (const action of [1, 0]) mouse.triggerMouseEvent({
          col: 100, row: 10, x: 1000, y: 200, button: 0, action,
          ctrl: false, alt: false, shift: false,
        });
      };
      term.write("\x1b[?1000h\x1b[?1006h", () => {
        click();
        term.write("\x1b[?1006l", () => {
          click();
          term.write("\x1b[?1000l", () => {
            click(); // Mouse-disabled shells must receive no mouse input.
            console.log(JSON.stringify(frames));
            term.dispose();
            process.exit(0);
          });
        });
      });
    `], { cwd: new URL("../", import.meta.url).pathname, timeout: 5000 });
    expect(child.exitCode).toBe(0);
    expect(JSON.parse(child.stdout.toString())).toEqual([
      { text: "\x1b[<0;101;11M" },
      { text: "\x1b[<0;101;11m" },
      { binary: [27, 91, 77, 32, 133, 43] },
      { binary: [27, 91, 77, 35, 133, 43] },
    ]);
  });

  test("a TUI tap dispatches a complete left-button mouse pair at the touch coordinates", () => {
    const events: Array<{ type: string; init: MouseEventInit }> = [];
    dispatchTerminalTap({ x: 123, y: 456 }, (type, init) => events.push({ type, init }));
    expect(events.map((e) => [e.type, e.init.buttons])).toEqual([
      ["mousemove", 0], ["mousedown", 1], ["mouseup", 0],
    ]);
    expect(events.every((e) => e.init.clientX === 123 && e.init.clientY === 456)).toBe(true);
  });

  test("legacy mouse bytes above ASCII remain single bytes, never UTF-8 expanded", () => {
    const data = "\x1b[M \x85\xff";
    expect([...terminalBinaryBytes(data)]).toEqual([27, 91, 77, 32, 133, 255]);
    expect(new TextEncoder().encode(data).length).toBeGreaterThan(6);
  });

  test.each([
    ["c", "\x03"], ["C", "\x03"], [" ", "\0"], ["?", "\x7f"],
    ["[", "\x1b"], ["\\", "\x1c"], ["]", "\x1d"], ["^", "\x1e"], ["_", "\x1f"],
  ])("sticky Ctrl + %s sends the correct control code", (input, expected) => {
    expect(applyTerminalModifiers(input, { ctrl: true, alt: false }).data).toBe(expected);
  });

  test("Ctrl never converts punctuation into an unrelated letter", () => {
    expect(applyTerminalModifiers(".", { ctrl: true, alt: false }).data).toBe(".");
  });

  test("Alt applies to typed characters, navigation, and combined Ctrl", () => {
    expect(applyTerminalModifiers("x", { ctrl: false, alt: true }).data).toBe("\x1bx");
    expect(applyTerminalModifiers("\x1bOA", { ctrl: false, alt: true }).data).toBe("\x1b\x1bOA");
    expect(applyTerminalModifiers("c", { ctrl: true, alt: true }).data).toBe("\x1b\x03");
  });

  test("IME word commits consume sticky modifiers on the first character only", () => {
    // Gboard predictive/composition commits arrive as one multi-char
    // burst; the rest of the word must pass through untouched.
    expect(applyTerminalModifiers("copy", { ctrl: true, alt: false })).toEqual({
      data: "\x03opy", ctrlUsed: true, altUsed: false,
    });
    expect(applyTerminalModifiers("word", { ctrl: false, alt: true })).toEqual({
      data: "\x1bword", ctrlUsed: false, altUsed: true,
    });
    expect(applyTerminalModifiers("jump", { ctrl: true, alt: true })).toEqual({
      data: "\x1b\nump", ctrlUsed: true, altUsed: true,
    });
    // A multi-word paste still never consumes a modifier.
    expect(applyTerminalModifiers("two words", { ctrl: true, alt: true })).toEqual({
      data: "two words", ctrlUsed: false, altUsed: false,
    });
  });

  test("reconnect input queue preserves order, drains once, and caps at the budget", () => {
    const q = createTerminalInputQueue(10);
    q.push("ab");
    q.push("cd");
    expect(q.pendingChars()).toBe(4);
    expect(q.drain()).toEqual(["ab", "cd"]);
    expect(q.pendingChars()).toBe(0);
    expect(q.drain()).toEqual([]);
    // Oldest chunks drop past the cap; a single oversize chunk keeps its tail.
    q.push("0123456789");
    q.push("xy");
    expect(q.drain()).toEqual(["xy"]);
    q.push("0123456789ABCDEF");
    expect(q.drain()).toEqual(["6789ABCDEF"]);
    q.push("");
    expect(q.pendingChars()).toBe(0);
  });

  test("textarea janitor clears accumulated text after a sent burst, paste residue included", () => {
    const h = janitorHarness();
    h.textarea.value = "Hello ";
    h.janitor.noteDataSent();
    // Paste residue lands after the send (browser default action),
    // before the deferred clear runs.
    h.textarea.value = "Hello pasted";
    h.flush();
    expect(h.textarea.value).toBe("");
  });

  // Faithful simulation of xterm 6's two deferred textarea readers
  // (CompositionHelper in the bundle): a 229-keydown registers a
  // diff timer FIRST (snapshot now, read value later), and an
  // insertText input event sends synchronously in between. Any
  // after(0) clear registered at send time therefore loses to the
  // diff timer registered at keydown — the duplicate follows.
  test("IME space duplicate: insertText send + deferred diff must not send the space twice", () => {
    const h = janitorHarness();
    const sent: string[] = [];
    // Android shape (#6259): keydown 229 snapshots the textarea,
    // the IME inserts the space, _inputEvent sends it, then the
    // deferred diff runs and must find nothing new.
    const snapshot = h.textarea.value; // "" — clean textarea
    h.textarea.value = " ";
    sent.push(" "); // _inputEvent insertText send
    h.janitor.noteDataSent();
    // xterm's deferred _handleAnyTextareaChanges read:
    const t = h.textarea.value;
    const diff = t.replace(snapshot, "");
    if (t.length > snapshot.length) sent.push(diff);
    else if (t.length < snapshot.length) sent.push("\x7f");
    expect(sent).toEqual([" "]);
  });

  test("composition-commit retention: text sent during the flip lag must not poison the next diff", () => {
    const h = janitorHarness();
    const sent: string[] = ["hi "];
    // Composition of "hi " commits: xterm's finalize timer sends
    // it while this janitor still counts as composing (its flip
    // is deferred behind xterm's finalize timer), so the send is
    // noted mid-lag. The flip must then clear the committed text.
    h.emit("compositionstart");
    h.textarea.value = "hi ";
    h.janitor.noteDataSent();
    h.emit("compositionend");
    h.flush();
    expect(h.textarea.value).toBe("");
    // Next word's first char: snapshot, insertText send, diff.
    const snapshot = h.textarea.value;
    h.textarea.value = snapshot + "a";
    sent.push("a"); // _inputEvent send
    h.janitor.noteDataSent();
    const t = h.textarea.value;
    const diff = t.replace(snapshot, "");
    if (t.length > snapshot.length) sent.push(diff);
    else if (t.length < snapshot.length) sent.push("\x7f");
    expect(sent).toEqual(["hi ", "a"]);
  });

  test("textarea janitor never clears mid-composition; the deferred flip clears the lag-window send and re-enables sync clearing", () => {
    const h = janitorHarness();
    h.emit("compositionstart");
    h.textarea.value = "Dictated phrase";
    h.janitor.noteDataSent();
    h.flush();
    expect(h.textarea.value).toBe("Dictated phrase");
    h.emit("compositionend");
    // Flip is deferred a tick (after xterm's finalize reads the
    // textarea), so an immediate note still counts as composing
    // and is remembered rather than dropped.
    h.janitor.noteDataSent();
    expect(h.textarea.value).toBe("Dictated phrase");
    h.flush();
    // The flip has landed: the lag-window send is cleared by it,
    // and later sends clear synchronously again.
    expect(h.textarea.value).toBe("");
    h.textarea.value = "again";
    h.janitor.noteDataSent();
    expect(h.textarea.value).toBe("");
  });

  test("textarea janitor dispose removes listeners and cancels the pending clear", () => {
    const h = janitorHarness();
    h.janitor.noteDataSent();
    // Residue arriving after the send (the backstop's job) must
    // survive dispose: no clear may run after disposal.
    h.textarea.value = "typed";
    h.janitor.dispose();
    expect(h.listeners.get("compositionstart")?.size).toBe(0);
    expect(h.listeners.get("compositionend")?.size).toBe(0);
    h.flush();
    expect(h.textarea.value).toBe("typed");
  });

  test("output batcher coalesces frames into one write per animation frame", () => {
    const h = batcherHarness();
    h.batcher.push(new Uint8Array([1, 2]));
    h.batcher.push(new Uint8Array([3]));
    expect(h.writes).toEqual([]);
    expect(h.batcher.pendingBytes()).toBe(3);
    h.runFrames();
    expect(h.writes.map((w) => [...w])).toEqual([[1, 2, 3]]);
    expect(h.flushCount()).toBe(1);
    // The 100ms fallback timer was disarmed by the frame flush.
    h.runTimers();
    expect(h.writes).toHaveLength(1);
  });

  test("output batcher flushes at the size cap and via the timer fallback", () => {
    const capped = batcherHarness(4);
    capped.batcher.push(new Uint8Array([1, 2, 3]));
    expect(capped.writes).toEqual([]);
    capped.batcher.push(new Uint8Array([4, 5]));
    expect(capped.writes.map((w) => [...w])).toEqual([[1, 2, 3, 4, 5]]);

    const hidden = batcherHarness();
    hidden.batcher.push(new Uint8Array([9]));
    hidden.runTimers(); // rAF paused on a hidden page; timer delivers.
    expect(hidden.writes.map((w) => [...w])).toEqual([[9]]);
  });

  test("output batcher drop discards pending bytes (replay-start path)", () => {
    const h = batcherHarness();
    h.batcher.push(new Uint8Array([1, 2, 3]));
    h.batcher.drop();
    expect(h.batcher.pendingBytes()).toBe(0);
    h.runFrames();
    h.runTimers();
    expect(h.writes).toEqual([]);
    expect(h.flushCount()).toBe(0);
  });

  test("mouse reports and terminal replies do not consume sticky modifiers", () => {
    for (const data of ["\x1b[<0;10;4M", "\x1b[<0;10;4m", "\x1b[10;4R", "pasted text"]) {
      expect(applyTerminalModifiers(data, { ctrl: true, alt: true })).toEqual({
        data, ctrlUsed: false, altUsed: false,
      });
    }
  });

  test("explicit keyboard open creates a focus edge; close restores suppression", () => {
    const actions: string[] = [];
    const term = {
      textarea: { inputMode: "none" },
      focus: () => actions.push("focus"),
      blur: () => actions.push("blur"),
    };
    setTerminalKeyboard(term as any, true);
    expect(actions).toEqual(["blur", "focus"]);
    expect(term.textarea.inputMode).toBe("text");
    setTerminalKeyboard(term as any, false);
    expect(actions).toEqual(["blur", "focus", "blur"]);
    expect(term.textarea.inputMode).toBe("none");
  });

  test("font-size changes resize only the active view; hidden views defer to activation", () => {
    // A font-size change fanned out to every session handle must
    // fit + SIGWINCH the active tab now, and leave hidden tabs
    // untouched (no fit, no PTY resize) until they come forward,
    // where the pending size is applied before the fit.
    expect(fontSizeApplicationFor(true)).toBe("resize-now");
    expect(fontSizeApplicationFor(false)).toBe("defer-to-activation");
  });

  test("arrows and Home/End honor application cursor mode", () => {
    for (const key of ["A", "B", "C", "D", "H", "F"] as const) {
      expect(terminalNavigationKey(key, true)).toBe(`\x1bO${key}`);
      expect(terminalNavigationKey(key, false)).toBe(`\x1b[${key}`);
    }
  });

  test("control reset clears local input state and refits without focusing in Termux mode", () => {
    const actions: string[] = [];
    const term = {
      textarea: { inputMode: "text" },
      clearSelection: () => actions.push("clearSelection"),
      scrollToBottom: () => actions.push("scrollToBottom"),
      blur: () => actions.push("blur"),
      focus: () => actions.push("focus"),
    };
    resetTerminalInputState(term as any, true, () => actions.push("refit"));
    expect(actions).toEqual(["clearSelection", "scrollToBottom", "blur", "refit"]);
    expect(term.textarea.inputMode).toBe("none");

    actions.length = 0;
    resetTerminalInputState(term as any, false, () => actions.push("refit"));
    expect(actions).toEqual(["clearSelection", "scrollToBottom", "blur", "refit", "focus"]);
    expect(term.textarea.inputMode).toBe("");
  });

  test("mouse recovery enables modes only when xterm reports them off", () => {
    const writes: string[] = [];
    const write = (data: string) => writes.push(data);
    restoreTerminalMouse({ modes: { mouseTrackingMode: "none" }, write } as any);
    restoreTerminalMouse({ modes: { mouseTrackingMode: "drag" }, write } as any);
    expect(writes).toEqual(["\x1b[?1000;1006h"]);
  });
});

// Small DOM-shaped doubles test the production event binding without
// launching a browser or borrowing the user's screen.
class BrowserEvent {
  defaultPrevented = false;
  stopped = false;
  isTrusted = false;
  cancelable = true;
  constructor(public type: string, init: object) { Object.assign(this, init); }
  preventDefault() { this.defaultPrevented = true; }
  stopPropagation() { this.stopped = true; }
  stopImmediatePropagation() { this.stopped = true; }
}

function bindingHarness(mouseMode = "drag", bufferType = "alternate") {
  const listeners = new Map<string, Set<(event: any) => void>>();
  const events: any[] = [];
  const focus: string[] = [];
  const scroll: number[] = [];
  const screen = {
    contains: (target: unknown) => target === screen,
    getBoundingClientRect: () => ({ left: 6, top: 4, width: 400, height: 200 }),
    dispatchEvent: (event: any) => { events.push(event); return true; },
  };
  const container = {
    ownerDocument: { defaultView: {
      MouseEvent: BrowserEvent, WheelEvent: BrowserEvent, setTimeout, clearTimeout,
    } },
    addEventListener: (type: string, listener: (event: any) => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(listener);
    },
    removeEventListener: (type: string, listener: (event: any) => void) =>
      listeners.get(type)?.delete(listener),
  };
  const term = {
    element: { querySelector: () => screen },
    textarea: { inputMode: "text" }, cols: 40, rows: 10,
    modes: { mouseTrackingMode: mouseMode },
    buffer: { active: { type: bufferType, viewportY: 0 } },
    focus: () => focus.push("focus"),
    blur: () => focus.push("blur"),
    clearSelection: () => {},
    select: () => {},
    scrollLines: (n: number) => scroll.push(n),
  };
  const cleanup = bindTerminalTouchInput(container as any, term as any, () => false);
  const emit = (type: string, init: object = {}) => {
    const event = new BrowserEvent(type, { target: screen, ...init });
    for (const listener of listeners.get(type) ?? []) listener(event);
    return event;
  };
  const touch = (x = 36, y = 44) => ({ identifier: 1, clientX: x, clientY: y });
  return { cleanup, emit, touch, term, events, listeners, focus, scroll };
}

describe("production touch binding", () => {
  test("TUI tap reaches the mouse protocol, without early keyboard focus", () => {
    const h = bindingHarness();
    const start = h.emit("touchstart", { touches: [h.touch()] });
    expect(start.defaultPrevented).toBe(true);
    expect(h.events).toEqual([]);
    expect(h.focus).toEqual([]);
    h.emit("touchend", { changedTouches: [h.touch()] });
    expect(h.events.map((e) => e.type)).toEqual(["mousemove", "mousedown", "mouseup"]);
    expect(h.term.textarea.inputMode).toBe("none");
    h.cleanup();
  });

  test("compatibility mouse events are suppressed but synthetic mouse pairs are allowed", () => {
    const h = bindingHarness();
    h.emit("touchstart", { touches: [h.touch()] });
    h.emit("touchend", { changedTouches: [h.touch()] });
    for (const type of ["mousedown", "mouseup", "click", "contextmenu"]) {
      expect(h.emit(type, { isTrusted: true }).stopped).toBe(true);
      expect(h.emit(type, { isTrusted: false }).stopped).toBe(false);
      expect(h.emit(type, {
        isTrusted: true, sourceCapabilities: { firesTouchEvents: false },
      }).stopped).toBe(false);
    }
    h.cleanup();
  });

  test("TUI swipes produce application wheel events and no stray button clicks", () => {
    const h = bindingHarness();
    h.emit("touchstart", { touches: [h.touch(36, 104)] });
    h.emit("touchmove", { touches: [h.touch(36, 44)] });
    h.emit("touchend", { changedTouches: [h.touch(36, 44)] });
    expect(h.events.map((e) => [e.type, e.deltaMode, e.deltaY])).toEqual([
      ["wheel", 1, 1], ["wheel", 1, 1], ["wheel", 1, 1],
    ]);
    h.cleanup();
  });

  test("shell taps raise the keyboard for typing; shell swipes scroll local history", () => {
    const h = bindingHarness("none", "normal");
    h.term.textarea.inputMode = "none"; // Termux mode starts suppressed
    const start = h.emit("touchstart", { touches: [h.touch()] });
    expect(start.defaultPrevented).toBe(true);
    h.emit("touchend", { changedTouches: [h.touch()] });
    // blur/focus edge (Android keyboard-summon pattern) + unsuppressed.
    expect(h.focus).toEqual(["blur", "focus"]);
    expect(h.term.textarea.inputMode).toBe("text");
    h.emit("touchstart", { touches: [h.touch(36, 104)] });
    h.emit("touchend", { changedTouches: [h.touch(36, 44)] });
    expect(h.scroll).toEqual([3]);
    expect(h.events).toEqual([]);
    h.cleanup();
  });

  test.each(["touchcancel", "multitouch"])("%s cancels a TUI tap", (kind) => {
    const h = bindingHarness();
    h.emit("touchstart", { touches: [h.touch()] });
    if (kind === "touchcancel") {
      h.emit("touchcancel", { changedTouches: [h.touch()] });
    } else {
      h.emit("touchstart", { touches: [h.touch(), { ...h.touch(), identifier: 2 }] });
      h.emit("touchend", { changedTouches: [h.touch()] });
    }
    expect(h.events).toEqual([]);
    h.cleanup();
  });

  test("unmount removes every event listener", () => {
    const h = bindingHarness();
    h.cleanup();
    expect([...h.listeners.values()].every((set) => set.size === 0)).toBe(true);
  });
});
