// Exact-bare local gate (uncommitted):
// After the G1–G6 mention/authoring guards, only fully anchored allowlisted
// local/safety commands may reach the loose local branches in runCommand.
// Everything else goes to the Robot intent pass (placeOverlay), so prose,
// questions, and hypotheticals never execute local state changes.

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  LOCAL_EXACT_ALLOWLIST,
  classifyLocalInput,
  isAvatarMuteControlMention,
  isCameraControlMention,
  isCapabilityAuthoringRequest,
  isExactLocalCommand,
  isWidgetRemoveRequest,
  mentionsPanelsDeck,
} from "../client/src/capability-authoring";
import { isMenuRearrangeRequest } from "../client/src/menu-order";

const repoRoot = join(import.meta.dir, "..");

test("exact-bare allowlist covers the preserved local/safety commands", () => {
  const allowed = [
    // Camera explicit ask
    "camera on",
    "camera off",
    "turn on the camera",
    "turn off the camera",
    "start the camera",
    "stop the camera",
    "kill the camera",
    "please turn off the camera",
    // Avatar mute user-only direct commands
    "mute avatar",
    "unmute avatar",
    "mute the avatar",
    "unmute the avatar",
    "please mute the avatar",
    "silence the orb",
    "quiet the orb",
    "avatar mute",
    // Approval gates exact
    "approval gates on",
    "approval gates off",
    "please approval gates on",
    // Live AI / tracking / feed safety
    "live ai",
    "live ai on",
    "live ai off",
    "turn on live ai",
    "switch off live ai",
    "enable live ai",
    "start watching",
    "stop watching",
    "tracking on",
    "turn on tracking",
    "tracking off",
    "stop tracking",
    "turn off tracking",
    "tracker off",
    "targeting off",
    "stop targeting",
    "untrack",
    "pause",
    "pause the feed",
    "stop",
    "resume",
    "resume the feed",
    "unpause",
    "keep going",
    "start",
    // Clear exact
    "clear canvas",
    "clear the canvas",
    "clear overlay",
    "clear the screen",
    "remove the overlay",
    "clear drawings",
    "clear the drawings",
    "erase marks",
    // Anchored tab / select
    "new tab",
    "open another tab",
    "close tab",
    "close the tab",
    "next tab",
    "switch tab",
    "select rectangle one",
    "rectangle two",
    "highlight #3",
    "box 4",
    "number five",
  ];
  for (const phrase of allowed) {
    expect(isExactLocalCommand(phrase), phrase).toBe(true);
    expect(classifyLocalInput(phrase), phrase).toBe("local");
    // None of the early Robot guards may intercept a preserved exact command.
    const early =
      isMenuRearrangeRequest(phrase) ||
      isCapabilityAuthoringRequest(phrase) ||
      mentionsPanelsDeck(phrase) ||
      isWidgetRemoveRequest(phrase) ||
      isCameraControlMention(phrase) ||
      isAvatarMuteControlMention(phrase);
    expect(early, phrase).toBe(false);
  }
  // The allowlist is exactly the exported list, with the preserved families.
  expect(LOCAL_EXACT_ALLOWLIST.length).toBe(22);
  for (const id of [
    "camera.on",
    "camera.off",
    "avatar.mute",
    "avatar.unmute",
    "approval.gates",
    "live-ai.plain",
    "tracking.on",
    "tracking.off",
    "feed.pause",
    "feed.resume",
    "clear.canvas",
    "clear.drawings",
    "tab.new",
    "tab.close",
    "tab.next",
    "track.select",
  ]) {
    expect(LOCAL_EXACT_ALLOWLIST.some((entry) => entry.id === id), id).toBe(
      true,
    );
  }
});

test("prose, questions, hypotheticals, and loose local phrases route to Robot", () => {
  const robot = [
    // Required swallow pins
    "what does mute mean",
    "what is occlusion",
    "what is the library",
    "how do I clear the canvas",
    "how do I open the calculator",
    "tell me about camera off",
    "tell me about avatar mute",
    "could you tell me about avatar mute",
    // Account/capability authoring and questions
    "Create avatar mute stage buttons",
    "create avatar mute stage buttons",
    "place avatar mute controls on the stage",
    "show the avatar mute placement",
    "remove the avatar mute stage buttons",
    "what does mute avatar do",
    "what happens if I mute the avatar",
    "avatar mute?",
    "can you explain mute avatar",
    // Question-shaped forms of exact commands
    "camera on?",
    "camera off?",
    "mute avatar?",
    "unmute the orb?",
    "approval gates off?",
    "tracking on?",
    "clear the canvas?",
    "select rectangle one?",
    // Other real local-branch swallow cases
    "flash a smile",
    "closer look at this",
    "make the text bigger",
    "save this design",
    "input bar hide",
    "hide the input bar",
    "open terminal",
    "what does open terminal do",
    "fullscreen",
    "what is fullscreen",
    "open the library",
    "open the calculator",
    "how do I open the calculator",
    "react to things",
    "react on",
    "stop reacting",
    "hand over the table",
    "stop tracking please", // not an exact anchor
    "set a timer for 10 seconds and write it in notes when it finishes",
    "how do I set a timer for 10 seconds and write it in notes when it finishes",
    "new tab please", // polite suffix is not exact
    "change tab", // menu-rearrange guard owns this phrase
    // Empty
    "",
    "   ",
  ];
  for (const phrase of robot) {
    expect(isExactLocalCommand(phrase), phrase).toBe(false);
    expect(classifyLocalInput(phrase), phrase).toBe("robot");
  }
  expect(isExactLocalCommand(undefined)).toBe(false);
  expect(isExactLocalCommand(null)).toBe(false);
  expect(classifyLocalInput(undefined)).toBe("robot");
});

test("App applies the exact-bare gate after G1–G6 and before the loose local branches", async () => {
  const app = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  expect(app).toContain("classifyLocalInput,");
  const avatarGuard = app.indexOf("if (isAvatarMuteControlMention(text))");
  const gate = app.indexOf('if (classifyLocalInput(text) !== "local")');
  const mediaBranch = app.indexOf("// Media feed on/off — before the camera switching below");
  const localAvatarBranch = app.indexOf("// Avatar mute: the orb's own quiet switch");
  const localVoiceBranch = app.indexOf(
    '// Spoken replies on/off — on by default; "voice off"',
  );
  expect(avatarGuard).toBeGreaterThan(-1);
  expect(gate).toBeGreaterThan(avatarGuard);
  expect(mediaBranch).toBeGreaterThan(gate);
  expect(localAvatarBranch).toBeGreaterThan(gate);
  expect(localVoiceBranch).toBeGreaterThan(gate);
  expect(app.slice(gate, gate + 180)).toContain("placeOverlay(text, viaVoice);");

  // The existing Robot guards remain in place ahead of the gate.
  for (const marker of [
    "if (isMenuRearrangeRequest(text))",
    "if (isCapabilityAuthoringRequest(text))",
    "if (mentionsPanelsDeck(text))",
    "if (isWidgetRemoveRequest(text))",
    "if (isCameraControlMention(text))",
    "if (isAvatarMuteControlMention(text))",
  ]) {
    expect(app.indexOf(marker), marker).toBeGreaterThan(-1);
    expect(app.indexOf(marker), marker).toBeLessThan(gate);
  }

  // Existing local branch bodies stay present for the exact-bare allowlist.
  expect(app).toContain('runCameraCommand("camera.off")');
  expect(app).toContain('runCameraCommand("camera.on")');
  expect(app).toContain("setAvatarMuted(!unmute);");
  expect(app).toContain("setApprovalGates(!off);");
  expect(app).toContain("setRunningBoth(false);");
  expect(app).toContain("setRunningBoth(true);");
  expect(app).toContain("explicitEmptySaveRef.current = true;");
});

test("checklist records the exact-bare gate, allowlist, and Robot route", async () => {
  const doc = await readFile(
    join(repoRoot, "docs/capability-migration-checklist.md"),
    "utf8",
  );
  expect(doc).toContain("## Exact-bare local gate");
  expect(doc).toContain("`LOCAL_EXACT_ALLOWLIST` (22 entries)");
  expect(doc).toContain("every non-local input goes straight to `placeOverlay(text, viaVoice)`");
  expect(doc).toContain("questions/prose/hypotheticals cannot execute local state changes");
  expect(doc).toContain("Trailing `?` is never local");
  expect(doc).toContain("what does mute mean");
  expect(doc).toContain("how do I clear the canvas");
  expect(doc).toContain("tell me about camera off");
  expect(doc).toContain("tell me about avatar mute");
  expect(doc).toContain(
    "**Live proof closure (2026-12-30, user-reported):** on deployed green `efadfbb`, the user tested the exact-bare local gate and reported the last build worked.",
  );
  expect(doc).toContain(
    "the user did not report which phrases were exercised or any separate tap, reload, or state details for this closure",
  );
  expect(doc).toContain(
    "the builder proof above remains the evidence for the specific exact commands, swallow-phrase routing, and host-slot placement",
  );
});
