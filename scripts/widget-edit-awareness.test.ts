// Existing-widget edit fix (pure): Robot awareness includes color + exact
// current slotsJson under a deterministic cap (named/relevant first),
// widgets-present-in-instruction matching, honest op-result narration, and
// the canvas-duplicate guard note.

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  canvasDuplicateGuardNote,
  OVERLAY_WIDGET_SLOTS_PROMPT_CAP,
  overlayWidgetLines,
  reconcileWidgetOpsReply,
  widgetsNamedInInstruction,
} from "../server/src/actions/widgets";

type Row = Parameters<typeof overlayWidgetLines>[0][number];

function row(
  id: number,
  name: string,
  label: string,
  capabilityId: string | null,
  slots: { html: string; css: string; js: string },
  color = "#3dff73",
): Row {
  return {
    id,
    name,
    capabilityId: capabilityId ?? "",
    slotsJson: JSON.stringify(slots),
    x: 0,
    y: 0,
    size: 44,
    color,
    label,
    hidden: false,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  };
}

const liveRow = row(
  9,
  "Transcript Toggle Widget",
  "TRANSCRIPT",
  null,
  {
    html: '<button class="cap-btn pink-orb">TRANSCRIPT</button>',
    css: ".cap-btn{border:3px solid #ff69b4;background:radial-gradient(circle,#ffd6ec 0,#ff69b4 45%,#c2187a 85%);animation:pink-float 3s ease-in-out infinite}@keyframes pink-float{0%,100%{transform:translateY(0)}50%{transform:translateY(-4px)}}",
    js: "",
  },
  "#2aa7ff",
);

test("Robot awareness includes compact index + color + exact current slotsJson for widgets under the cap", () => {
  const lines = overlayWidgetLines([liveRow], "change the toggle button blue");
  const text = lines.join("\n");
  // Compact index unchanged (no slotsJson inside it).
  expect(lines[0]).toContain(
    '[{"id":9,"name":"Transcript Toggle Widget","label":"TRANSCRIPT","capabilityId":null,"x":0,"y":0,"size":44,"hidden":false}]',
  );
  expect(text).toContain("CURRENT OVERLAY WIDGET CODE");
  expect(text).toContain(
    "use these exact snippets for 'slots' patches, never guess a 'find'",
  );
  expect(text).toContain("color #2aa7ff (chrome/handle accent only)");
  expect(text).toContain("slotsJson: " + liveRow.slotsJson);
  expect(text).toContain("border:3px solid #ff69b4");
  expect(text).toContain("pink-float");
  // Guide states color is chrome only and body is the default.
  expect(text).toContain(
    "`color` ONLY sets the widget's chrome/title-bar border and drag-handle accent",
  );
  expect(text).toContain(
    "Default to changing the BODY/CONTENT",
  );
  expect(text).toContain(
    "use `color` only when the user explicitly names the handle, frame, or chrome",
  );
});

test("over cap: named widgets are included first, omitted widgets are named honestly", () => {
  // Two widgets, each ~7000 chars of slotsJson: only one fits the 12,000 cap.
  const big = (id: number, name: string) =>
    row(id, name, `L${id}`, null, {
      html: `<div>${"a".repeat(6930)}</div>`,
      css: "",
      js: "",
    });
  const a = big(1, "Alpha Widget");
  const b = big(2, "Beta Widget");
  expect(OVERLAY_WIDGET_SLOTS_PROMPT_CAP).toBe(12_000);
  expect(a.slotsJson.length).toBeGreaterThan(6_900);
  expect(a.slotsJson.length * 2).toBeGreaterThan(OVERLAY_WIDGET_SLOTS_PROMPT_CAP);

  // Without naming, id order wins: widget 1 included, widget 2 omitted.
  const defaultLines = overlayWidgetLines([a, b], "make it blue").join("\n");
  expect(defaultLines).toContain("- widget id 1 ·");
  expect(defaultLines).not.toContain("- widget id 2 ·");
  expect(defaultLines).toContain(
    "- widget id(s) 2 · slotsJson omitted (prompt cap)",
  );

  // Naming widget 2 prioritizes it over widget 1.
  const namedLines = overlayWidgetLines([a, b], "change Beta Widget to blue").join("\n");
  expect(namedLines).toContain("- widget id 2 ·");
  expect(namedLines).not.toContain("- widget id 1 ·");
  expect(namedLines).toContain(
    "- widget id(s) 1 · slotsJson omitted (prompt cap)",
  );
});

test("widgetsNamedInInstruction matches name, label, capabilityId, and widget <id>", () => {
  const capRow = row(7, "Timer Card", "Timer", "timer.show", { html: "", css: "", js: "" });
  expect(widgetsNamedInInstruction("make the Timer Card bigger", [liveRow, capRow]).map((w) => w.id)).toEqual([7]);
  expect(widgetsNamedInInstruction("recolor TRANSCRIPT blue", [liveRow, capRow]).map((w) => w.id)).toEqual([9]);
  expect(widgetsNamedInInstruction("toggle timer.show", [liveRow, capRow]).map((w) => w.id)).toEqual([7]);
  expect(widgetsNamedInInstruction("move widget #9", [liveRow, capRow]).map((w) => w.id)).toEqual([9]);
  expect(widgetsNamedInInstruction("move widget 9", [liveRow, capRow]).map((w) => w.id)).toEqual([9]);
  expect(widgetsNamedInInstruction("make it blue", [liveRow, capRow])).toEqual([]);
});

test("reconcileWidgetOpsReply: all ok unchanged; all fail replaces; partial qualifies; voice only corrected when present", () => {
  expect(
    reconcileWidgetOpsReply([{ op: "update", id: 9, ok: true }], "Done.", "Said."),
  ).toEqual({ narration: "Done.", voice: "Said." });
  expect(reconcileWidgetOpsReply(null, "Done.", "")).toEqual({
    narration: "Done.",
    voice: "",
  });

  const allFailed = reconcileWidgetOpsReply(
    [{ op: "update", id: 9, ok: false, error: "stale patch" }],
    "Done — the button is blue now.",
    "Done — the button is blue now.",
  );
  expect(allFailed.narration).toBe(
    "I couldn't change the widget — nothing changed. (stale patch)",
  );
  expect(allFailed.voice).toBe(
    "I couldn't change the widget — nothing changed. (stale patch)",
  );
  expect(allFailed.narration).not.toContain("blue now");

  const silentVoice = reconcileWidgetOpsReply(
    [{ op: "update", id: 9, ok: false, error: "stale patch" }],
    "Done.",
    "",
  );
  expect(silentVoice.voice).toBe("");

  const partial = reconcileWidgetOpsReply(
    [
      { op: "update", id: 9, ok: true },
      { op: "update", id: 9, ok: false, error: "bad color" },
    ],
    "Updated the widget.",
    "Updated the widget.",
  );
  expect(partial.narration).toBe(
    "Updated the widget. Note: some widget changes didn't apply: bad color",
  );
  expect(partial.voice).toBe(
    "Updated the widget. Note: some widget changes didn't apply: bad color",
  );
});

test("canvasDuplicateGuardNote names the existing widget and the drop", () => {
  const note = canvasDuplicateGuardNote([liveRow]);
  expect(note).toContain('"Transcript Toggle Widget" (id 9)');
  expect(note).toContain("Dropped canvas slot edits");
  expect(note).toContain("instead of creating a canvas duplicate");
});

test("App surfaces failed overlayWidgetOps as an error notice", async () => {
  const repoRoot = join(import.meta.dir, "..");
  const app = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  expect(app).toContain("const applyOverlayWidgetResult = useCallback(");
  expect(app).toContain('(op as { ok?: boolean }).ok === false');
  expect(app).toContain("Widget edit failed: ${why}");
  expect(app).toContain('queryKey: ["overlayWidgets"]');
});
