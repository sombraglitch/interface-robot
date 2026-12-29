// Basket tray commands: the hide/show/move/recolor table, App's typed
// handler record, the avatar's explicit-ask subset, sanitizer/executor
// routing, and the awareness context.

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  BASKET_COMMANDS,
  BASKET_COMMAND_EVENT,
  basketCommandMeta,
} from "../client/src/basket-commands";
import {
  ACTION_LIBRARY,
  AVATAR_BASKET_COMMANDS,
  CHIP_COLORS,
  CHIP_SPOT_LABELS,
} from "../upgrades/avatar/action-library";
import {
  executeCommand,
  type AvatarEffects,
} from "../upgrades/avatar/action-executor";
import {
  buildRespondPrompt,
  sanitizeCommands,
} from "../upgrades/avatar/server/respond";

const repoRoot = join(import.meta.dir, "..");

test("basket tray command ids are unique with labels and arias", () => {
  const ids = BASKET_COMMANDS.map((c) => c.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const c of BASKET_COMMANDS) {
    expect(c.id).toMatch(/^basket\.tray\.(hide|show|move|recolor)$/);
    expect(c.label.length).toBeGreaterThan(0);
    expect(c.aria.length).toBeGreaterThan(0);
  }
  expect(basketCommandMeta("basket.nope")).toBeUndefined();
  expect(basketCommandMeta("basket.tray.hide")?.id).toBe("basket.tray.hide");
  expect(BASKET_COMMAND_EVENT).toBe("interface-robot:basket-command");
});

test("every registry id has exactly one App handler (and vice versa)", async () => {
  const src = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  const start = src.indexOf("const basketCommandHandlers");
  expect(start).toBeGreaterThan(-1);
  const end = src.indexOf("\n  };", start);
  expect(end).toBeGreaterThan(start);
  const handlerIds = [
    ...src.slice(start, end).matchAll(/"(basket\.[a-z.]+)":/g),
  ].map((m) => m[1]!);
  expect(new Set(handlerIds).size).toBe(handlerIds.length);
  expect([...handlerIds].sort()).toEqual(BASKET_COMMANDS.map((c) => c.id).sort());
  expect(src).toContain("basketCommandMeta(detail.command)");
  expect(src).toContain("persistBasketTrayHidden(true)");
  expect(src).toContain("persistBasketTrayHidden(false)");
  expect(src).toContain("persistBasketTraySpot(preset)");
  expect(src).toContain('name === "default" ? null : name');
  expect(src).toContain("BASKET_COMMAND_EVENT");
  // Awareness: the orb's host context carries the basket/tray state.
  expect(src).toContain("chips: chipBasket,");
  expect(src).toContain("trayHidden: chipBasketTrayHidden,");
  expect(src).toContain("trayColor: basketTrayColor ?? \"default\"");
});

test("AvatarOrb routes basket commands and values through the event seam", async () => {
  const orb = await readFile(
    join(repoRoot, "upgrades/avatar/AvatarOrb.tsx"),
    "utf8",
  );
  expect(orb).toContain("BASKET_COMMAND_EVENT");
  expect(orb).toContain("runBasketCommand:");
  expect(orb).toContain("detail: { command, value }");
});

test("orb basket tray subset is explicit-ask only and value-checked", async () => {
  expect(AVATAR_BASKET_COMMANDS).toEqual([
    "basket.tray.hide",
    "basket.tray.show",
    "basket.tray.move",
    "basket.tray.recolor",
  ]);
  const descriptor = ACTION_LIBRARY.find((a) => a.id === "basket.command");
  expect(descriptor?.params?.basketCommand).toEqual(AVATAR_BASKET_COMMANDS);
  expect(descriptor?.params?.spot).toEqual(CHIP_SPOT_LABELS);
  expect(descriptor?.params?.color).toEqual(CHIP_COLORS);
  for (const id of AVATAR_BASKET_COMMANDS) {
    expect(basketCommandMeta(id)?.id).toBe(id);
  }
  const prompt = buildRespondPrompt({ transcript: "hide the basket tray" });
  expect(prompt).toContain("Basket-tray caution");
  expect(prompt).toContain("basket.tray.hide");
  expect(prompt).toContain("basket.tray.move requires spot");
  expect(prompt).toContain("basket.tray.recolor requires color");
  expect(prompt).toContain(
    "chips.basket put/take still works while the tray is hidden",
  );
  const aware = buildRespondPrompt({
    transcript: "where is the basket tray?",
    hostContext: { basket: { trayHidden: true, trayColor: "pink" } },
  });
  expect(aware).toContain("For basket, chips lists the basketed chips in order");

  const cmd = (basketCommand: string, extra: Record<string, string> = {}) =>
    ({
      command: "basket.command",
      params: { basketCommand, ...extra },
    }) as never;
  // Explicit ask (direct talk): hide/show need no value; move/recolor
  // require their value.
  expect(
    sanitizeCommands([cmd("basket.tray.hide")], { explicitAsk: true })
      .filter((a) => a.command === "basket.command")
      .map((a) => a.params?.basketCommand),
  ).toEqual(["basket.tray.hide"]);
  expect(
    sanitizeCommands([cmd("basket.tray.show")], { explicitAsk: true })
      .filter((a) => a.command === "basket.command")
      .map((a) => a.params?.basketCommand),
  ).toEqual(["basket.tray.show"]);
  expect(
    sanitizeCommands([cmd("basket.tray.move", { spot: "top-left" })], {
      explicitAsk: true,
    })
      .filter((a) => a.command === "basket.command")
      .map((a) => [a.params?.basketCommand, a.params?.spot]),
  ).toEqual([["basket.tray.move", "top-left"]]);
  expect(
    sanitizeCommands([cmd("basket.tray.recolor", { color: "pink" })], {
      explicitAsk: true,
    })
      .filter((a) => a.command === "basket.command")
      .map((a) => [a.params?.basketCommand, a.params?.color]),
  ).toEqual([["basket.tray.recolor", "pink"]]);
  // Missing values drop; no invented defaults.
  expect(
    sanitizeCommands([cmd("basket.tray.move")], { explicitAsk: true }).filter(
      (a) => a.command === "basket.command",
    ),
  ).toEqual([]);
  expect(
    sanitizeCommands([cmd("basket.tray.recolor")], { explicitAsk: true }).filter(
      (a) => a.command === "basket.command",
    ),
  ).toEqual([]);
  // Without explicit ask / observer / invalid / bare: stripped.
  expect(
    sanitizeCommands([cmd("basket.tray.hide")]).filter(
      (a) => a.command === "basket.command",
    ),
  ).toEqual([]);
  expect(
    sanitizeCommands([cmd("basket.tray.hide")], { observer: true }).filter(
      (a) => a.command === "basket.command",
    ),
  ).toEqual([]);
  expect(
    sanitizeCommands([cmd("basket.tray.explode")], { explicitAsk: true }).filter(
      (a) => a.command === "basket.command",
    ),
  ).toEqual([]);
  expect(
    sanitizeCommands([{ command: "basket.command" }], { explicitAsk: true }).filter(
      (a) => a.command === "basket.command",
    ),
  ).toEqual([]);

  // Executor routes by id and value; move/recolor without a value drop.
  const seen: Array<[string, string | undefined]> = [];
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
    runBasketCommand: (id, value) => seen.push([id, value]),
    runTerminalCommand: noop,
    runDockCommand: noop,
    runCanvasCommand: noop,
    runCameraCommand: noop,
    runChatCommand: noop, runMenuCommand: noop,
    runPreviewCommand: noop,
    runInputBarCommand: noop,
    runWidgetCommand: noop,
  };
  expect(executeCommand(cmd("basket.tray.hide") as never, effects)).toBe(true);
  expect(
    executeCommand(
      cmd("basket.tray.move", { spot: "center" }) as never,
      effects,
    ),
  ).toBe(true);
  expect(
    executeCommand(
      cmd("basket.tray.recolor", { color: "blue" }) as never,
      effects,
    ),
  ).toBe(true);
  expect(executeCommand(cmd("basket.tray.move") as never, effects)).toBe(false);
  expect(executeCommand(cmd("basket.tray.recolor") as never, effects)).toBe(
    false,
  );
  expect(executeCommand({ command: "basket.command" } as never, effects)).toBe(
    false,
  );
  expect(seen).toEqual([
    ["basket.tray.hide", undefined],
    ["basket.tray.move", "center"],
    ["basket.tray.recolor", "blue"],
  ]);
});
