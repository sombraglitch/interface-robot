// Code-only regressions: no browser, device automation, app requests, or
// interaction with any of the user's running terminal sessions.
import { describe, expect, test } from "bun:test";
import {
  applyTerminalModifiers,
  bindTerminalTouchInput,
  createTerminalScrollKeeper,
  createTerminalTouchController,
  dispatchTerminalTap,
  resetTerminalInputState,
  resetTerminalMouse,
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
  const scrollPoints: unknown[] = [];
  const selections: number[][] = [];
  const timers = new Set<() => void>();
  const controller = createTerminalTouchController({
    metrics: () => grid,
    selectionEnabled: () => selection,
    tap: (p) => taps.push(p),
    scroll: (point, lines) => {
      scrolls.push(lines);
      scrollPoints.push(point);
    },
    select: (...args) => selections.push(args),
    after: (_ms, callback) => {
      timers.add(callback);
      return () => { timers.delete(callback); };
    },
  });
  return {
    ...controller, grid, taps, scrolls, scrollPoints, selections, timers,
    hold: () => { for (const callback of [...timers]) callback(); },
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

  test("a gesture that leaves the grid is contained to its edge", () => {
    const h = gestureHarness();
    h.start({ x: 36, y: 104 });
    // Far below the grid (top 4 + height 200): the wheel point is clamped.
    h.move({ x: 36, y: 500 });
    expect(h.scrollPoints.at(-1)).toEqual({ x: 36, y: 203 });
    // Released outside: no click on the edge cell.
    h.end({ x: 36, y: 500 });
    expect(h.taps).toEqual([]);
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

  test("mouse reset disables tracking only when it is on", () => {
    const writes: string[] = [];
    const write = (data: string) => writes.push(data);
    resetTerminalMouse({ modes: { mouseTrackingMode: "none" }, write } as any);
    expect(writes).toEqual([]);
    resetTerminalMouse({ modes: { mouseTrackingMode: "drag" }, write } as any);
    expect(writes.join("")).toContain("\x1b[?1000l");
    expect(writes.join("")).toContain("\x1b[?1006l");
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

function bindingHarness(mouseMode = "drag", bufferType = "alternate", onScrollIntent?: (lines: number) => void) {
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
    clearSelection: () => {},
    select: () => {},
    scrollLines: (n: number) => scroll.push(n),
  };
  const cleanup = bindTerminalTouchInput(container as any, term as any, () => false, onScrollIntent);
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

  test("shell taps still focus for typing; shell swipes scroll local history", () => {
    const h = bindingHarness("none", "normal");
    h.emit("touchstart", { touches: [h.touch()] });
    h.emit("touchend", { changedTouches: [h.touch()] });
    expect(h.focus).toEqual(["focus"]);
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

  test("swipes report scroll intent synchronously with the scroll", () => {
    const intents: number[] = [];
    const h = bindingHarness("none", "normal", (lines) => intents.push(lines));
    h.emit("touchstart", { touches: [h.touch(36, 104)] });
    h.emit("touchend", { changedTouches: [h.touch(36, 44)] });
    expect(h.scroll).toEqual([3]);
    expect(intents).toEqual([3]);
    h.emit("touchstart", { touches: [h.touch(36, 44)] });
    h.emit("touchend", { changedTouches: [h.touch(36, 104)] });
    expect(intents).toEqual([3, -3]);
    h.cleanup();
  });
});

function keeperHarness() {
  const view = { viewportY: 100, baseY: 100, alternate: false };
  let t = 1000;
  const toLines: number[] = [];
  const states: Array<{ pinned: boolean; newOutput: boolean }> = [];
  let bottoms = 0;
  const keeper = createTerminalScrollKeeper({
    viewport: () => ({ ...view }),
    scrollToLine: (line) => { toLines.push(line); view.viewportY = line; },
    scrollToBottom: () => { bottoms++; view.viewportY = view.baseY; },
    onStateChange: (s) => states.push({ ...s }),
    now: () => t,
  });
  const last = () => states.at(-1);
  return { keeper, view, toLines, states, last, bottoms: () => bottoms, advance: (ms: number) => { t += ms; } };
}

describe("terminal scroll keeper", () => {
  test("following the bottom stays unpinned and never scrolls", () => {
    const h = keeperHarness();
    h.keeper.handleScroll();
    expect(h.keeper.isPinned()).toBe(false);
    expect(h.toLines).toEqual([]);
    expect(h.last()).toEqual({ pinned: false, newOutput: false });
  });

  test("scrolling up pins; held output flags new output without scrolling", () => {
    const h = keeperHarness();
    h.view.viewportY = 60;
    h.keeper.handleScroll();
    expect(h.keeper.isPinned()).toBe(true);
    expect(h.last()).toEqual({ pinned: true, newOutput: false });

    h.keeper.beginWrite();
    h.view.baseY = 140;
    h.view.viewportY = 60; // held by xterm while user-scrolling
    h.keeper.handleScroll();
    h.keeper.endWrite();
    expect(h.toLines).toEqual([]);
    expect(h.keeper.isPinned()).toBe(true);
    expect(h.last()).toEqual({ pinned: true, newOutput: true });
  });

  test("a write snapping the viewport to the bottom restores the pinned line", () => {
    const h = keeperHarness();
    h.view.viewportY = 60;
    h.keeper.handleScroll();
    h.keeper.beginWrite();
    h.view.baseY = 130;
    h.view.viewportY = 130; // snapped by the chunk's output
    h.keeper.handleScroll();
    expect(h.keeper.isPinned()).toBe(true); // snap during a write keeps the pin
    h.keeper.endWrite();
    expect(h.toLines).toEqual([60]);
    expect(h.last()).toEqual({ pinned: true, newOutput: true });
  });

  test("scrolling back to the bottom resumes following", () => {
    const h = keeperHarness();
    h.view.viewportY = 60;
    h.keeper.handleScroll();
    h.keeper.beginWrite();
    h.view.baseY = 140;
    h.keeper.handleScroll();
    h.keeper.endWrite();
    expect(h.last()).toEqual({ pinned: true, newOutput: true });

    h.keeper.scrollDownIntent();
    h.view.viewportY = 140;
    h.keeper.handleScroll();
    expect(h.keeper.isPinned()).toBe(false);
    expect(h.last()).toEqual({ pinned: false, newOutput: false });
  });

  test("an explicit scroll-to-bottom outside a write unpins (reset path)", () => {
    const h = keeperHarness();
    h.view.viewportY = 60;
    h.keeper.handleScroll();
    h.view.viewportY = h.view.baseY;
    h.keeper.handleScroll();
    expect(h.keeper.isPinned()).toBe(false);
  });

  test("a stale down-intent does not unpin on a mid-write snap", () => {
    const h = keeperHarness();
    h.view.viewportY = 60;
    h.keeper.handleScroll();
    h.keeper.scrollDownIntent();
    h.advance(1000); // intent has expired
    h.keeper.beginWrite();
    h.view.baseY = 120;
    h.view.viewportY = 120;
    h.keeper.handleScroll();
    expect(h.keeper.isPinned()).toBe(true);
    h.keeper.endWrite();
    expect(h.toLines).toEqual([60]);
  });

  test("scrollUpIntent pins the computed target before any scroll event lands", () => {
    const h = keeperHarness();
    h.keeper.scrollUpIntent(10);
    expect(h.keeper.isPinned()).toBe(true);
    expect(h.last()).toEqual({ pinned: true, newOutput: false });
    // The gesture is then lost to a same-frame output snap:
    h.keeper.beginWrite();
    h.view.baseY = 110;
    h.view.viewportY = 110;
    h.keeper.handleScroll();
    h.keeper.endWrite();
    expect(h.toLines).toEqual([90]);
  });

  test("growth while unpinned is not reported as new output on pinning", () => {
    const h = keeperHarness();
    h.view.baseY = 150;
    h.view.viewportY = 150;
    h.keeper.handleScroll();
    h.keeper.scrollUpIntent(10);
    expect(h.last()).toEqual({ pinned: true, newOutput: false });
  });

  test("the alternate buffer (baseY 0) never pins", () => {
    const h = keeperHarness();
    h.view.viewportY = 0;
    h.view.baseY = 0;
    h.keeper.scrollUpIntent(5);
    h.keeper.handleScroll();
    expect(h.keeper.isPinned()).toBe(false);
  });

  test("jumpToBottom releases the pin and scrolls; clear only releases", () => {
    const h = keeperHarness();
    h.view.viewportY = 60;
    h.keeper.handleScroll();
    h.keeper.jumpToBottom();
    expect(h.bottoms()).toBe(1);
    expect(h.keeper.isPinned()).toBe(false);
    expect(h.last()).toEqual({ pinned: false, newOutput: false });

    h.view.viewportY = 60;
    h.keeper.handleScroll();
    h.keeper.clear();
    expect(h.bottoms()).toBe(1);
    expect(h.keeper.isPinned()).toBe(false);
    expect(h.last()).toEqual({ pinned: false, newOutput: false });
  });

  test("repeated identical states are emitted once", () => {
    const h = keeperHarness();
    h.view.viewportY = 60;
    h.keeper.handleScroll();
    h.keeper.handleScroll();
    h.keeper.handleScroll();
    expect(h.states.filter((s) => s.pinned && !s.newOutput)).toHaveLength(1);
  });

  test("a fractional wheel target still restores a whole line", () => {
    // Pixel-mode wheels give deltaY / cellHeight, e.g. 24.28 lines.
    const h = keeperHarness();
    h.keeper.scrollUpIntent(24.28);
    h.keeper.beginWrite();
    h.view.baseY = 130;
    h.view.viewportY = 130; // the chunk snapped the viewport to the bottom
    h.keeper.endWrite();
    expect(h.toLines).toHaveLength(1);
    expect(Number.isInteger(h.toLines[0])).toBe(true);
    expect(h.toLines[0]).toBe(76);
  });

  test("the alternate buffer drops a pin from the shell buffer", () => {
    const h = keeperHarness();
    h.view.viewportY = 60;
    h.keeper.handleScroll();
    expect(h.keeper.isPinned()).toBe(true);
    // less/vim takes the screen: no scrollback of its own.
    h.view.alternate = true;
    h.view.baseY = 0;
    h.view.viewportY = 0;
    h.keeper.handleScroll();
    expect(h.keeper.isPinned()).toBe(false);
    expect(h.last()).toEqual({ pinned: false, newOutput: false });
    // Back in the shell, nothing stale is restored on the next write.
    h.view.alternate = false;
    h.view.baseY = 200;
    h.view.viewportY = 200;
    h.keeper.beginWrite();
    h.keeper.endWrite();
    expect(h.toLines).toEqual([]);
  });

  test("a pin never forms inside the alternate buffer", () => {
    const h = keeperHarness();
    h.view.alternate = true;
    h.view.viewportY = 0;
    h.view.baseY = 0;
    h.keeper.scrollUpIntent(5);
    h.keeper.handleScroll();
    expect(h.keeper.isPinned()).toBe(false);
  });
});
