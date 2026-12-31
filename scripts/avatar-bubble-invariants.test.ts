// Avatar orb bubble/mute invariants (uncommitted):
// - drag drop / move end gives a bounce and never a canned position bubble;
// - position zone stays in the self-state model context;
// - avatar mute suppresses all bubbles (automated, model, observer), not just
//   voice; unmuted bubbles keep working; user-only mute fence stays unchanged.

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { BUILTIN_CAPABILITY_SPECS } from "../client/src/capability-catalog";

const repoRoot = join(import.meta.dir, "..");

test("position changes bounce and emit no canned position bubble", async () => {
  const orb = await readFile(
    join(repoRoot, "upgrades/avatar/AvatarOrb.tsx"),
    "utf8",
  );
  expect(orb).not.toContain("Home sweet center");
  expect(orb).not.toContain("Posted up");
  expect(orb).not.toContain("prevZoneOverride");
  expect(orb).toContain(
    "function applyPosition(nextOffset: { x: number; y: number }) {",
  );
  const start = orb.indexOf("function applyPosition(");
  const end = orb.indexOf("function moveToLabel(", start);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  const block = orb.slice(start, end);
  expect(block).toContain(
    "reportRef.current(snapshotSelfState({ offset: clamped }));",
  );
  expect(block).toContain("setBounceKey((k) => k + 1);");
  expect(block).not.toContain("noticeSelf");
  expect(orb).toContain("applyPosition(spots[position]);");
  expect(orb).toContain("applyPosition(offsetRef.current);");
  // Position awareness remains in the self-state snapshot sent to the model.
  expect(orb).toContain("offsetXPx: Math.round(pos.x),");
  expect(orb).toContain("zone: describePositionZone(pos.x, pos.y),");
  expect(orb).toContain('command: "body.bounce"');
});

test("mute suppresses all bubble paths and the rendered bubble", async () => {
  const orb = await readFile(
    join(repoRoot, "upgrades/avatar/AvatarOrb.tsx"),
    "utf8",
  );
  // Shared reply/observer/model path gates BEFORE storing bubble text.
  const speakStart = orb.indexOf("const speak = useCallback(");
  const speakEnd = orb.indexOf("// Follow the spoken amplitude", speakStart);
  expect(speakStart).toBeGreaterThan(-1);
  expect(speakEnd).toBeGreaterThan(speakStart);
  const speak = orb.slice(speakStart, speakEnd);
  const speakGate = speak.indexOf("if (mutedRef.current) return;");
  const speakText = speak.indexOf("setBubbleText(text);");
  expect(speakGate).toBeGreaterThan(-1);
  expect(speakText).toBeGreaterThan(speakGate);

  // Automated self-lines gate before storing bubble text too (emotion may run).
  const noticeStart = orb.indexOf("function noticeSelf(");
  const noticeEnd = orb.indexOf("const SIZE_LINES", noticeStart);
  expect(noticeStart).toBeGreaterThan(-1);
  expect(noticeEnd).toBeGreaterThan(noticeStart);
  const notice = orb.slice(noticeStart, noticeEnd);
  const noticeGate = notice.indexOf("if (mutedRef.current) return;");
  const noticeText = notice.indexOf("setBubbleText(text);");
  expect(noticeGate).toBeGreaterThan(-1);
  expect(noticeText).toBeGreaterThan(noticeGate);

  // Muting clears/hides the bubble, and the bubble is not rendered at all.
  expect(orb).toContain(
    "  useEffect(() => {\n    if (!muted) return;\n    cancelVoice();\n    setBubbleVisible(false);\n    setBubbleText(\"\");\n  }, [muted, cancelVoice]);",
  );
  expect(orb).toContain(
    "{!muted && (thinking || bubbleText.trim().length > 0) && (",
  );
  expect(orb).toContain("data-avatar-bubble");
  expect(orb).toContain("if (muted) {\n      setBubbleVisible(false);\n      return;\n    }");
  expect(orb).toContain("}, [bubbleKey, muted]);");
  // Observer path still feeds speak(); the shared gate suppresses it while muted.
  expect(orb).toContain("speak(text);");
});

test("avatar mute permission and host observation fence stay unchanged", async () => {
  for (const id of ["avatar.muteOn", "avatar.muteOff"]) {
    const spec = BUILTIN_CAPABILITY_SPECS.find((s) => s.id === id)!;
    expect(spec.permission).toEqual({
      explicitAsk: false,
      observer: false,
      avatarSubset: false,
      robotPasses: [],
    });
    expect(spec.stateSemantics.activeMeans).toContain("bubble");
    expect(spec.stateSemantics.inactiveMeans).toContain("bubble");
  }
  const app = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  expect(app).toContain("setObservationMuted(avatarMuted);");
  expect(app).toContain("setVoiceMuted(avatarMuted);");
  const readme = await readFile(
    join(repoRoot, "upgrades/avatar/README.md"),
    "utf8",
  );
  expect(readme).toContain("all** bubbles are suppressed");
  expect(readme).toContain("no canned position bubble");
  expect(readme).toContain("every bubble is suppressed while muted");
});

test("docs record the bubble/mute invariant", async () => {
  const doc = await readFile(
    join(repoRoot, "docs/capability-migration-checklist.md"),
    "utf8",
  );
  expect(doc).toContain(
    "**Bubble/mute behavior:** While `avatar.muted` is true, the orb suppresses ALL bubbles — automated self-lines, model replies, and observer comments alike — as well as voice; unmuted replies and observer bubbles render normally.",
  );
  expect(doc).toContain(
    "Drag drop and programmatic move end give a simple bounce with no canned position bubble; the position zone stays in `AvatarSelfState` model context only.",
  );
});