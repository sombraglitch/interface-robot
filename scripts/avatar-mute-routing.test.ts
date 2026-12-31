// Avatar mute mention-vs-command guard (live bug on green 05b7313):
// "Create avatar mute stage buttons" hit the local mute branch instead of the
// Robot placement pass. Authoring/placement language and questions route to
// the Robot pass (host stage placements); direct "mute avatar" / "unmute
// avatar" stays local.

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isAvatarMuteControlMention } from "../client/src/capability-authoring";

const repoRoot = join(import.meta.dir, "..");

test("exact live phrase and authoring/placement variants route to the Robot pass", () => {
  const robotPhrases = [
    // The exact live failing phrase, both capitalizations.
    "Create avatar mute stage buttons",
    "create avatar mute stage buttons",
    // create/place/add/show/remove + button/control/placement/stage wording.
    "create avatar mute buttons",
    "create avatar mute controls",
    "place avatar mute controls",
    "place avatar mute stage buttons",
    "add avatar mute button",
    "add an avatar mute control",
    "add avatar mute stage placement",
    "show avatar mute placement",
    "show the avatar mute stage controls",
    "remove avatar mute stage buttons",
    "remove the avatar mute placement",
    "build a panel with avatar mute buttons",
    "put avatar mute controls on the stage",
    "update the avatar mute button",
    "move the avatar mute placement",
    "avatar mute button",
    "avatar mute placement",
    "avatar mute stage",
    "avatar mute toggle",
    // Same rule for orb wording.
    "create orb mute stage buttons",
    "place orb mute controls",
    "remove orb mute placement",
  ];
  for (const phrase of robotPhrases) {
    expect(isAvatarMuteControlMention(phrase), phrase).toBe(true);
  }
});

test("questions and hypotheticals about avatar mute route to the Robot pass", () => {
  const questions = [
    "what does mute avatar do",
    "what does unmute avatar do",
    "what happens if I mute the avatar",
    "what happens if we unmute the orb",
    "what happens if you silence the avatar",
    "if I mute the avatar what happens",
    "suppose I mute the avatar",
    "imagine the user mutes the orb",
    "would muting the avatar help",
    "would muting the avatar hurt anything",
    "will muting the avatar stop comments",
    "hypothetical: avatar mute",
    "how does avatar mute work",
    "how do I mute the avatar",
    "how does the orb quiet control work",
    "why is the avatar muted",
    "is there an avatar mute button",
    "is avatar mute on or off?",
    "does muting the avatar work",
    "can you explain mute avatar",
    "explain avatar mute",
    "avatar mute?",
    "should I mute the avatar?",
    "where is the avatar mute placement?",
    "what is avatar mute",
    "what is the avatar mute control",
  ];
  for (const phrase of questions) {
    expect(isAvatarMuteControlMention(phrase), phrase).toBe(true);
  }
});

test("direct mute/unmute commands keep their local routes", () => {
  const localCommands = [
    "mute avatar",
    "unmute avatar",
    "mute the avatar",
    "unmute the orb",
    "please mute the avatar",
    "please unmute avatar",
    "can you mute the avatar?",
    "could you unmute the orb?",
    "silence the avatar",
    "quiet the orb",
    "avatar mute",
  ];
  for (const phrase of localCommands) {
    expect(isAvatarMuteControlMention(phrase), phrase).toBe(false);
  }
});

test("unrelated messages and empty input are not avatar-mute mentions", () => {
  for (const phrase of [
    "mute",
    "unmute",
    "show the camera feed",
    "camera on",
    "what does camera on do",
    "what's the weather in Paris?",
    "explain the wiring map",
    "open the calculator",
    "",
    "   ",
  ]) {
    expect(isAvatarMuteControlMention(phrase), phrase).toBe(false);
  }
  expect(isAvatarMuteControlMention(undefined)).toBe(false);
  expect(isAvatarMuteControlMention(null)).toBe(false);
});

test("App routes avatar-mute mentions before the local avatar mute branch; direct branch unchanged", async () => {
  const app = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  expect(app).toContain("isAvatarMuteControlMention,");
  const guard = app.indexOf("if (isAvatarMuteControlMention(text))");
  expect(guard).toBeGreaterThan(-1);
  expect(app.slice(guard, guard + 200)).toContain("placeOverlay(text, viaVoice);");

  // Guard runs after the batch-10 camera mention guard and before the local
  // avatar mute branch (and before the generic voice-mute branch).
  const cameraGuard = app.indexOf("if (isCameraControlMention(text))");
  expect(cameraGuard).toBeGreaterThan(-1);
  expect(guard).toBeGreaterThan(cameraGuard);
  const avatarBranch = app.indexOf("// Avatar mute: the orb's own quiet switch");
  expect(avatarBranch).toBeGreaterThan(guard);
  expect(app).toContain(
    "/\\b(mute|unmute|silence|quiet)\\b[^.]*\\b(avatar|orb)\\b|\\b(avatar|orb)\\b[^.]*\\b(mute|unmute|quiet|silence)\\b/.test(",
  );
  expect(app).toContain("const unmute = /\\bunmute\\b/.test(t);");
  expect(app).toContain("setAvatarMuted(!unmute);");
  const voiceBranch = app.indexOf(
    '// Spoken replies on/off — on by default; "voice off"',
  );
  expect(voiceBranch).toBeGreaterThan(avatarBranch);
});

test("checklist records the a57b1a3 live proof closure honestly", async () => {
  const doc = await readFile(
    join(repoRoot, "docs/capability-migration-checklist.md"),
    "utf8",
  );
  expect(doc).toContain(
    "**Live proof closure (2026-12-30, user-reported):** on deployed blue `a57b1a3`, the user tested the exact phrase \"Create avatar mute stage buttons\" and reported it works.",
  );
  expect(doc).toContain(
    "no separate tap, reload, state, or variant-phrase details were reported for this closure",
  );
  expect(doc).toContain(
    "The builder proof above remains the evidence for the variants, direct mute/unmute, hypothetical routing, both host-slot placements, and reload persistence.",
  );
  expect(doc).not.toContain(
    "Residual:** live green `05b7313` still runs the pre-fix client",
  );
  expect(doc).not.toContain(
    "Host-slot hardening (2026-12-30, uncommitted)",
  );
});
