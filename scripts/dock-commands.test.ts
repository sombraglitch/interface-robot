// Dock/library command registry: one ops definition shared by the server
// catalog and pinned against the client exec implementations, the dock
// dispatch ids, and the avatar's view-only dock.command subset.

import { expect, test } from "bun:test";
import {
  DOCK_COMMANDS,
  DOCK_COMMAND_EVENT,
  dockCommandMeta,
} from "../client/src/dock-commands";
import {
  LIBRARY_AGENT_OPS,
  LIBRARY_APP_IDS,
  LIBRARY_INTERNAL_OPS,
} from "../client/src/library-commands";
import { LIBRARY_APPS } from "../client/src/library";
import { LIBRARY_CATALOG } from "../server/src/actions/dock";
import { AVATAR_DOCK_COMMANDS } from "../upgrades/avatar/action-library";
import {
  executeCommand,
  type AvatarEffects,
} from "../upgrades/avatar/action-executor";
import { sanitizeCommands } from "../upgrades/avatar/server/respond";

test("dock command ids are unique with labels and arias", () => {
  const ids = DOCK_COMMANDS.map((c) => c.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const c of DOCK_COMMANDS) {
    expect(c.id).toMatch(/^dock\.[a-z]+$/);
    expect(c.label.length).toBeGreaterThan(0);
    expect(c.aria.length).toBeGreaterThan(0);
  }
  expect(dockCommandMeta("dock.nope")).toBeUndefined();
  expect(DOCK_COMMAND_EVENT).toBe("interface-robot:dock-command");
});

test("the server catalog validates exactly the shared ops registry", () => {
  for (const id of LIBRARY_APP_IDS) {
    const entry = LIBRARY_CATALOG.find((a) => a.id === id);
    expect(entry?.ops).toEqual([...LIBRARY_AGENT_OPS[id]]);
    // Internal ops are never agent-invocable.
    for (const op of LIBRARY_INTERNAL_OPS[id]) {
      expect(entry?.ops).not.toContain(op);
    }
  }
});

test("every registered op has a client exec branch", () => {
  for (const id of LIBRARY_APP_IDS) {
    const app = LIBRARY_APPS.find((a) => a.id === id);
    expect(app, id).toBeDefined();
    const js = app!.slots.js;
    for (const op of [...LIBRARY_AGENT_OPS[id], ...LIBRARY_INTERNAL_OPS[id]]) {
      expect(js, `${id}:${op}`).toMatch(new RegExp(`a\\.op === '${op}'`));
    }
  }
});

test("sanitize keeps view-only dock commands and drops list switches", () => {
  const clean = sanitizeCommands([
    { command: "dock.command", params: { dockCommand: "dock.open" } },
    { command: "dock.command", params: { dockCommand: "dock.library" } },
    { command: "dock.command", params: { dockCommand: "dock.windows" } },
    { command: "dock.command", params: {} },
  ]);
  const dock = clean.filter((a) => a.command === "dock.command");
  expect(dock.map((a) => a.params?.dockCommand)).toEqual(["dock.open"]);
  expect(AVATAR_DOCK_COMMANDS).toEqual(["dock.open", "dock.close"]);
});

test("the executor routes dock.command to the host effect by id", () => {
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
    runDockCommand: (id) => seen.push(id),
    runCanvasCommand: noop,
    runCameraCommand: noop,
    runChatCommand: noop,
  };
  expect(
    executeCommand(
      { command: "dock.command", params: { dockCommand: "dock.close" } },
      effects,
    ),
  ).toBe(true);
  expect(executeCommand({ command: "dock.command" }, effects)).toBe(true);
  expect(seen).toEqual(["dock.close", "dock.open"]);
});
