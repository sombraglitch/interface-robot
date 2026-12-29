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
  LIBRARY_REQUIRED_PARAMS,
} from "../client/src/library-commands";
import { LIBRARY_APPS } from "../client/src/library";
// normalizeChainScript (client/src/tab-chains.ts) is covered by the
// browser throwaway checks instead: importing it here pulls
// app-shared.tsx into the server tsconfig (no JSX).
import {
  LIBRARY_CATALOG,
  cleanChainScript,
  cleanLibraryResult,
} from "../server/src/actions/dock";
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

// Reverse pin: the client apps and the server catalog carry EXACTLY the
// registered app ids — no app outside the registry, none missing from it.
test("client apps and server catalog ids match the registry exactly", () => {
  expect(LIBRARY_APPS.map((a) => a.id).sort()).toEqual(
    [...LIBRARY_APP_IDS].sort(),
  );
  expect(LIBRARY_CATALOG.map((a) => a.id).sort()).toEqual(
    [...LIBRARY_APP_IDS].sort(),
  );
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

test("required params are a subset of agent ops, pinned per app", () => {
  for (const id of LIBRARY_APP_IDS) {
    for (const [op, fields] of Object.entries(LIBRARY_REQUIRED_PARAMS[id])) {
      expect(LIBRARY_AGENT_OPS[id]).toContain(op);
      for (const f of fields ?? []) {
        expect(["expression", "text", "seconds", "url"]).toContain(f);
      }
    }
  }
  expect(LIBRARY_REQUIRED_PARAMS.calculator).toEqual({
    calculate: ["expression"],
  });
  expect(LIBRARY_REQUIRED_PARAMS.timer).toEqual({
    start: ["seconds"],
    set: ["seconds"],
  });
  expect(LIBRARY_REQUIRED_PARAMS.weather).toEqual({});
});

test("cleanLibraryResult drops actions missing required fields", () => {
  const act = (a: Record<string, unknown>) =>
    cleanLibraryResult(null, a as never).libraryAction;
  // calculate needs an expression
  expect(act({ appId: "calculator", op: "calculate" })).toBeNull();
  expect(act({ appId: "calculator", op: "calculate", expression: "  " })).toBeNull();
  expect(
    act({ appId: "calculator", op: "calculate", expression: "12*8" })?.expression,
  ).toBe("12*8");
  // notes append/note need non-empty text; replace needs the field
  // present ("" stays, as a deliberate clear-the-pad).
  expect(act({ appId: "notes", op: "append" })).toBeNull();
  expect(act({ appId: "notes", op: "note", text: "hi" })?.text).toBe("hi");
  expect(act({ appId: "notes", op: "replace" })).toBeNull();
  expect(act({ appId: "notes", op: "replace", text: "" })?.text).toBe("");
  expect(act({ appId: "notes", op: "read" })).not.toBeNull();
  // timer seconds: missing/zero/sub-second rounding to 0 all drop;
  // 0.6 rounds to a real 1s.
  expect(act({ appId: "timer", op: "start" })).toBeNull();
  expect(act({ appId: "timer", op: "start", seconds: 0 })).toBeNull();
  expect(act({ appId: "timer", op: "set", seconds: 0.4 })).toBeNull();
  expect(act({ appId: "timer", op: "set", seconds: 0.6 })?.seconds).toBe(1);
  expect(act({ appId: "timer", op: "start", seconds: 300 })?.seconds).toBe(300);
  expect(act({ appId: "timer", op: "read" })).not.toBeNull();
  // media load needs a url field; ask needs text.
  expect(act({ appId: "media", op: "load" })).toBeNull();
  expect(
    act({ appId: "media", op: "load", url: "https://youtu.be/x" })?.url,
  ).toBe("https://youtu.be/x");
  expect(act({ appId: "media", op: "ask" })).toBeNull();
  expect(act({ appId: "media", op: "ask", text: "what?" })?.text).toBe("what?");
  expect(act({ appId: "media", op: "open" })).not.toBeNull();
  // weather needs nothing.
  expect(act({ appId: "weather", op: "check" })).not.toBeNull();
  // Unknown op / internal op still drop before the params check.
  expect(act({ appId: "notes", op: "appendProof", text: "x" })).toBeNull();
});

test("cleanChainScript rejects a sub-second rounding to zero", () => {
  const base = {
    appId: "timer",
    op: "start",
    seconds: 0.4,
    chain: {
      version: 1 as const,
      steps: [
        { app: "timer" as const, op: "start", seconds: 0.4 },
        { app: "notes" as const, op: "append", text: "done" },
      ],
    },
  };
  expect(cleanChainScript(base as never)).toBeNull();
  expect(
    cleanChainScript({
      ...base,
      seconds: 300,
      chain: {
        version: 1 as const,
        steps: [
          { app: "timer" as const, op: "start", seconds: 300 },
          { app: "notes" as const, op: "append", text: "done" },
        ],
      },
    } as never)?.steps[0]?.seconds,
  ).toBe(300);
});

test("exec fallthroughs name the missing field instead of a generic open", () => {
  const jsOf = (id: string) =>
    LIBRARY_APPS.find((a) => a.id === id)!.slots.js;
  expect(jsOf("calculator")).toContain("needs an expression");
  expect(jsOf("notes")).toContain("needs text");
  expect(jsOf("timer")).toContain("needs a length in seconds");
  expect(jsOf("timer")).not.toContain("return 'Timer started.'");
  expect(jsOf("media")).toContain("needs a link to load");
  expect(jsOf("weather")).toContain("humidity");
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
    basketChip: noop, runBasketCommand: noop,
    runTerminalCommand: noop,
    runDockCommand: (id) => seen.push(id),
    runCanvasCommand: noop,
    runCameraCommand: noop,
    runChatCommand: noop, runMenuCommand: noop,
    runPreviewCommand: noop,
    runInputBarCommand: noop,
    runWidgetCommand: noop,
  };
  expect(
    executeCommand(
      { command: "dock.command", params: { dockCommand: "dock.close" } },
      effects,
    ),
  ).toBe(true);
  expect(executeCommand({ command: "dock.command" }, effects)).toBe(false);
  expect(seen).toEqual(["dock.close"]);
});
