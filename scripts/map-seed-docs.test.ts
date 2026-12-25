// Pin the wiring-map seed and API.md to the UI Manager's three documents and
// shell pieces (chip shell / registry audit). The seed map is the reset point
// for the instruction ledger, so a piece added to the app must be present in
// the seed and in the upgrade path for stored maps; API.md is the public
// contract for the chip-arrangement document.

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { buildSeedMap } from "../server/src/robotMapSeed";
import { upgradeMapDoc } from "../server/src/actions/map";

const repoRoot = join(import.meta.dir, "..");

const UI_PIECES = [
  "store-menu",
  "store-chips",
  "store-shell",
  "found-preview",
  "found-inputbar",
];

test("the seed map carries the UI Manager documents and shell pieces", () => {
  const map = buildSeedMap();
  const byId = new Map(map.nodes.map((n) => [n.id, n] as const));
  const expected: Array<[string, string, "storage" | "foundation"]> = [
    ["store-menu", "menu_arrangement", "storage"],
    ["store-chips", "chip_arrangement", "storage"],
    ["store-shell", "shell_layout", "storage"],
    ["found-preview", "Preview shell", "foundation"],
    ["found-inputbar", "Input bar piece", "foundation"],
  ];
  for (const [id, label, kind] of expected) {
    expect(byId.get(id)?.label).toBe(label);
    expect(byId.get(id)?.kind).toBe(kind);
  }
  expect(map.version).toBe(11);
  expect(map.nodes.length).toBe(72);
  expect(map.edges.length).toBe(115);

  const insMenu = byId.get("ins-menu");
  expect(insMenu?.detail).toContain("getMenuArrangement");
  expect(insMenu?.detail).toContain("getShellLayout");

  const hasEdge = (from: string, to: string) =>
    map.edges.some((e) => e.from === from && e.to === to);
  expect(hasEdge("found-preview", "store-chips")).toBe(true);
  expect(hasEdge("found-inputbar", "store-chips")).toBe(true);
  expect(hasEdge("pass-place", "store-menu")).toBe(true);
  expect(hasEdge("pass-place", "store-shell")).toBe(true);
});

test("a stored v10 map upgrades once to the UI Manager pieces", () => {
  const upgraded = upgradeMapDoc({ version: 10, nodes: [], edges: [] });
  const ids = new Set(upgraded.nodes.map((n) => n.id));
  for (const id of UI_PIECES) expect(ids.has(id)).toBe(true);
  expect(upgraded.version).toBe(11);
  // Already at v11: idempotent, no duplicates.
  const again = upgradeMapDoc(upgraded);
  expect(again.nodes.length).toBe(upgraded.nodes.length);
  expect(new Set(again.nodes.map((n) => n.id)).size).toBe(again.nodes.length);
});

test("API.md documents the full chip-arrangement contract", async () => {
  const api = await readFile(join(repoRoot, "API.md"), "utf8");
  const start = api.indexOf("## Chip arrangement (the UI Manager)");
  const end = api.indexOf("## Shell layout (the UI Manager)");
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  const section = api.slice(start, end);

  const { normalizeChipArrangement } = await import(
    "../server/src/actions/chips"
  );
  const doc = normalizeChipArrangement(null);
  for (const key of Object.keys(doc)) {
    expect(section).toContain(key);
  }
  for (const key of Object.keys(doc.preview)) {
    expect(section).toContain(key);
  }
  for (const key of Object.keys(doc.inputBar)) {
    expect(section).toContain(key);
  }
  expect(section).toContain("getChipArrangement");
  expect(section).toContain("saveChipArrangement");
  expect(section).toContain("preview: {");
  expect(section).toContain("inputBar: {");
  expect(section).toContain("terminal: {x,y} | null");
  expect(section).toContain("spot: {x,y} | null");

  const schema = await readFile(join(repoRoot, "server/src/schema.ts"), "utf8");
  for (const table of ["menu_arrangement", "chip_arrangement", "shell_layout"]) {
    expect(schema).toContain(`sqliteTable("${table}"`);
  }
});
