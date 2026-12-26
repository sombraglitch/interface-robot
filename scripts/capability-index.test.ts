// Capability index: code-side relevance gating for the wiring map's optional
// shell catalogs (menu, dock, library, templates), plus prompt-size
// regression budgets. Uses the built-in seed map only; no DB or map schema
// changes.

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  CAPABILITY_GUIDE_IDS,
  CAPABILITY_INDEX,
  dockRelevant,
  libraryRelevant,
  menuRelevant,
  relevantCapabilityGuideIds,
  templatesRelevant,
} from "../server/src/actions/capability-index";
import {
  GUIDE_DEFAULTS,
  guideSetFromMap,
  robotMapSchema,
} from "../server/src/actions/map";
import { buildSeedMap } from "../server/src/robotMapSeed";
import { LIBRARY_CATALOG } from "../server/src/actions/dock";
import { templateCatalogText } from "../server/src/actions/templates";

const repoRoot = join(import.meta.dir, "..");
const SHELL_IDS = ["ins-menu", "ins-dock", "ins-library", "ins-templates"];

function seedGuides() {
  return guideSetFromMap(robotMapSchema.parse(buildSeedMap()));
}

test("CAPABILITY_INDEX only names real instruction node ids", () => {
  expect(CAPABILITY_INDEX.length).toBeGreaterThan(0);
  for (const entry of CAPABILITY_INDEX) {
    expect(entry.guides.length).toBeGreaterThan(0);
    for (const id of entry.guides) {
      expect(id in GUIDE_DEFAULTS).toBe(true);
      expect(CAPABILITY_GUIDE_IDS).toContain(id);
    }
  }
  for (const id of SHELL_IDS) expect(CAPABILITY_GUIDE_IDS).toContain(id);
});

test("shell catalogs are relevance-gated by the user's ask or on-screen state", () => {
  expect(menuRelevant("rearrange the menu")).toBe(true);
  expect(menuRelevant("move the toggles up/down in each category")).toBe(true);
  expect(menuRelevant("put transcript first")).toBe(true);
  expect(menuRelevant("move the tracker to the top")).toBe(true);
  expect(menuRelevant("move the input bar to top-left")).toBe(false);
  expect(menuRelevant("put a yellow star on my head")).toBe(false);
  expect(menuRelevant("put the live AI toggle on the canvas")).toBe(true);
  expect(menuRelevant("update the panels control")).toBe(true);
  expect(menuRelevant("remove the transcript toggle from the canvas")).toBe(
    true,
  );
  expect(dockRelevant("save this to the dock")).toBe(true);
  expect(dockRelevant("put a yellow star on my head")).toBe(false);
  expect(libraryRelevant("open the calculator", "")).toBe(true);
  expect(
    libraryRelevant("put a yellow star on my head", '<div data-lib-app="notes"></div>'),
  ).toBe(true);
  expect(libraryRelevant("put a yellow star on my head", "")).toBe(false);
  expect(templatesRelevant("use the answer-card template")).toBe(true);
  expect(templatesRelevant("put a yellow star on my head")).toBe(false);

  const ordinaryDraw = relevantCapabilityGuideIds({
    passId: "pass-draw",
    instruction: undefined,
    slotsHtml: "",
  });
  for (const id of SHELL_IDS) expect(ordinaryDraw.has(id)).toBe(false);
  for (const id of [
    "ins-slot",
    "ins-sense",
    "ins-avatar",
    "ins-video",
    "ins-wallpaper",
    "ins-charter",
    "ins-tracker",
    "ins-tracking",
    "ins-targeting",
    "ins-next-step",
  ]) {
    expect(ordinaryDraw.has(id)).toBe(true);
  }

  expect(
    relevantCapabilityGuideIds({
      passId: "pass-place",
      instruction: "rearrange the menu",
      slotsHtml: "",
    }).has("ins-menu"),
  ).toBe(true);
  expect(
    relevantCapabilityGuideIds({
      passId: "pass-place",
      instruction: "save this to the dock",
      slotsHtml: "",
    }).has("ins-dock"),
  ).toBe(true);
  expect(
    relevantCapabilityGuideIds({
      passId: "pass-place",
      instruction: "open the calculator",
      slotsHtml: "",
    }).has("ins-library"),
  ).toBe(true);
  expect(
    relevantCapabilityGuideIds({
      passId: "pass-place",
      instruction: "use the answer-card template",
      slotsHtml: "",
    }).has("ins-templates"),
  ).toBe(true);
});

test("indexed guides never leak through extras() on draw/place", () => {
  const guides = seedGuides();
  const drawExtras = guides.extras("pass-draw", [
    "ins-slot",
    "ins-sense",
    "ins-video",
    "ins-next-step",
    "ins-avatar",
    "ins-wallpaper",
    "ins-dock",
    "ins-library",
    "ins-templates",
    "ins-terminal",
    "ins-charter",
    "ins-tracking",
    "ins-tracker",
    "ins-targeting",
    ...CAPABILITY_GUIDE_IDS,
  ]);
  expect(drawExtras).toEqual([]);
  const placeExtras = guides.extras("pass-place", [
    "ins-slot",
    "ins-sense",
    "ins-visual-answer",
    "ins-video",
    "ins-avatar",
    "ins-wallpaper",
    "ins-balance",
    "ins-show",
    "ins-look",
    "ins-dock",
    "ins-library",
    "ins-templates",
    "ins-terminal",
    "ins-charter",
    "ins-tracking",
    "ins-tracker",
    "ins-targeting",
    ...CAPABILITY_GUIDE_IDS,
  ]);
  expect(placeExtras).toEqual([]);
  // A menu ask still loads the menu guide through the explicit path.
  expect(
    guides.line("pass-place", "ins-menu").join("\n"),
  ).toContain("THE MENU IS REAL");
});

test("prompt-size regression: ordinary draw/place carry no shell catalogs and stay under budget", () => {
  const guides = seedGuides();
  const textFor = (id: string): string => {
    let t = guides.text(id) ?? "";
    if (id === "ins-templates") {
      t = t.replace("{{template catalog}}", templateCatalogText());
    }
    if (id === "ins-library") {
      t = t.replace(
        "{{app pointers}}",
        LIBRARY_CATALOG.map((a) => `- ${a.pointer}`).join("\n"),
      );
    }
    return t;
  };
  const effectiveIds = (passId: string, instruction?: string) => {
    const relevant = relevantCapabilityGuideIds({
      passId,
      instruction,
      slotsHtml: "",
    });
    return [...relevant].filter((id) => guides.wired(passId, id));
  };
  const effectiveChars = (passId: string, instruction?: string) =>
    effectiveIds(passId, instruction).reduce(
      (n, id) => n + textFor(id).length,
      0,
    );
  const effectiveText = (passId: string, instruction?: string) =>
    effectiveIds(passId, instruction).map(textFor).join("\n");

  const ordinaryDraw = effectiveChars("pass-draw");
  const ordinaryPlace = effectiveChars("pass-place");
  expect(ordinaryDraw).toBe(48_952);
  expect(ordinaryPlace).toBe(60_244);
  expect(ordinaryDraw).toBeLessThan(50_000);
  expect(ordinaryPlace).toBeLessThan(61_000);

  const drawText = effectiveText("pass-draw");
  const placeText = effectiveText("pass-place");
  for (const marker of [
    "THE MENU IS REAL",
    "THE GENERAL-PURPOSE LIBRARY",
    "TEMPLATES — PROVEN SHAPES",
    "WORKING WITH THE DOCK",
  ]) {
    expect(drawText).not.toContain(marker);
    expect(placeText).not.toContain(marker);
  }
  expect(effectiveText("pass-place", "rearrange the menu")).toContain(
    "THE MENU IS REAL",
  );
  // Natural menu-rearrangement wording retrieves the menu guide too.
  const togglePhrase = "move the toggles up/down in each category";
  expect(
    relevantCapabilityGuideIds({
      passId: "pass-place",
      instruction: togglePhrase,
      slotsHtml: "",
    }).has("ins-menu"),
  ).toBe(true);
  expect(effectiveText("pass-place", togglePhrase)).toContain(
    "THE MENU IS REAL",
  );
  expect(effectiveChars("pass-place", togglePhrase)).toBe(63_068);
  expect(effectiveText("pass-draw")).toContain("SLOT");
  expect(effectiveText("pass-place")).toContain("THE SHOW");
});

test("draw and place compose through the capability index and pass includes", async () => {
  const src = await readFile(
    join(repoRoot, "server/src/actions/canvas.ts"),
    "utf8",
  );
  expect(src.match(/relevantCapabilityGuideIds\(/g)?.length).toBe(2);
  expect(src.match(/\.\.\.CAPABILITY_GUIDE_IDS/g)?.length).toBe(2);
  expect(src).toContain('includeGuide: capabilityIds.has("ins-dock")');
  expect(src).toContain('capabilityIds.has("ins-library")');
  expect(src).toContain('capabilityIds.has("ins-templates")');
  expect(src).toContain('capabilityIds.has("ins-menu")');
});
