// Batch-four input routing: create/author/panel requests mentioning
// tracking.off / camera.flashOff must reach the Robot authoring pass
// (placeOverlay), never the local camera/tracking stop branches —
// while direct stop commands keep their local routes untouched.

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isCapabilityAuthoringRequest } from "../client/src/capability-authoring";

const repoRoot = join(import.meta.dir, "..");

test("authoring requests mentioning a batch-four stop id route to authoring", () => {
  for (const phrase of [
    "create a panel with tracking.off and camera.flashOff buttons",
    "author a Lab panel with a tracking.off stop button",
    "build a window with a camera.flashOff button",
    "add a panel button for tracking.off",
    "make a card with a camera.flashOff toggle",
    "put tracking.off on a button in a panel",
    "create a panel with a button to stop tracking (tracking.off)",
  ]) {
    expect(isCapabilityAuthoringRequest(phrase), phrase).toBe(true);
  }
});

test("direct stop commands are NOT authoring requests (local routes preserved)", () => {
  for (const phrase of [
    "tracking off",
    "stop tracking",
    "turn off tracking",
    "tracker off",
    "flashlight off",
    "turn the flashlight off",
    "camera flashoff",
    // Bare literal ids with no authoring word fall through locally
    // (and onward to the authoring pass at the bottom) as before.
    "tracking.off",
    "camera.flashOff",
    // Authoring words without a batch-four id are not ours to route.
    "create a panel with a yellow star on it",
    "make a button that turns the camera off",
    "",
  ]) {
    expect(isCapabilityAuthoringRequest(phrase), phrase).toBe(false);
  }
  expect(isCapabilityAuthoringRequest(undefined)).toBe(false);
  expect(isCapabilityAuthoringRequest(null)).toBe(false);
});

test("App routes capability-authoring asks before the local stop branches", async () => {
  const app = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  expect(app).toContain(
    'import { isCapabilityAuthoringRequest } from "./capability-authoring";',
  );
  const guard = app.indexOf("if (isCapabilityAuthoringRequest(text))");
  expect(guard).toBeGreaterThan(-1);
  // The guard sends the ask to the authoring pass immediately.
  expect(
    app.slice(guard, guard + 200),
  ).toContain("placeOverlay(text, viaVoice);");

  // Before BOTH local stop branches it protects against: the
  // flashlight branch (camera.flashOff via runCameraCommand) and the
  // tracking-off branch (stop tracking / tracking off).
  const flashBranch = app.indexOf(
    'runCameraCommand(/\\boff\\b/.test(t) ? "camera.flashOff" : "camera.flashOn")',
  );
  const trackingBranch = app.indexOf("stop targeting");
  expect(flashBranch).toBeGreaterThan(guard);
  expect(trackingBranch).toBeGreaterThan(guard);

  // The direct-stop local branches themselves are unchanged.
  expect(app).toContain("\\bstop tracking\\b|\\btracking off\\b");
  expect(app).toContain("/\\bflashlight\\b|\\bflash\\b|\\btorch\\b/");
});
