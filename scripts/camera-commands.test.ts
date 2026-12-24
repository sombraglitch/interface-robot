// Camera/tracking command table: stable ids covering the pass-order enums,
// and the avatar exclusion (no camera id in any avatar-invocable list).

import { expect, test } from "bun:test";
import {
  CAMERA_COMMANDS,
  CAMERA_COMMAND_EVENT,
  CAMERA_PASS_ORDER,
  cameraCommandMeta,
} from "../client/src/camera-commands";
import { cameraAction, trackerId } from "../server/src/actions/shared";
import {
  ACTION_LIBRARY,
  AVATAR_CANVAS_COMMANDS,
  AVATAR_DOCK_COMMANDS,
  AVATAR_TERMINAL_COMMANDS,
} from "../upgrades/avatar/action-library";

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

test("no avatar-invocable list contains a camera or tracking id", () => {
  const cameraIds: ReadonlySet<string> = new Set(
    CAMERA_COMMANDS.map((c) => c.id),
  );
  for (const list of [
    AVATAR_TERMINAL_COMMANDS,
    AVATAR_DOCK_COMMANDS,
    AVATAR_CANVAS_COMMANDS,
  ]) {
    for (const id of list) expect(cameraIds.has(id)).toBe(false);
  }
  for (const descriptor of ACTION_LIBRARY) {
    expect(descriptor.id.startsWith("camera.")).toBe(false);
    expect(descriptor.id.startsWith("tracker.")).toBe(false);
    for (const values of Object.values(descriptor.params ?? {})) {
      for (const v of values as readonly string[]) {
        expect(v.startsWith("camera.")).toBe(false);
      }
    }
  }
});
