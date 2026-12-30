// Batch 10: mention-vs-command guard for camera/tracker/look/capture controls.
// Questions and explanations ABOUT camera on/off, selfie, hide-feed, look,
// tracker, or capture route to the Interface Robot pass and never execute
// locally. Direct imperatives keep their local routes.

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isCameraControlMention } from "../client/src/capability-authoring";

const repoRoot = join(import.meta.dir, "..");

test("questions/explanations about camera, selfie, hide-feed, look, tracker, capture are mentions (route to Robot)", () => {
  const mentions = [
    // camera on/off
    "what does camera on do",
    "what does camera off do",
    "what happens if we turn camera off",
    "is there a camera off button",
    "how do I turn the camera on",
    "how do I turn off the camera",
    "explain camera on",
    "can you explain how camera off works?",
    "why does the camera stay on",
    "does stop the camera turn it off",
    "camera on button",
    "turn the camera on button",
    // selfie / lens
    "what is selfie camera",
    "what does selfie camera do",
    "explain the front camera",
    "how does the rear camera work",
    "is there a selfie button",
    "what does flip camera do",
    "how do I switch camera",
    // hide feed
    "how does hide the feed work",
    "what does hide feed do",
    "what is mirror mode",
    "what is tv mode",
    "explain show the feed",
    "how do I hide the camera feed",
    "hide feed button",
    // look
    "what does look at this mean",
    "what is look",
    "how does the look action work",
    "what does scan this do",
    "explain look around",
    "what happens when you take a picture",
    "what does check this out do",
    // tracker
    "what is the tracker",
    "what is body tracking",
    "what does hand tracking do",
    "how does object tracking work",
    "explain face tracking",
    "what does next tracker do",
    "what does tracker off do",
    // capture
    "how do I capture a still",
    "what does capture that and save it do",
    "how does capture work",
    "explain snapshot",
    "is there a capture button",
    "what happens when I say capture rectangle one",
    "how do I save a capture",
  ];
  for (const phrase of mentions) {
    expect(isCameraControlMention(phrase), phrase).toBe(true);
  }
});

test("direct imperatives keep their local routes (not mentions)", () => {
  const imperatives = [
    // camera on/off
    "camera on",
    "camera off",
    "turn on the camera",
    "turn off the camera",
    "turn the camera on",
    "turn the camera off",
    "turn camera off",
    "start the camera",
    "stop the camera",
    "kill the camera",
    "please turn the camera on",
    "can you turn on the camera?",
    "could you turn the camera off?",
    // selfie / lens
    "selfie camera",
    "front camera",
    "back camera",
    "rear camera",
    "flip camera",
    "switch to the selfie camera",
    "can you switch to the front camera?",
    // hide feed
    "hide the feed",
    "hide the camera feed",
    "turn off the feed",
    "turn off the camera feed",
    "don't show the feed",
    "mirror mode",
    "tv mode",
    "show the feed",
    "unhide the feed",
    "bring back the feed",
    "turn on the feed",
    "please hide the feed",
    "can you show me the camera feed?",
    // look
    "look",
    "look at this",
    "look around",
    "scan this",
    "take a look",
    "take a picture",
    "what do you see",
    "check this out",
    "look at me with the selfie camera",
    "look at my work",
    "can you look at this?",
    // tracker
    "body tracking",
    "hand tracking",
    "hands tracking",
    "face tracking",
    "object tracking",
    "rectangle tracking",
    "track my body",
    "next tracker",
    "switch tracker",
    "cycle tracker",
    "change tracker",
    "tracker off",
    "tracking on",
    "tracking off",
    // capture
    "capture rectangle one",
    "capture that",
    "capture that and save it",
    "snap that",
    "snapshot rectangle 1",
    "save this capture",
    "grab a still",
    "can you capture that?",
  ];
  for (const phrase of imperatives) {
    expect(isCameraControlMention(phrase), phrase).toBe(false);
  }
});

test("unrelated questions and empty input are not camera mentions", () => {
  for (const phrase of [
    "what's the weather in Paris?",
    "what is 2 + 2?",
    "how are you?",
    "explain the wiring map",
    "what does the timer do",
    "",
    "   ",
  ]) {
    expect(isCameraControlMention(phrase), phrase).toBe(false);
  }
  expect(isCameraControlMention(undefined)).toBe(false);
  expect(isCameraControlMention(null)).toBe(false);
});

test("App routes camera-control mentions to the Robot pass before every local camera/look/tracker/capture branch", async () => {
  const app = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  expect(app).toContain("isCameraControlMention,");
  const guard = app.indexOf("if (isCameraControlMention(text))");
  expect(guard).toBeGreaterThan(-1);
  expect(app.slice(guard, guard + 200)).toContain("placeOverlay(text, viaVoice);");

  // Guard runs after the existing authoring/panels/widget guards and before
  // look, selfie, hide-feed, camera on/off, flashlight, tracker, and capture
  // local branches.
  const widgetGuard = app.indexOf("if (isWidgetRemoveRequest(text))");
  expect(guard).toBeGreaterThan(widgetGuard);
  for (const marker of [
    "const look = parseLookCommand(",
    "if (/\\bselfie\\b|\\bfront camera\\b/.test(t))",
    "/\\bhide\\b[^.]*\\bfeed\\b",
    "// Camera on / off: the hybrid's core switch.",
    "// Flashlight (torch) on/off",
    "// The trackers (one at a time)",
    "// Capture & save a still.",
  ]) {
    const at = app.indexOf(marker);
    expect(at, marker).toBeGreaterThan(guard);
  }

  // Direct local branches are still present and unchanged.
  expect(app).toContain('runCameraCommand("camera.off")');
  expect(app).toContain('runCameraCommand("camera.on")');
  expect(app).toContain('setFacingAndRestart("user", true)');
  expect(app).toContain("applyFeedHidden(true)");
  expect(app).toContain("performLookRef.current?.({\n          reason: \"asked\"");
  expect(app).toContain("setActiveTracker(\"body\")");
  expect(app).toContain("captureTrack(track, viaVoice)");
});

test("batch-10 live proof is recorded in the checklist and matches the phrase table", async () => {
  const doc = await readFile(
    join(repoRoot, "docs/capability-migration-checklist.md"),
    "utf8",
  );
  expect(doc).toContain("## Batch-ten mention-vs-command guard");
  expect(doc).toContain(
    "No descriptor or count changes: still 43 descriptor ids across 25 registry entries, 42 legacy registry entries, 67 registry controls, and 62 actions.",
  );
  expect(doc).toContain("`what does camera on do` did not wake the camera");
  expect(doc).toContain(
    "direct `turn camera off` executed the automated local branch",
  );
  expect(doc).toContain(
    "hypothetical `what happens if we turn camera off` did not execute",
  );
  // The phrase table agrees with the three live-proven lines.
  expect(isCameraControlMention("what does camera on do")).toBe(true);
  expect(isCameraControlMention("turn camera off")).toBe(false);
  expect(isCameraControlMention("what happens if we turn camera off")).toBe(
    true,
  );
});
