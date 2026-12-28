// Capability-authoring input routing: create/author/build/panel/lab
// requests mentioning ANY registered descriptor id (panels.show/hide,
// the batch-four stop ids, terminal.show, …) must reach the Robot
// authoring pass (placeOverlay), never the local command branches —
// while direct commands keep their local routes untouched.

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  isCapabilityAuthoringRequest,
  mentionsCapabilityId,
  mentionsPanelsDeck,
} from "../client/src/capability-authoring";
import { BUILTIN_CAPABILITY_IDS } from "../client/src/capability-catalog";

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

test("authoring requests mentioning batch-five panels ids route to authoring", () => {
  for (const phrase of [
    "create a panel with panels.show and panels.hide buttons",
    "build a lab panel for panels.hide",
    "author a window with a panels.show button",
    "add panels.hide to the panel",
  ]) {
    expect(isCapabilityAuthoringRequest(phrase), phrase).toBe(true);
  }
});

test("every registered descriptor id is routable in an authoring ask (no drift)", () => {
  expect(BUILTIN_CAPABILITY_IDS.length).toBeGreaterThan(0);
  for (const id of BUILTIN_CAPABILITY_IDS) {
    expect(
      isCapabilityAuthoringRequest(`create a panel with a ${id} button`),
      id,
    ).toBe(true);
  }
  // Spot-check ids from other families beyond batches four/five.
  for (const phrase of [
    "build a panel with terminal.show and terminal.putAway",
    "create a lab with menu.open",
    "author a card with dock.library",
  ]) {
    expect(isCapabilityAuthoringRequest(phrase), phrase).toBe(true);
  }
});

test("whole-token id matching: no prefix/suffix/unknown-id false positives", () => {
  expect(mentionsCapabilityId("tap panels.show now", "panels.show")).toBe(true);
  expect(mentionsCapabilityId("tap panels.showX now", "panels.show")).toBe(false);
  expect(mentionsCapabilityId("tap xpanels.show now", "panels.show")).toBe(false);
  expect(mentionsCapabilityId("tap foo.bar now", "foo.bar")).toBe(false);
  // Unknown ids never route even with authoring words.
  expect(isCapabilityAuthoringRequest("create a panel with foo.bar")).toBe(false);
});

test("direct commands are NOT authoring requests (local routes preserved)", () => {
  for (const phrase of [
    "tracking off",
    "stop tracking",
    "turn off tracking",
    "tracker off",
    "flashlight off",
    "turn the flashlight off",
    "camera flashoff",
    "show panels",
    "hide panels",
    // Bare literal ids with no authoring word fall through locally
    // (and onward to the authoring pass at the bottom) as before.
    "tracking.off",
    "camera.flashOff",
    "panels.show",
    "panels.hide",
    // Authoring words without a registered id are not ours to route.
    "create a panel with a yellow star on it",
    "make a button that turns the camera off",
    "",
  ]) {
    expect(isCapabilityAuthoringRequest(phrase), phrase).toBe(false);
  }
  expect(isCapabilityAuthoringRequest(undefined)).toBe(false);
  expect(isCapabilityAuthoringRequest(null)).toBe(false);
});

test("Panels mentions route to the Robot pass (no local pre-trigger)", async () => {
  // Every Panels mention qualifies, not just authoring asks.
  for (const phrase of [
    "show panels",
    "hide panels",
    "create Lab panel for panels.show",
    "create Lab panel for panels.hide",
    "panels.show",
    "panels.hide",
    "bring the panel back",
    // The deck's old aliases with a show/hide verb.
    "show controls",
    "hide controls",
    "show info",
    "hide info",
    "show deck",
    "hide deck",
    "minimize controls",
    "bring back the deck",
  ]) {
    expect(mentionsPanelsDeck(phrase), phrase).toBe(true);
  }
  for (const phrase of [
    "tracking off",
    "open terminal",
    "flashlight off",
    // Alias words without a deck verb are not Panels-deck intent.
    "what info do you have?",
    "keyboard controls are weird",
    "",
  ]) {
    expect(mentionsPanelsDeck(phrase), phrase).toBe(false);
  }
  expect(mentionsPanelsDeck(undefined)).toBe(false);

  const app = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  // The route exists and goes to the pass immediately.
  const route = app.indexOf("if (mentionsPanelsDeck(text))");
  expect(route).toBeGreaterThan(-1);
  expect(app.slice(route, route + 220)).toContain("placeOverlay(text, viaVoice);");
  // Before every local branch that used to act on Panels words (or can).
  for (const marker of [
    'runCameraCommand(/\\boff\\b/.test(t) ? "camera.flashOff" : "camera.flashOn")',
    "cycleTracker()",
    "stop targeting",
  ]) {
    const at = app.indexOf(marker);
    expect(at, marker).toBeGreaterThan(route);
  }
  // The old instant keyword branches are gone (no local branch matches
  // show/hide against panels/controls/info/deck anymore).
  expect(app).not.toContain(
    "/\\b(hide|minimize|collapse|close)\\b[^.]*\\b(panels?|controls?|info|deck)\\b/",
  );
  expect(app).not.toContain(
    "/\\b(show|open|expand|bring back)\\b[^.]*\\b(panels?|controls?|info|deck)\\b/",
  );
  // The old show/hide notices are gone; only the bare fullscreen
  // shortcut (which mentions no panels words) still clears the deck.
  expect(app).not.toContain('setNotice({ kind: "ok", text: "Panels back." })');
  expect(app).toContain("if (/\\bfull ?screen\\b/.test(t)) {");
  expect(app).not.toContain("setDeckOpen(true);\n      setNotice");
  // Direct menu/button control is preserved: the Controls-tab row and
  // the registered capability pair still drive the deck.
  expect(app).toContain('label="Show or hide the control panels"');
  expect(app).toContain("onToggle={() => setDeckOpen((o) => !o)}");
  expect(app).toContain('"panels.show": () => setDeckOpen(true)');
  expect(app).toContain('"panels.hide": () => setDeckOpen(false)');
});

test("App routes capability-authoring asks before the local command branches", async () => {
  const app = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  expect(app).toContain('} from "./capability-authoring";');
  expect(app).toContain("isCapabilityAuthoringRequest,");
  const guard = app.indexOf("if (isCapabilityAuthoringRequest(text))");
  expect(guard).toBeGreaterThan(-1);
  // The guard sends the ask to the authoring pass immediately.
  expect(app.slice(guard, guard + 200)).toContain("placeOverlay(text, viaVoice);");

  // Before the local branches it protects against: the flashlight
  // branch (camera.flashOff via runCameraCommand), the tracking-off
  // branch (stop tracking / tracking off), and the panels/tracking
  // toggle branches.
  const flashBranch = app.indexOf(
    'runCameraCommand(/\\boff\\b/.test(t) ? "camera.flashOff" : "camera.flashOn")',
  );
  const trackingBranch = app.indexOf("stop targeting");
  const trackerBranch = app.indexOf("cycleTracker()");
  expect(flashBranch).toBeGreaterThan(guard);
  expect(trackingBranch).toBeGreaterThan(guard);
  expect(trackerBranch).toBeGreaterThan(guard);

  // The direct-command local branches themselves are unchanged.
  expect(app).toContain("\\bstop tracking\\b|\\btracking off\\b");
  expect(app).toContain("/\\bflashlight\\b|\\bflash\\b|\\btorch\\b/");
});
