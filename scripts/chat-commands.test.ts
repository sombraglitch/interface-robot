// Chat commands: the meta table, the avatar's navigation-only subset
// through the sanitizer, and executor routing. Toggle stays user/chip-only.

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  CHAT_COMMANDS,
  CHAT_COMMAND_EVENT,
  chatCommandMeta,
} from "../client/src/chat-commands";

const repoRoot = join(import.meta.dir, "..");
import {
  ACTION_LIBRARY,
  AVATAR_CHAT_COMMANDS,
} from "../upgrades/avatar/action-library";
import {
  executeCommand,
  type AvatarEffects,
} from "../upgrades/avatar/action-executor";
import { sanitizeCommands } from "../upgrades/avatar/server/respond";
import { cappedString } from "../server/src/actions/shared";

test("cappedString marks truncation with an ellipsis at the cap", () => {
  const schema = cappedString(10, 1);
  expect(schema.parse("short")).toBe("short");
  expect(schema.parse("0123456789")).toBe("0123456789");
  const clipped = schema.parse("0123456789ABCDEF");
  expect(clipped).toBe("012345678…");
  expect(clipped.length).toBe(10);
});

test("chat command ids are unique with labels and arias", () => {
  const ids = CHAT_COMMANDS.map((c) => c.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const c of CHAT_COMMANDS) {
    expect(c.id).toMatch(/^(chat|transcript)\.[a-z]+$/);
    expect(c.label.length).toBeGreaterThan(0);
    expect(c.aria.length).toBeGreaterThan(0);
  }
  expect(chatCommandMeta("chat.nope")).toBeUndefined();
  expect(CHAT_COMMAND_EVENT).toBe("interface-robot:chat-command");
});

test("the avatar subset is navigation only — no toggle, no map, no send", () => {
  const descriptor = ACTION_LIBRARY.find((a) => a.id === "chat.command");
  expect(descriptor?.params?.chatCommand).toEqual(AVATAR_CHAT_COMMANDS);
  expect(AVATAR_CHAT_COMMANDS).toEqual([
    "chat.show",
    "chat.hide",
    "transcript.show",
    "transcript.hide",
  ]);
  expect(AVATAR_CHAT_COMMANDS).not.toContain("chat.toggle");
});

test("sanitize keeps navigation ids and drops toggle and bare commands", () => {
  const clean = sanitizeCommands([
    { command: "chat.command", params: { chatCommand: "chat.show" } },
    { command: "chat.command", params: { chatCommand: "transcript.hide" } },
    { command: "chat.command", params: { chatCommand: "chat.toggle" } },
    { command: "chat.command", params: { chatCommand: "map.show" } },
    { command: "chat.command", params: {} },
  ]);
  const chat = clean.filter((a) => a.command === "chat.command");
  expect(chat.map((a) => a.params?.chatCommand)).toEqual([
    "chat.show",
    "transcript.hide",
  ]);
});

// Pin (menu-registry style): every table row is handled in App's chat
// handler record, and vice versa. The Record<ChatCommandId, …> already
// makes a missing handler a compile error; this pin also catches a
// handler key with no registry row behind it.
test("every registry id has exactly one App handler (and vice versa)", async () => {
  const src = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  const start = src.indexOf("const chatCommandHandlers");
  expect(start).toBeGreaterThan(-1);
  const end = src.indexOf("\n  };", start);
  expect(end).toBeGreaterThan(start);
  const handlerIds = [
    ...src.slice(start, end).matchAll(/"((?:chat|transcript)\.[a-z]+)":/g),
  ].map((m) => m[1]!);
  expect(new Set(handlerIds).size).toBe(handlerIds.length);
  expect([...handlerIds].sort()).toEqual(CHAT_COMMANDS.map((c) => c.id).sort());
});

test("the executor routes chat.command and drops bare ones", () => {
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
    runTerminalCommand: noop,
    runDockCommand: noop,
    runCanvasCommand: noop,
    runCameraCommand: noop,
    runChatCommand: (id) => seen.push(id), runMenuCommand: noop,
    runPreviewCommand: noop,
    runInputBarCommand: noop,
    runWidgetCommand: noop,
  };
  expect(
    executeCommand(
      { command: "chat.command", params: { chatCommand: "chat.show" } },
      effects,
    ),
  ).toBe(true);
  expect(executeCommand({ command: "chat.command" }, effects)).toBe(false);
  expect(seen).toEqual(["chat.show"]);
});
