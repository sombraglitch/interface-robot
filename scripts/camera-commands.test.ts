// Camera/tracking command table: stable ids covering the pass-order enums,
// and the avatar exclusion (no camera id in any avatar-invocable list).

import { expect, test } from "bun:test";
import {
  CAMERA_COMMANDS,
  CAMERA_COMMAND_EVENT,
  CAMERA_PASS_ORDER,
  cameraCommandMeta,
} from "../client/src/camera-commands";
import {
  cameraAction,
  gatedCameraOrder,
  trackerId,
} from "../server/src/actions/shared";
import {
  ACTION_LIBRARY,
  AVATAR_CANVAS_COMMANDS,
  AVATAR_CHAT_COMMANDS,
  AVATAR_DOCK_COMMANDS,
  AVATAR_TERMINAL_COMMANDS,
} from "../upgrades/avatar/action-library";
import {
  executeCommand,
  type AvatarEffects,
} from "../upgrades/avatar/action-executor";

test("automatic passes cannot flip the camera (server gate)", () => {
  for (const order of cameraAction.options) {
    // Uninstructed: every order — on/off/lens/flash/feed/look — drops.
    expect(gatedCameraOrder(order, false)).toBe("none");
    // Instructed: the order stands as written.
    expect(gatedCameraOrder(order, true)).toBe(order);
  }
  expect(gatedCameraOrder(undefined, true)).toBe("none");
  expect(gatedCameraOrder(null, true)).toBe("none");
  expect(gatedCameraOrder(undefined, false)).toBe("none");
});

test("camera command ids are unique with labels and arias", () => {
  const ids = CAMERA_COMMANDS.map((c) => c.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const c of CAMERA_COMMANDS) {
    expect(c.id).toMatch(/^(camera|tracker|tracking)\.[a-zA-Z]+$/);
    expect(c.label.length).toBeGreaterThan(0);
    expect(c.aria.length).toBeGreaterThan(0);
  }
  expect(cameraCommandMeta("camera.nope")).toBeUndefined();
  expect(CAMERA_COMMAND_EVENT).toBe("interface-robot:camera-command");
});

test("the table covers every pass camera order and tracker mode", () => {
  const passOrders = new Set(Object.values(CAMERA_PASS_ORDER));
  for (const order of cameraAction.options) {
    if (order === "none") continue;
    expect(passOrders.has(order), order).toBe(true);
  }
  const trackerIds = CAMERA_COMMANDS.filter((c) => c.id.startsWith("tracker."))
    .map((c) => c.id.slice("tracker.".length));
  expect(trackerIds).toEqual([...trackerId.options]);
  expect(cameraCommandMeta("tracking.on")?.id).toBe("tracking.on");
  expect(cameraCommandMeta("tracking.off")?.id).toBe("tracking.off");
});

test("the avatar camera subset is on/off only, behind the explicit-ask gate", async () => {
  const { AVATAR_CAMERA_COMMANDS } = await import(
    "../upgrades/avatar/action-library"
  );
  const { sanitizeCommands } = await import(
    "../upgrades/avatar/server/respond"
  );
  expect(AVATAR_CAMERA_COMMANDS).toEqual(["camera.on", "camera.off"]);

  // No other avatar list or descriptor param carries a camera/tracker id.
  const cameraIds: ReadonlySet<string> = new Set(
    CAMERA_COMMANDS.map((c) => c.id),
  );
  for (const list of [
    AVATAR_TERMINAL_COMMANDS,
    AVATAR_DOCK_COMMANDS,
    AVATAR_CANVAS_COMMANDS,
    AVATAR_CHAT_COMMANDS,
  ]) {
    for (const id of list) expect(cameraIds.has(id)).toBe(false);
  }
  for (const descriptor of ACTION_LIBRARY) {
    if (descriptor.id === "camera.command") continue;
    expect(descriptor.id.startsWith("camera.")).toBe(false);
    expect(descriptor.id.startsWith("tracker.")).toBe(false);
    for (const values of Object.values(descriptor.params ?? {})) {
      for (const v of values as readonly string[]) {
        expect(v.startsWith("camera.")).toBe(false);
      }
    }
  }
  const descriptor = ACTION_LIBRARY.find((a) => a.id === "camera.command");
  expect(descriptor?.params?.cameraCommand).toEqual(AVATAR_CAMERA_COMMANDS);

  // Observer path (no explicitAsk): camera commands are stripped.
  const observed = sanitizeCommands([
    { command: "camera.command", params: { cameraCommand: "camera.on" } },
  ]);
  expect(observed.filter((a) => a.command === "camera.command")).toEqual([]);

  // Direct talk (explicitAsk): on/off pass; lens/flash/feed/look do not.
  const asked = sanitizeCommands(
    [
      { command: "camera.command", params: { cameraCommand: "camera.on" } },
      { command: "camera.command", params: { cameraCommand: "camera.off" } },
      { command: "camera.command", params: { cameraCommand: "camera.selfie" } },
      { command: "camera.command", params: { cameraCommand: "camera.hideFeed" } },
      { command: "camera.command", params: {} },
    ],
    { explicitAsk: true },
  );
  expect(
    asked
      .filter((a) => a.command === "camera.command")
      .map((a) => a.params?.cameraCommand),
  ).toEqual(["camera.on", "camera.off"]);
});

test("the executor routes camera.command and drops bare ones", () => {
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
    runCameraCommand: (id) => seen.push(id),
    runChatCommand: noop, runMenuCommand: noop,
    runPreviewCommand: noop,
    runInputBarCommand: noop,
    runWidgetCommand: noop,
  };
  expect(
    executeCommand(
      { command: "camera.command", params: { cameraCommand: "camera.on" } },
      effects,
    ),
  ).toBe(true);
  expect(executeCommand({ command: "camera.command" }, effects)).toBe(false);
  expect(seen).toEqual(["camera.on"]);
});
