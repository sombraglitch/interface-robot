// The avatar's terminal.command: only the view-only subset survives
// sanitization, and the executor routes it to the host effect by id.

import { expect, test } from "bun:test";
import {
  ACTION_LIBRARY,
  AVATAR_TERMINAL_COMMANDS,
} from "../upgrades/avatar/action-library";
import {
  executeCommand,
  type AvatarEffects,
} from "../upgrades/avatar/action-executor";
import {
  sanitizeCommands,
  buildRespondPrompt,
  actionLibraryLines,
} from "../upgrades/avatar/server/respond";
import { TERMINAL_COMMANDS } from "../client/src/terminal-commands";

test("the descriptor exists and its subset is view-only", () => {
  const descriptor = ACTION_LIBRARY.find((a) => a.id === "terminal.command");
  expect(descriptor).toBeDefined();
  expect(descriptor?.params?.terminalCommand).toEqual(AVATAR_TERMINAL_COMMANDS);
  // Every avatar-invocable id is a real terminal-window command.
  const all = TERMINAL_COMMANDS.map((c) => c.id);
  for (const id of AVATAR_TERMINAL_COMMANDS) expect(all).toContain(id);
  // No keystroke or session-opening command is avatar-invocable.
  for (const banned of [
    "terminal.esc",
    "terminal.enter",
    "terminal.tab",
    "terminal.ctrl",
    "terminal.openShell",
    "terminal.openOpenCode",
    "terminal.openAgent",
  ]) {
    expect(AVATAR_TERMINAL_COMMANDS).not.toContain(banned);
  }
});

test("sanitize keeps a valid terminal.command and drops keystroke ones", () => {
  const clean = sanitizeCommands([
    {
      command: "terminal.command",
      params: { terminalCommand: "terminal.show" },
    },
    {
      command: "terminal.command",
      params: { terminalCommand: "terminal.putAway" },
    },
    {
      command: "terminal.command",
      params: { terminalCommand: "terminal.esc" },
    },
    {
      command: "terminal.command",
      params: { terminalCommand: "terminal.openOpenCode" },
    },
    { command: "terminal.command", params: {} },
  ]);
  const terminal = clean.filter((a) => a.command === "terminal.command");
  expect(terminal.map((a) => a.params?.terminalCommand)).toEqual([
    "terminal.show",
    "terminal.putAway",
  ]);
});

test("the direct-talk prompt lists skills compactly and states the camera rule", () => {
  const prompt = buildRespondPrompt({ transcript: "open the camera please" });
  // Discoverable: every library id appears, camera ones included.
  for (const a of ACTION_LIBRARY) expect(prompt).toContain(a.id);
  expect(prompt).toContain("camera.on");
  expect(prompt).toContain("camera.off");
  // The explicit-ask caution is in the instructions.
  expect(prompt).toContain("only when they explicitly asked");
  // Not cluttered: compact lines, not the pretty-printed JSON dump.
  expect(prompt).not.toContain('"group":');
  expect(actionLibraryLines().length).toBeLessThan(
    JSON.stringify(ACTION_LIBRARY, null, 2).length,
  );
});

test("the executor routes terminal.command to the host effect by id", () => {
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
    basketChip: noop, runBasketCommand: noop,
    runTerminalCommand: (id) => seen.push(id),
    runDockCommand: noop,
    runCanvasCommand: noop,
    runCameraCommand: noop,
    runChatCommand: noop, runMenuCommand: noop,
    runPreviewCommand: noop,
    runInputBarCommand: noop,
    runWidgetCommand: noop,
  };
  expect(
    executeCommand(
      {
        command: "terminal.command",
        params: { terminalCommand: "terminal.clip" },
      },
      effects,
    ),
  ).toBe(true);
  // Bare commands drop at the executor too — no invented default id.
  expect(executeCommand({ command: "terminal.command" }, effects)).toBe(false);
  expect(seen).toEqual(["terminal.clip"]);
});
