// Avatar self-commands (skin/size) as registry: descriptor enums match the
// sanitizer, invalid values drop, the executor routes them, and mute stays
// deliberately unregistered (user-owned: chip tap, poke, menu row, voice).

import { expect, test } from "bun:test";
import {
  ACTION_LIBRARY,
  SIZE_LABELS,
  SKIN_IDS,
} from "../upgrades/avatar/action-library";
import {
  executeCommand,
  type AvatarEffects,
} from "../upgrades/avatar/action-executor";
import {
  AVATAR_OBSERVER_COMMANDS,
  sanitizeCommands,
} from "../upgrades/avatar/server/respond";
import { CONTROL_REGISTRY } from "../client/src/registry";

function effects(capture: (kind: string, value: string) => void): AvatarEffects {
  const noop = () => {};
  return {
    setEmotion: noop,
    look: noop,
    spin: noop,
    bounce: noop,
    squish: noop,
    glitch: noop,
    hearts: noop,
    ripple: noop,
    glowPulse: noop,
    setSize: (size) => capture("size", size),
    moveTo: noop,
    setSkin: (skin) => capture("skin", skin),
    moveChip: noop,
    recolorChip: noop,
    basketChip: noop, runBasketCommand: noop,
    runTerminalCommand: noop,
    runDockCommand: noop,
    runCanvasCommand: noop,
    runCameraCommand: noop,
    runChatCommand: noop, runMenuCommand: noop,
    runPreviewCommand: noop,
    runInputBarCommand: noop,
    runWidgetCommand: noop,
  };
}

test("skin and size descriptors carry the closed enums", () => {
  const skin = ACTION_LIBRARY.find((a) => a.id === "skin.set");
  expect(skin?.params?.skin).toEqual(SKIN_IDS);
  const size = ACTION_LIBRARY.find((a) => a.id === "body.set_size");
  expect(size?.params?.size).toEqual(SIZE_LABELS);
});

test("App validates skins through the registry check, and scale events pair up", async () => {
  const app = await Bun.file(
    new URL("../client/src/App.tsx", import.meta.url),
  ).text();
  const orb = await Bun.file(
    new URL("../upgrades/avatar/AvatarOrb.tsx", import.meta.url),
  ).text();
  // No hand-rolled skin-id lists left in App hydration/listener.
  expect(app).not.toContain('saved === "retro"');
  expect(app).not.toContain('next === "orb"');
  expect(app).toContain("isSkinId(saved)");
  expect(app).toContain("isSkinId(next)");
  // The live-scale seam exists on both sides with the same event name.
  expect(app).toContain("interface-robot:set-avatar-scale");
  expect(orb).toContain("interface-robot:set-avatar-scale");
  expect(orb).toContain("interface-robot:set-avatar-skin");
});

test("no mute descriptor exists — mute stays the user's switch", () => {
  for (const a of ACTION_LIBRARY) {
    expect(a.id.toLowerCase()).not.toContain("mute");
  }
  // The menu registry owns the mute row; its value persists in shell_layout.
  const row = CONTROL_REGISTRY.find((c) => c.id === "avatar-mute");
  expect(row?.tab).toBe("settings");
  expect(row?.kind).toBe("toggle");
  expect(row?.persisted).toBe(true);
});

test("sanitize drops invalid skin/size values, keeps valid ones", () => {
  // (Sanitize caps at 3 commands including the guaranteed face line, so
  // skin and size fixtures go through separately.)
  const skins = sanitizeCommands([
    { command: "skin.set", params: { skin: "3d" } },
    { command: "skin.set", params: { skin: "hologram" } },
  ]).filter((a) => a.command === "skin.set");
  expect(skins[0]?.params?.skin).toBe("3d");
  expect(skins[1]?.params?.skin).toBeUndefined();
  const sizes = sanitizeCommands([
    { command: "body.set_size", params: { size: "huge" } },
    { command: "body.set_size", params: { size: "enormous" } },
  ]).filter((a) => a.command === "body.set_size");
  expect(sizes[0]?.params?.size).toBe("huge");
  expect(sizes[1]?.params?.size).toBeUndefined();
});

test("observer sanitize keeps expression only and strips every mutation", () => {
  const out = sanitizeCommands(
    [
      { command: "chips.basket", params: { chip: "dock", basket: "put" } },
      { command: "dock.command", params: { dockCommand: "dock.open" } },
      { command: "canvas.command", params: { canvasCommand: "canvas.hide" } },
      { command: "chat.command", params: { chatCommand: "chat.show" } },
      { command: "camera.command", params: { cameraCommand: "camera.on" } },
      { command: "skin.set", params: { skin: "retro" } },
      { command: "body.set_size", params: { size: "huge" } },
      { command: "body.move_to", params: { position: "left" } },
      { command: "body.bounce" },
      { command: "fx.hearts" },
    ],
    { observer: true },
  );
  expect(out.map((a) => a.command)).toEqual([
    "face.set_emotion",
    "body.bounce",
    "fx.hearts",
  ]);
  // The fence list itself is exactly the self-expression set.
  expect(AVATAR_OBSERVER_COMMANDS).toEqual([
    "face.set_emotion",
    "eyes.look",
    "body.spin",
    "body.bounce",
    "body.squish",
    "body.glitch",
    "fx.hearts",
    "fx.ripple",
    "glow.pulse",
  ]);
  // Direct talk is unaffected: the same mutations sanitize through
  // without the observer flag (camera still needs explicitAsk).
  const direct = sanitizeCommands([
    { command: "skin.set", params: { skin: "retro" } },
    { command: "chips.basket", params: { chip: "dock", basket: "put" } },
  ]);
  expect(direct.map((a) => a.command)).toEqual([
    "face.set_emotion",
    "skin.set",
    "chips.basket",
  ]);
});

// Pin (menu-registry style): the executor's switch covers exactly the
// registered library ids — a library entry without a case would sanitize
// through and then silently do nothing at execution.
test("every library id has exactly one executor case (and vice versa)", async () => {
  const src = await Bun.file(
    new URL("../upgrades/avatar/action-executor.ts", import.meta.url),
  ).text();
  const caseIds = [...src.matchAll(/case "([^"]+)":/g)].map((m) => m[1]!);
  expect(new Set(caseIds).size).toBe(caseIds.length);
  expect([...caseIds].sort()).toEqual(ACTION_LIBRARY.map((a) => a.id).sort());
});

test("the executor routes skin.set and body.set_size to their effects", () => {
  const seen: Array<[string, string]> = [];
  const fx = effects((kind, value) => seen.push([kind, value]));
  expect(
    executeCommand(
      { command: "skin.set", params: { skin: "retro" } },
      fx,
    ),
  ).toBe(true);
  expect(
    executeCommand(
      { command: "body.set_size", params: { size: "tiny" } },
      fx,
    ),
  ).toBe(true);
  // Bare commands drop at the executor — no invented defaults.
  expect(executeCommand({ command: "skin.set" }, fx)).toBe(false);
  expect(executeCommand({ command: "body.set_size" }, fx)).toBe(false);
  expect(seen).toEqual([
    ["skin", "retro"],
    ["size", "tiny"],
  ]);
});
