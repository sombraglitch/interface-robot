// Canvas commands: the meta table, the avatar's show/hide/toggle subset
// through the sanitizer, and executor routing. Clear is never avatar-held.

import { expect, test } from "bun:test";
import {
  CANVAS_COMMANDS,
  CANVAS_COMMAND_EVENT,
  canvasCommandMeta,
} from "../client/src/canvas-commands";
import {
  ACTION_LIBRARY,
  AVATAR_CANVAS_COMMANDS,
} from "../upgrades/avatar/action-library";
import {
  executeCommand,
  type AvatarEffects,
} from "../upgrades/avatar/action-executor";
import { sanitizeCommands } from "../upgrades/avatar/server/respond";

test("canvas command ids are unique with labels and arias", () => {
  const ids = CANVAS_COMMANDS.map((c) => c.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const c of CANVAS_COMMANDS) {
    expect(c.id).toMatch(/^canvas\.[a-z]+$/);
    expect(c.label.length).toBeGreaterThan(0);
    expect(c.aria.length).toBeGreaterThan(0);
  }
  expect(canvasCommandMeta("canvas.nope")).toBeUndefined();
  expect(CANVAS_COMMAND_EVENT).toBe("interface-robot:canvas-command");
});

test("the descriptor's subset is show/hide/toggle only, never clear", () => {
  const descriptor = ACTION_LIBRARY.find((a) => a.id === "canvas.command");
  expect(descriptor?.params?.canvasCommand).toEqual(AVATAR_CANVAS_COMMANDS);
  expect(AVATAR_CANVAS_COMMANDS).toEqual([
    "canvas.show",
    "canvas.hide",
    "canvas.toggle",
  ]);
  expect(AVATAR_CANVAS_COMMANDS).not.toContain("canvas.clear");
});

test("sanitize keeps show/hide/toggle and drops clear and bare commands", () => {
  const clean = sanitizeCommands([
    { command: "canvas.command", params: { canvasCommand: "canvas.hide" } },
    { command: "canvas.command", params: { canvasCommand: "canvas.clear" } },
    { command: "canvas.command", params: {} },
  ]);
  const canvas = clean.filter((a) => a.command === "canvas.command");
  expect(canvas.map((a) => a.params?.canvasCommand)).toEqual(["canvas.hide"]);
});

test("the executor routes canvas.command to the host effect by id", () => {
  const seen: string[] = [];
  const noop = () => {};
  const effects: AvatarEffects = {
    setEmotion: noop,
    look: noop,
    spin: noop,
    bounce: noop,
    squish: noop,
    glitch: noop,
    hearts: noop,
    ripple: noop,
    glowPulse: noop,
    setSize: noop,
    moveTo: noop,
    setSkin: noop,
    moveChip: noop,
    recolorChip: noop,
    basketChip: noop,
    runTerminalCommand: noop,
    runDockCommand: noop,
    runCanvasCommand: (id) => seen.push(id),
    runCameraCommand: noop,
    runChatCommand: noop,
  };
  expect(
    executeCommand(
      { command: "canvas.command", params: { canvasCommand: "canvas.toggle" } },
      effects,
    ),
  ).toBe(true);
  expect(executeCommand({ command: "canvas.command" }, effects)).toBe(true);
  expect(seen).toEqual(["canvas.toggle", "canvas.show"]);
});
