// Input-bar piece commands: the registry table, App's handler-record
// pin, voice affordances, and the orb subset (explicit-ask only —
// hide/show/move/recolor the ACTUAL bar, never a preview copy).

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  INPUTBAR_COMMANDS,
  INPUTBAR_COMMAND_EVENT,
  inputbarCommandMeta,
} from "../client/src/inputbar-commands";
import { centerSpotFromRect } from "../client/src/preview-drag";

const repoRoot = join(import.meta.dir, "..");

test("input bar command ids are unique with labels and arias", () => {
  const ids = INPUTBAR_COMMANDS.map((c) => c.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const c of INPUTBAR_COMMANDS) {
    expect(c.id).toMatch(/^inputbar\.[a-z]+$/);
    expect(c.label.length).toBeGreaterThan(0);
    expect(c.aria.length).toBeGreaterThan(0);
  }
  expect(inputbarCommandMeta("inputbar.nope")).toBeUndefined();
  expect(INPUTBAR_COMMAND_EVENT).toBe("interface-robot:inputbar-command");
});

test("every registry id has exactly one App handler (and vice versa)", async () => {
  const src = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  const start = src.indexOf("const inputBarCommandHandlers");
  expect(start).toBeGreaterThan(-1);
  const end = src.indexOf("\n  };", start);
  expect(end).toBeGreaterThan(start);
  const handlerIds = [
    ...src.slice(start, end).matchAll(/"(inputbar\.[a-z]+)":/g),
  ].map((m) => m[1]!);
  expect(new Set(handlerIds).size).toBe(handlerIds.length);
  expect([...handlerIds].sort()).toEqual(INPUTBAR_COMMANDS.map((c) => c.id).sort());
  // The seam gates on the registry meta before dispatching.
  expect(src).toContain("inputbarCommandMeta(detail.command)");
});

test("affordances are wired: voice phrases, drag grip, restore pill", async () => {
  const src = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  // Voice dispatches through the seam ref.
  expect(src).toContain('runInputBarCommandRef.current("inputbar.hide")');
  expect(src).toContain('runInputBarCommandRef.current("inputbar.show")');
  expect(src).toContain('"inputbar.move"');
  expect(src).toContain('"inputbar.recolor"');
  // The grip moves the actual bar; the pill restores it when hidden.
  expect(src).toContain('aria-label="Move input bar"');
  expect(src).toContain("onInputBarGripDown");
  expect(src).toContain('aria-label="Show input bar"');
});

test("centerSpotFromRect converts a measured rect to percents", () => {
  expect(
    centerSpotFromRect({ left: 100, top: 50, width: 400, height: 100 }, 800, 600),
  ).toEqual({ x: 37.5, y: 16.7 });
  expect(
    centerSpotFromRect({ left: 0, top: 0, width: 800, height: 600 }, 800, 600),
  ).toEqual({ x: 50, y: 50 });
});

test("orb input-bar subset is explicit-ask only and value-checked", async () => {
  const { ACTION_LIBRARY, AVATAR_INPUTBAR_COMMANDS } = await import(
    "../upgrades/avatar/action-library"
  );
  const { sanitizeCommands, buildRespondPrompt } = await import(
    "../upgrades/avatar/server/respond"
  );
  const { executeCommand } = await import(
    "../upgrades/avatar/action-executor"
  );

  expect(AVATAR_INPUTBAR_COMMANDS).toEqual([
    "inputbar.hide",
    "inputbar.show",
    "inputbar.move",
    "inputbar.recolor",
  ]);
  const descriptor = ACTION_LIBRARY.find((a) => a.id === "inputbar.command");
  expect(descriptor?.params?.inputBarCommand).toEqual(AVATAR_INPUTBAR_COMMANDS);
  expect(descriptor?.params?.spot).toBeDefined();
  expect(descriptor?.params?.color).toBeDefined();
  for (const id of AVATAR_INPUTBAR_COMMANDS) {
    expect(inputbarCommandMeta(id)?.id).toBe(id);
  }
  const prompt = buildRespondPrompt({ transcript: "hide the input bar" });
  expect(prompt).toContain("Input-bar caution");
  expect(prompt).toContain("there is no preview copy of it");

  const cmd = (inputBarCommand: string, extra?: object) =>
    ({ command: "inputbar.command", params: { inputBarCommand, ...extra } }) as never;
  const only = (list: unknown[]) =>
    (list as Array<{ params?: { inputBarCommand?: string } }>).filter(
      (a) => a.params?.inputBarCommand,
    );
  // Explicit ask: hide/show pass bare; move/recolor pass with values.
  expect(only(sanitizeCommands([cmd("inputbar.hide")], { explicitAsk: true })).map((a) => a.params?.inputBarCommand)).toEqual(["inputbar.hide"]);
  expect(only(sanitizeCommands([cmd("inputbar.move", { spot: "top-left" })], { explicitAsk: true })).map((a) => a.params?.inputBarCommand)).toEqual(["inputbar.move"]);
  expect(only(sanitizeCommands([cmd("inputbar.recolor", { color: "pink" })], { explicitAsk: true })).map((a) => a.params?.inputBarCommand)).toEqual(["inputbar.recolor"]);
  // Missing values drop (no invented defaults).
  expect(only(sanitizeCommands([cmd("inputbar.move")], { explicitAsk: true }))).toEqual([]);
  expect(only(sanitizeCommands([cmd("inputbar.recolor")], { explicitAsk: true }))).toEqual([]);
  // No explicit ask / observer: stripped.
  expect(only(sanitizeCommands([cmd("inputbar.hide")]))).toEqual([]);
  expect(only(sanitizeCommands([cmd("inputbar.hide")], { observer: true }))).toEqual([]);
  expect(only(sanitizeCommands([cmd("inputbar.explode")], { explicitAsk: true }))).toEqual([]);

  // Executor routes with the value; bare move/recolor drop.
  const seen: Array<[string, string | undefined]> = [];
  const noop = () => {};
  const effects = {
    setEmotion: noop, look: noop, spin: noop, bounce: noop, squish: noop,
    glitch: noop, hearts: noop, ripple: noop, glowPulse: noop, setSize: noop,
    moveTo: noop, setSkin: noop, moveChip: noop, recolorChip: noop,
    basketChip: noop, runTerminalCommand: noop, runDockCommand: noop,
    runCanvasCommand: noop, runCameraCommand: noop, runChatCommand: noop,
    runPreviewCommand: noop,
    runInputBarCommand: (id: string, value?: string) => seen.push([id, value]),
  };
  expect(executeCommand(cmd("inputbar.move", { spot: "center" }) as never, effects as never)).toBe(true);
  expect(executeCommand(cmd("inputbar.move") as never, effects as never)).toBe(false);
  expect(executeCommand(cmd("inputbar.recolor", { color: "blue" }) as never, effects as never)).toBe(true);
  expect(executeCommand({ command: "inputbar.command", params: {} } as never, effects as never)).toBe(false);
  expect(seen).toEqual([
    ["inputbar.move", "center"],
    ["inputbar.recolor", "blue"],
  ]);
});
