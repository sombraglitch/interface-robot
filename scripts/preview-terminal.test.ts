// Terminal preview foundation: the command table, App's handler-records
// pin (menu-registry style), and the pure text-tail shaping the card
// renders. The socket wiring itself is exercised live by the terminal
// attach protocol tests; here we pin the vocabulary and the text path.

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  PREVIEW_COMMANDS,
  PREVIEW_COMMAND_EVENT,
  previewCommandId,
  previewCommandMeta,
} from "../client/src/preview-commands";
import { TerminalScreen } from "../client/src/preview-text";

const repoRoot = join(import.meta.dir, "..");

test("preview command ids are unique with labels and arias", () => {
  const ids = PREVIEW_COMMANDS.map((c) => c.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const c of PREVIEW_COMMANDS) {
    expect(c.id).toMatch(/^preview\.(terminal|chat|camera)\.[a-z]+$/);
    expect(c.label.length).toBeGreaterThan(0);
    expect(c.aria.length).toBeGreaterThan(0);
  }
  expect(previewCommandMeta("preview.nope")).toBeUndefined();
  expect(previewCommandMeta("preview.terminal.open")?.id).toBe(
    "preview.terminal.open",
  );
  expect(PREVIEW_COMMAND_EVENT).toBe("interface-robot:preview-command");
});

test("every preview kind has open/close/fullscreen/move meta and shell copy", () => {
  for (const kind of ["terminal", "chat", "camera"] as const) {
    for (const action of ["open", "close", "fullscreen", "move"] as const) {
      const id = previewCommandId(kind, action);
      expect(previewCommandMeta(id)?.id).toBe(id);
    }
  }
  expect(previewCommandMeta("preview.terminal.fullscreen")?.bodyAria).toBe(
    "Expand the terminal preview to the full window",
  );
  expect(previewCommandMeta("preview.chat.fullscreen")?.bodyAria).toBe(
    "Expand the chat preview to the chat page",
  );
  expect(previewCommandMeta("preview.camera.fullscreen")?.bodyAria).toBe(
    "Expand the camera preview to the canvas page",
  );
  expect(previewCommandMeta("preview.terminal.move")?.aria).toBe(
    "Move terminal preview",
  );
});

// Pin (menu-registry style): every registry row has exactly one handler
// in App's preview handler record, and vice versa.
test("every registry id has exactly one App handler (and vice versa)", async () => {
  const src = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  const start = src.indexOf("const previewCommandHandlers");
  expect(start).toBeGreaterThan(-1);
  const end = src.indexOf("\n  };", start);
  expect(end).toBeGreaterThan(start);
  const handlerIds = [
    ...src.slice(start, end).matchAll(/"(preview\.[a-z.]+)":/g),
  ].map((m) => m[1]!);
  expect(new Set(handlerIds).size).toBe(handlerIds.length);
  expect([...handlerIds].sort()).toEqual(PREVIEW_COMMANDS.map((c) => c.id).sort());
  // The seam gates on the registry meta before dispatching.
  expect(src).toContain("previewCommandMeta(detail.command)");
  // Buttons and named-spot moves route through the same handler record.
  expect(src).toContain("onCommand={dispatchPreviewCommand}");
  expect(src).toContain(
    "applyPreviewSpotLabel(label, persistTerminalPreviewSpot)",
  );
  expect(src).toContain("applyPreviewSpotLabel(label, persistChatPreviewSpot)");
  expect(src).toContain(
    "applyPreviewSpotLabel(label, persistCameraPreviewSpot)",
  );
  expect(src).toContain("previewCommandId(kind, \"move\")");
});

const ESC = String.fromCharCode(27);

test("screen renders plain lines and ignores styling escapes", () => {
  const s = new TerminalScreen(80, 24);
  s.feed(`${ESC}[31mred${ESC}[0m plain\r\nnext line`);
  expect(s.renderTail(14)).toBe("red plain\nnext line");
});

test("carriage return overwrites in place instead of appending", () => {
  const s = new TerminalScreen(80, 24);
  s.feed("hello\rbye");
  expect(s.renderTail(14)).toBe("byelo");
});

test("cursor-up redraw composes (the TUI repaint pattern)", () => {
  const s = new TerminalScreen(80, 24);
  s.feed("aaaa\r\nbbbb\r\n");
  s.feed(`${ESC}[1AXX${ESC}[K`);
  expect(s.renderTail(14)).toBe("aaaa\nXX");
});

test("absolute cursor positioning overwrites the addressed cells", () => {
  const s = new TerminalScreen(80, 24);
  s.feed("one\r\ntwo\r\n");
  s.feed(`${ESC}[1;1HONE`);
  expect(s.renderTail(14)).toBe("ONE\ntwo");
});

test("erase-display clears, then new output renders clean", () => {
  const s = new TerminalScreen(80, 24);
  s.feed("one\r\ntwo\r\n");
  s.feed(`${ESC}[2J${ESC}[1;1Hnew`);
  expect(s.renderTail(14)).toBe("new");
});

test("alt-screen content never leaks into the normal buffer", () => {
  const s = new TerminalScreen(80, 24);
  s.feed("normal\n");
  s.feed(`${ESC}[?1049hALT${ESC}[?1049l`);
  s.feed("\nback");
  const out = s.renderTail(14);
  expect(out).toContain("normal");
  expect(out).toContain("back");
  expect(out).not.toContain("ALT");
});

test("escape sequences split across chunks still compose", () => {
  const s = new TerminalScreen(80, 24);
  s.feed("ab\r\ncd\r\n");
  s.feed(`${ESC}[1`);
  s.feed(`AXX${ESC}[K`);
  expect(s.renderTail(14)).toBe("ab\nXX");
});

test("renderTail bounds output to the last rows", () => {
  const s = new TerminalScreen(80, 24);
  for (let i = 0; i < 30; i++) s.feed(`line-${i}\r\n`);
  expect(s.renderTail(3)).toBe("line-27\nline-28\nline-29");
});

// Open affordances: the voice phrases dispatch through the same seam,
// and the terminal window's 👁 button dispatches preview.terminal.open.
test("open affordances are wired: voice phrases and the window button", async () => {
  const app = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  expect(app).toContain('runPreviewCommandRef.current("preview.terminal.open")');
  expect(app).toContain('runPreviewCommandRef.current("preview.terminal.close")');
  expect(app).toContain('"preview.terminal.fullscreen"');
  expect(app).toContain('runPreviewCommandRef.current("preview.chat.open")');
  expect(app).toContain('runPreviewCommandRef.current("preview.chat.close")');
  expect(app).toContain('"preview.chat.fullscreen"');
  expect(app).toContain('runPreviewCommandRef.current("preview.camera.open")');
  expect(app).toContain("<CameraPreviewCard");
  expect(app).toContain("<ChatPreviewCard");
  // The terminal header eye button was removed by request: preview
  // opens via voice/orb only now, so the window must not reference
  // the preview seam or a terminal.preview command at all.
  const win = await readFile(
    join(repoRoot, "client/src/terminal-window.tsx"),
    "utf8",
  );
  expect(win).not.toContain("terminal.preview");
  expect(win).not.toContain("PREVIEW_COMMAND_EVENT");
});

// Orb preview awareness: the avatar may open/close/expand the preview
// ONLY on an explicit ask (direct talk), distinct from terminal
// show/putAway — mirroring the camera on/off gate. Observer comments
// never drive it.
test("orb preview subset is explicit-ask only, distinct from terminal show", async () => {
  const { ACTION_LIBRARY, AVATAR_PREVIEW_COMMANDS } = await import(
    "../upgrades/avatar/action-library"
  );
  const { sanitizeCommands, buildRespondPrompt } = await import(
    "../upgrades/avatar/server/respond"
  );
  const { executeCommand } = await import(
    "../upgrades/avatar/action-executor"
  );

  expect(AVATAR_PREVIEW_COMMANDS).toEqual([
    "preview.terminal.open",
    "preview.terminal.close",
    "preview.terminal.fullscreen",
    "preview.terminal.move",
    "preview.chat.open",
    "preview.chat.close",
    "preview.chat.fullscreen",
    "preview.chat.move",
    "preview.camera.open",
    "preview.camera.close",
    "preview.camera.fullscreen",
    "preview.camera.move",
  ]);
  const descriptor = ACTION_LIBRARY.find((a) => a.id === "preview.command");
  expect(descriptor?.params?.previewCommand).toEqual(AVATAR_PREVIEW_COMMANDS);
  expect(descriptor?.params?.spot).toBeDefined();
  // Every orb-invocable preview id is a real preview command.
  for (const id of AVATAR_PREVIEW_COMMANDS) {
    expect(previewCommandMeta(id)?.id).toBe(id);
  }
  // The prompt states the explicit-ask rule and the distinction.
  const prompt = buildRespondPrompt({ transcript: "preview the terminal" });
  expect(prompt).toContain("Preview caution");
  expect(prompt).toContain("terminal.command show/putAway remains the full terminal window itself");
  expect(prompt).toContain("preview.*.move sends it to spot");

  const cmd = (previewCommand: string, extra: Record<string, string> = {}) =>
    ({
      command: "preview.command",
      params: { previewCommand, ...extra },
    }) as never;
  // Explicit ask (direct talk): each passes (one per reply — the
  // sanitizer caps a reply at 3 commands including the face line). Move
  // requires its spot value.
  for (const id of AVATAR_PREVIEW_COMMANDS) {
    const asked = sanitizeCommands([
      cmd(id, id.endsWith(".move") ? { spot: "top-left" } : {}),
    ], { explicitAsk: true });
    const kept = asked.filter((a) => a.command === "preview.command");
    expect(kept.map((a) => a.params?.previewCommand))
      .toEqual([id]);
    if (id.endsWith(".move")) expect(kept[0]?.params?.spot).toBe("top-left");
  }
  // Move without a spot drops (no invented default).
  expect(
    sanitizeCommands([cmd("preview.terminal.move")], { explicitAsk: true })
      .filter((a) => a.command === "preview.command"),
  ).toEqual([]);
  // No explicit ask: stripped. Observer: stripped. Bare/invalid: stripped.
  expect(sanitizeCommands([cmd("preview.terminal.open")]).filter((a) => a.command === "preview.command")).toEqual([]);
  expect(sanitizeCommands([cmd("preview.terminal.open")], { observer: true }).filter((a) => a.command === "preview.command")).toEqual([]);
  expect(sanitizeCommands([cmd("preview.terminal.explode")], { explicitAsk: true }).filter((a) => a.command === "preview.command")).toEqual([]);
  expect(sanitizeCommands([{ command: "preview.command" }], { explicitAsk: true }).filter((a) => a.command === "preview.command")).toEqual([]);

  // Executor routes by id and value and drops missing values for move.
  const seen: Array<[string, string | undefined]> = [];
  const noop = () => {};
  const effects = {
    setEmotion: noop, look: noop, spin: noop, bounce: noop, squish: noop,
    glitch: noop, hearts: noop, ripple: noop, glowPulse: noop, setSize: noop,
    moveTo: noop, setSkin: noop, moveChip: noop, recolorChip: noop,
    basketChip: noop, runBasketCommand: noop, runTerminalCommand: noop, runDockCommand: noop,
    runCanvasCommand: noop, runCameraCommand: noop, runChatCommand: noop, runMenuCommand: noop,
    runPreviewCommand: (id: string, value?: string) => seen.push([id, value]),
  };
  expect(executeCommand(cmd("preview.terminal.fullscreen") as never, effects as never)).toBe(true);
  expect(
    executeCommand(
      cmd("preview.terminal.move", { spot: "center" }) as never,
      effects as never,
    ),
  ).toBe(true);
  expect(executeCommand(cmd("preview.terminal.move") as never, effects as never)).toBe(false);
  expect(executeCommand({ command: "preview.command" } as never, effects as never)).toBe(false);
  expect(seen).toEqual([
    ["preview.terminal.fullscreen", undefined],
    ["preview.terminal.move", "center"],
  ]);
});

// Drag handle: pure position math (clamped to the viewport) and the
// corner grab point wired in the card — the header buttons and the
// body tap-to-expand are untouched by dragging.
test("dragPreviewPosition moves freely inside the viewport", async () => {
  const { dragPreviewPosition, clampPreviewPosition } = await import(
    "../client/src/preview-drag"
  );
  expect(
    dragPreviewPosition({ left: 100, top: 100 }, 40, -25, 800, 600, 320, 200),
  ).toEqual({ left: 140, top: 75 });
  expect(clampPreviewPosition({ left: 50, top: 60 }, 800, 600, 320, 200)).toEqual({
    left: 50,
    top: 60,
  });
});

test("dragPreviewPosition clamps at every viewport edge", async () => {
  const { dragPreviewPosition } = await import(
    "../client/src/preview-drag"
  );
  // Overflow right/bottom: pins to viewport - card - margin(8).
  expect(
    dragPreviewPosition({ left: 100, top: 100 }, 10_000, 10_000, 800, 600, 320, 200),
  ).toEqual({ left: 472, top: 392 });
  // Overflow left/top: pins to the margin.
  expect(
    dragPreviewPosition({ left: 100, top: 100 }, -10_000, -10_000, 800, 600, 320, 200),
  ).toEqual({ left: 8, top: 8 });
  // Card larger than the viewport: pins to the margin.
  expect(
    dragPreviewPosition({ left: 100, top: 100 }, 50, 50, 200, 150, 320, 200),
  ).toEqual({ left: 8, top: 8 });
});

test("all three cards use the registry-driven shell and corner drag handle", async () => {
  const shell = await readFile(
    join(repoRoot, "client/src/preview-shell.tsx"),
    "utf8",
  );
  expect(shell).toContain("onPointerDown={onHandlePointerDown}");
  expect(shell).toContain("aria-label={moveAria}");
  expect(shell).toContain("dragPreviewPosition");
  // The shell derives its buttons and copy from preview-commands rather
  // than per-card aria props.
  expect(shell).toContain("previewCommandId(kind, \"fullscreen\")");
  expect(shell).toContain("previewCommandId(kind, \"close\")");
  expect(shell).toContain("previewCommandId(kind, \"move\")");
  expect(shell).toContain("previewCommandMeta(expandId)");
  expect(shell).toContain("onClick={() => onCommand(expandId)}");
  expect(shell).toContain("onClick={() => onCommand(closeId)}");
  expect(shell).toContain("data-preview-command={expandId}");
  expect(shell).not.toContain("expandAria:");
  // Each card passes only its kind/content/spot and the command callback;
  // no card carries hardcoded preview copy or drag wiring.
  for (const file of [
    "client/src/preview-terminal.tsx",
    "client/src/preview-chat.tsx",
    "client/src/preview-camera.tsx",
  ]) {
    const src = await readFile(join(repoRoot, file), "utf8");
    expect(src).toContain("<PreviewShell");
    expect(src).toContain("onCommand={onCommand}");
    expect(src).not.toContain("onHandlePointerDown");
    expect(src).not.toContain("expandAria=");
    expect(src).not.toContain("closeAria=");
    expect(src).not.toContain("bodyAria=");
    expect(src).not.toContain("moveAria=");
  }
});

// Persisted spot conversions: pixel positions round-trip through
// percents, and out-of-range percents clamp back on screen.
test("spot conversions round-trip and clamp", async () => {
  const { previewSpotFromPosition, previewPositionFromSpot } = await import(
    "../client/src/preview-drag"
  );
  const spot = previewSpotFromPosition({ left: 400, top: 300 }, 800, 600);
  expect(spot).toEqual({ x: 50, y: 50 });
  expect(previewPositionFromSpot(spot, 800, 600, 320, 200)).toEqual({
    left: 400,
    top: 300,
  });
  expect(previewPositionFromSpot({ x: 120, y: -10 }, 800, 600, 320, 200)).toEqual({
    left: 472,
    top: 8,
  });
  expect(previewSpotFromPosition({ left: 0, top: 0 }, 800, 600)).toEqual({
    x: 0,
    y: 0,
  });
});

// Canvas preview status: blank whenever the stage itself shows no
// feed picture (no source, or mirror mode hiding it).
test("canvas preview is blank exactly when the stage feed is blank", async () => {
  const { cameraPreviewStatus } = await import(
    "../client/src/preview-drag"
  );
  expect(cameraPreviewStatus("none", false)).toBe("blank");
  expect(cameraPreviewStatus("camera", true)).toBe("blank");
  expect(cameraPreviewStatus("video", true)).toBe("blank");
  expect(cameraPreviewStatus("camera", false)).toBe("camera");
  expect(cameraPreviewStatus("video", false)).toBe("video");
  expect(cameraPreviewStatus("photo", false)).toBe("photo");
});

test("preview default anchors are distinct, clamped, and non-overlapping when they fit", async () => {
  const { PREVIEW_KINDS, previewDefaultPosition } = await import(
    "../client/src/preview-drag"
  );
  for (const [w, h] of [
    [390, 844],
    [1280, 800],
  ] as const) {
    const cardW = Math.min(320, w * 0.72);
    const cardH = 191;
    const placed = PREVIEW_KINDS.map((kind) => ({
      kind,
      pos: previewDefaultPosition(kind, w, h, cardW, cardH),
    }));
    for (const { pos } of placed) {
      expect(pos.left).toBeGreaterThanOrEqual(8);
      expect(pos.top).toBeGreaterThanOrEqual(8);
      expect(pos.left + cardW).toBeLessThanOrEqual(w - 8 + 1e-6);
      expect(pos.top + cardH).toBeLessThanOrEqual(h - 8 + 1e-6);
    }
    // No two defaults overlap while the stack fits.
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        const a = placed[i]!.pos;
        const b = placed[j]!.pos;
        const overlaps =
          a.left < b.left + cardW &&
          a.left + cardW > b.left &&
          a.top < b.top + cardH &&
          a.top + cardH > b.top;
        expect(overlaps).toBe(false);
      }
    }
  }

  // Phone: left clamps to the 8px right margin; terminal keeps the bottom
  // anchor and chat/camera stack above it with an 8px gap.
  const phoneW = 390;
  const phoneCardW = Math.min(320, phoneW * 0.72);
  const t = previewDefaultPosition("terminal", phoneW, 844, phoneCardW, 191);
  const c = previewDefaultPosition("chat", phoneW, 844, phoneCardW, 191);
  const cam = previewDefaultPosition("camera", phoneW, 844, phoneCardW, 191);
  expect(t.left).toBeCloseTo(phoneW - phoneCardW - 8, 5);
  expect(t.top).toBe(597);
  expect(c.top).toBe(398);
  expect(cam.top).toBe(199);

  // Desktop: 120px left anchor stays in place; the stack still fits.
  expect(previewDefaultPosition("terminal", 1280, 800, 320, 191)).toEqual({
    left: 120,
    top: 553,
  });
  expect(previewDefaultPosition("chat", 1280, 800, 320, 191)).toEqual({
    left: 120,
    top: 354,
  });
  expect(previewDefaultPosition("camera", 1280, 800, 320, 191)).toEqual({
    left: 120,
    top: 155,
  });

  // Too-short viewport: the stack compresses but all three stay distinct
  // and fully inside the viewport.
  const shortTops = PREVIEW_KINDS.map(
    (kind) =>
      previewDefaultPosition(kind, 390, 568, phoneCardW, 191).top,
  );
  expect(new Set(shortTops).size).toBe(3);
  for (const top of shortTops) {
    expect(top).toBeGreaterThanOrEqual(8);
    expect(top + 191).toBeLessThanOrEqual(568 - 8);
  }
});

test("PreviewShell computes default anchors through previewDefaultPosition", async () => {
  const shell = await readFile(
    join(repoRoot, "client/src/preview-shell.tsx"),
    "utf8",
  );
  expect(shell).toContain("previewDefaultPosition(");
});

// Regression: preview spots are left/top percents, so the chip-sized centre
// presets cannot be used directly as preview spots. "center" must place the
// card's CENTRE at the viewport centre, and corners must clamp to the 8px
// margins.
test("named preview move labels are converted to card-size-aware spots", async () => {
  const {
    PREVIEW_CARD_FALLBACK_HEIGHT,
    previewCardWidthFor,
    previewPositionFromSpot,
    previewSpotForLabel,
  } = await import("../client/src/preview-drag");
  expect(previewSpotForLabel("home", 390, 844)).toBeNull();
  expect(previewSpotForLabel("nope", 390, 844)).toBeUndefined();
  expect(previewSpotForLabel("center", 390, 844)).toEqual({
    x: 14,
    y: 38.7,
  });
  expect(previewSpotForLabel("center", 1280, 800)).toEqual({
    x: 37.5,
    y: 38.1,
  });

  for (const [w, h] of [
    [390, 844],
    [1280, 800],
  ] as const) {
    const cardW = previewCardWidthFor(w);
    const cardH = PREVIEW_CARD_FALLBACK_HEIGHT;
    const centerSpot = previewSpotForLabel("center", w, h, cardW, cardH);
    expect(centerSpot).not.toBeNull();
    expect(centerSpot).not.toBeUndefined();
    const centerPos = previewPositionFromSpot(
      centerSpot!,
      w,
      h,
      cardW,
      cardH,
    );
    expect(Math.abs(centerPos.left + cardW / 2 - w / 2)).toBeLessThan(1);
    expect(Math.abs(centerPos.top + cardH / 2 - h / 2)).toBeLessThan(1);

    for (const [label, want] of [
      ["top-left", { x: 8, y: 8 }],
      ["top-right", { x: w - cardW - 8, y: 8 }],
      ["bottom-left", { x: 8, y: h - cardH - 8 }],
      [
        "bottom-right",
        { x: w - cardW - 8, y: h - cardH - 8 },
      ],
    ] as const) {
      const pos = previewPositionFromSpot(
        previewSpotForLabel(label, w, h, cardW, cardH)!,
        w,
        h,
        cardW,
        cardH,
      );
      expect(pos.left).toBeCloseTo(want.x, 5);
      expect(pos.top).toBeCloseTo(want.y, 5);
    }
  }
});

test("App routes named preview moves through previewSpotForLabel, not chip presets", async () => {
  const app = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  const start = app.indexOf("const applyPreviewSpotLabel");
  const end = app.indexOf("// One handler per registry id", start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  const slice = app.slice(start, end);
  expect(slice).toContain("previewSpotForLabel(");
  expect(slice).not.toContain("CHIP_SPOT_PRESETS");
});
