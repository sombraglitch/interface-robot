// Menu registry pin: every control in the plain-data registry
// (client/src/registry.ts) has exactly one case in App's
// renderMenuControl switch, and vice versa — a registry row without
// a handler (or a handler without a row) fails here instead of
// rendering a blank menu row. Protected entries stay exactly the
// three the arrangement guardrail promises.

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { CONTROL_REGISTRY } from "../client/src/registry";

const repoRoot = join(import.meta.dir, "..");

test("registry ids are unique and protected entries are the promised three", () => {
  const ids = CONTROL_REGISTRY.map((d) => d.id);
  expect(new Set(ids).size).toBe(ids.length);
  const protectedIds = CONTROL_REGISTRY.filter((d) => d.protected)
    .map((d) => d.id)
    .sort();
  expect(protectedIds).toEqual(["camera-power", "chat-chip", "menu-button"]);
});

test("every non-stage registry id has exactly one renderMenuControl case (and vice versa)", async () => {
  const src = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  const switchAt = src.indexOf("switch (def.id)");
  expect(switchAt).toBeGreaterThan(-1);
  // The switch lives inside renderMenuControl, which ends at the next
  // two-space-indented closing of the const arrow function.
  const end = src.indexOf("\n  };\n", switchAt);
  expect(end).toBeGreaterThan(switchAt);
  const slice = src.slice(switchAt, end);
  const caseIds = [...slice.matchAll(/case "([^"]+)":/g)].map((m) => m[1]!);
  expect(new Set(caseIds).size).toBe(caseIds.length);
  // Stage-group entries are chrome rendered on the stage itself
  // (chips, gestures, the ask bar), never through the menu switch —
  // the sheet renders only the four menu tabs.
  expect([...caseIds].sort()).toEqual(
    CONTROL_REGISTRY.filter((d) => d.tab !== "stage")
      .map((d) => d.id)
      .sort(),
  );
});
