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

test("registry pins the shell controls and their persistence metadata", () => {
  const byId = new Map(CONTROL_REGISTRY.map((def) => [def.id, def] as const));
  // Every stage chip, preview card, and the input bar is in the inventory.
  for (const id of [
    "chat-chip",
    "dock-chip",
    "camera-chip",
    "terminal-chip",
    "canvas-chip",
    "avatar-chip",
    "preview-terminal",
    "preview-chat",
    "preview-camera",
    "input-bar",
  ]) {
    expect(byId.get(id)?.tab).toBe("stage");
  }
  // Exact persisted set: these are the controls backed by shell_layout,
  // chip_arrangement, menu/storage rows, or localStorage. Any new persisted
  // control must be added here consciously (stale metadata fails this test).
  expect(
    CONTROL_REGISTRY.filter((def) => def.persisted)
      .map((def) => def.id)
      .sort(),
  ).toEqual(
    [
      "approval-gates",
      "avatar-chip",
      "avatar-mute",
      "avatar-skin",
      "camera-chip",
      "chip-basket",
      "canvas-app",
      "canvas-chip",
      "canvas-memory",
      "chat-chip",
      "chip-positions-reset",
      "dock-chip",
      "dock-opens-as",
      "drag-chips",
      "history",
      "input-bar",
      "orb-voice",
      "overlay-code",
      "preview-camera",
      "preview-chat",
      "preview-terminal",
      "react",
      "saved-captures",
      "section-length",
      "sections",
      "terminal",
      "terminal-chip",
      "tool-library",
      "transcript",
      "wallpaper-canvas",
      "wallpaper-intro",
      "window-dock",
    ].sort(),
  );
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
