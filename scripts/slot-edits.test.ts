// Slot edit signaling: over-cap edits drop to keep (never truncated),
// missing/ambiguous patches and JS drops carry plain-words notes, and
// the client landing reports patches that no longer match on screen.

import { expect, test } from "bun:test";
import { cleanSlotEdits } from "../server/src/actions/slots";
import { SLOT_CAPS } from "../server/src/actions/shared";
// The client landing twin (applySlotEdits in client/src/dock.ts) is
// covered end-to-end in the browser checks instead: importing it here
// would pull app-shared.tsx into the server tsconfig (no JSX).

const keep = { mode: "keep" as const, code: "", find: "" };
const cur = { html: "<p>hello</p>", css: "/*c*/", js: "let a = 1;" };

test("over-cap replace drops to keep with a note (no silent truncation)", () => {
  const big = "x".repeat(SLOT_CAPS.html + 1);
  const { edits, notes } = cleanSlotEdits(cur, {
    html: { mode: "replace", code: big, find: "" },
    css: keep,
    js: keep,
  });
  expect(edits.html.mode).toBe("keep");
  expect(notes.join(" ")).toContain("HTML edit dropped");
  expect(notes.join(" ")).toContain("over the 36,000-char cap");
});

test("patch whose result exceeds the cap drops with a note", () => {
  const long = "a".repeat(35_000);
  const { edits, notes } = cleanSlotEdits(
    { ...cur, html: long },
    {
      html: { mode: "patch", code: "b".repeat(2_000), find: "a" },
      css: keep,
      js: keep,
    },
  );
  expect(edits.html.mode).toBe("keep");
  expect(notes.join(" ")).toContain("patch dropped");
});

test("patch with no match in the sent slot drops with a note", () => {
  const { edits, notes } = cleanSlotEdits(cur, {
    html: { mode: "patch", code: "<p>new</p>", find: "<p>absent</p>" },
    css: keep,
    js: keep,
  });
  expect(edits.html.mode).toBe("keep");
  expect(notes.join(" ")).toContain("didn't match anything in the slot as sent");
});

test("ambiguous patch still lands on the first match, with a note", () => {
  const { edits, notes } = cleanSlotEdits(
    { ...cur, html: "<p>x</p><p>x</p>" },
    {
      html: { mode: "patch", code: "<p>y</p>", find: "<p>x</p>" },
      css: keep,
      js: keep,
    },
  );
  expect(edits.html.mode).toBe("patch");
  expect(notes.join(" ")).toContain("matched 2 places");
  expect(notes.join(" ")).toContain("first only");
});

test("clean unique patch passes with no notes", () => {
  const { edits, notes } = cleanSlotEdits(cur, {
    html: { mode: "patch", code: "<p>bye</p>", find: "<p>hello</p>" },
    css: keep,
    js: keep,
  });
  expect(edits.html).toEqual({ mode: "patch", code: "<p>bye</p>", find: "<p>hello</p>" });
  expect(notes).toEqual([]);
});

test("unparseable JS replace drops to keep with a note", () => {
  const { edits, notes } = cleanSlotEdits(cur, {
    html: keep,
    css: keep,
    js: { mode: "replace", code: "const = = = ;", find: "" },
  });
  expect(edits.js.mode).toBe("keep");
  expect(notes.join(" ")).toContain("JS edit dropped");
});

test("CSS positioning #ov-root drops to keep with a note (freeform path)", () => {
  const banned = "#ov-root { position: relative; }";
  const replaced = cleanSlotEdits(cur, {
    html: keep,
    css: { mode: "replace", code: banned, find: "" },
    js: keep,
  });
  expect(replaced.edits.css.mode).toBe("keep");
  expect(replaced.notes.join(" ")).toContain("position or size #ov-root");

  // A patch introducing the banned rule drops too (checked on the
  // resulting CSS, exactly as the client would land it).
  const patched = cleanSlotEdits(
    { ...cur, css: "#ov-root { color: red; }" },
    {
      html: keep,
      css: { mode: "patch", code: "position: relative;", find: "color: red;" },
      js: keep,
    },
  );
  expect(patched.edits.css.mode).toBe("keep");
  expect(patched.notes.join(" ")).toContain("#ov-root");

  // Cosmetic #ov-root styles (the allowed kind) pass untouched.
  const cosmetic = cleanSlotEdits(cur, {
    html: keep,
    css: { mode: "replace", code: "#ov-root { font-family: serif; overflow: hidden; }", find: "" },
    js: keep,
  });
  expect(cosmetic.edits.css.mode).toBe("replace");
  expect(cosmetic.notes).toEqual([]);

  // A clean patch on a slot already carrying a banned rule drops:
  // the resulting CSS still breaks the rule, and a full clean
  // replace is the way back in.
  const legacy = cleanSlotEdits(
    { ...cur, css: "#ov-root { position: relative; } .x{color:blue}" },
    {
      html: keep,
      css: { mode: "patch", code: "color:green", find: "color:blue" },
      js: keep,
    },
  );
  expect(legacy.edits.css.mode).toBe("keep");
});

test("non-video iframe HTML is sanitized with a note", () => {
  const { edits, notes } = cleanSlotEdits(cur, {
    html: {
      mode: "replace",
      code: '<iframe src="https://evil.example/x"></iframe>hi',
      find: "",
    },
    css: keep,
    js: keep,
  });
  expect(edits.html.code).not.toContain("evil.example");
  expect(notes.join(" ")).toContain("sanitized");
});

