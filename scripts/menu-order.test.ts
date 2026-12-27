// Direct menu-row reordering: the pure move helper keeps every id, respects
// locked/protected positions, and the App wiring persists the FULL affected
// tab order to menu_arrangement.

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  isMenuRearrangeRequest,
  moveMenuItem,
} from "../client/src/menu-order";
import { MENU_GUIDE } from "../server/src/actions/guides";
import {
  menuArrangementLines,
  normalizeMenuArrangement,
} from "../server/src/actions/menu";

const repoRoot = join(import.meta.dir, "..");

test("moveMenuItem reorders within a tab and keeps every id", () => {
  const base = ["live-ai", "tracker", "panels", "transcript"];
  expect(moveMenuItem(base, "transcript", 0)).toEqual([
    "transcript",
    "live-ai",
    "tracker",
    "panels",
  ]);
  expect(moveMenuItem(base, "live-ai", 2)).toEqual([
    "tracker",
    "panels",
    "live-ai",
    "transcript",
  ]);
  expect(moveMenuItem(base, "tracker", 99)).toEqual([
    "live-ai",
    "panels",
    "transcript",
    "tracker",
  ]);
  // Unknown id is a copy, no change.
  expect(moveMenuItem(base, "nope", 0)).toEqual(base);
  // No id is ever lost or duplicated.
  const moved = moveMenuItem(base, "panels", 1);
  expect([...moved].sort()).toEqual([...base].sort());
});

test("moveMenuItem never moves a locked control or inserts before one", () => {
  const camera = ["camera-power", "selfie-flip", "look", "media"];
  // camera-power is protected/first; even a drop above it lands after it.
  expect(moveMenuItem(camera, "media", 0, ["camera-power"])).toEqual([
    "camera-power",
    "media",
    "selfie-flip",
    "look",
  ]);
  // The locked row itself cannot be dragged.
  expect(moveMenuItem(camera, "camera-power", 3, ["camera-power"])).toEqual(
    camera,
  );
});

test("App renders draggable rows per tab and persists the full affected tab order", async () => {
  const app = await readFile(
    join(repoRoot, "client/src/App.tsx"),
    "utf8",
  );
  expect(app).toContain('import { isMenuRearrangeRequest, moveMenuItem } from "./menu-order";');
  expect(app).toContain("data-menu-drag-handle");
  expect(app).toContain("aria-label={`Drag to reorder ${def.label}`}");
  expect(app).toContain("const onMenuRowPointerDown");
  expect(app).toContain("const onMenuRowPointerMove");
  expect(app).toContain("moveMenuItem(");
  expect(app).toContain("persistMenuTabOrder(tab, order)");
  expect(app).toContain(
    "saveMenuMutateRef.current({ tabs: { [tab]: ids } })",
  );
  expect(app).toContain("data-menu-row-id={def.id}");
  expect(app).toContain("data-menu-row-tab={menuTab}");
  // Long-press arming is a timer; the handle arms immediately.
  expect(app).toContain("armed: onHandle");
  expect(app).toContain("}, 450);");
});

test("menu rearrangement hands the Robot the current order before it returns an order", async () => {
  const canvas = await readFile(
    join(repoRoot, "server/src/actions/canvas.ts"),
    "utf8",
  );
  expect(canvas.match(/menuArrangementLines\(/g)?.length).toBe(2);
  expect(canvas.match(/loadShellLayout\(ctx\)/g)?.length).toBe(2);
  expect(
    canvas.match(/shellLayoutDoc\.capabilities\.placements/g)?.length,
  ).toBe(2);
  expect(canvas.match(/\.\.\.menuLines/g)?.length).toBe(2);
});

test("input submission guards and timeout funnel stay in place", async () => {
  const app = await readFile(
    join(repoRoot, "client/src/App.tsx"),
    "utf8",
  );
  const passes = await readFile(
    join(repoRoot, "client/src/use-passes.ts"),
    "utf8",
  );
  // Busy guards cross-check both in-flight flags on every input path.
  expect(app).toContain("if (askBusyRef.current || placeBusyRef.current)");
  expect(passes).toContain("if (placeBusyRef.current || askBusyRef.current)");
  // Place/remove requests are bounded by the same ask timeout as the other
  // input passes; a stalled request can't wedge the input forever.
  expect(passes).toContain("return withAskTimeout(\n        api.placeOverlay({");
  expect(passes).toContain("const data = await withAskTimeout(\n        api.placeOverlay({");
  // Voice input keeps its final words if the send is refused.
  expect(app).toContain("runCommand(finalText, true);\n          if (!chatBusyRef.current) setQuestion(\"\");");
});

test("MENU_GUIDE requires complete affected tab orders, never partial ones", () => {
  expect(MENU_GUIDE).toContain(
    "For EVERY group you touch, return that group's COMPLETE list of control ids in the final order",
  );
  expect(MENU_GUIDE).toContain("never return a partial list or only the moved ids");
  expect(MENU_GUIDE).toContain("unnamed groups keep their stored order");
  expect(MENU_GUIDE).toContain(
    "move the toggles up/down in each category",
  );
});

test("menuArrangementLines gives the Robot current ids, labels, and order for all four tabs", () => {
  const doc = normalizeMenuArrangement({
    version: 1,
    tabs: {
      controls: ["transcript", "live-ai", "tracker", "panels"],
      camera: ["camera-power", "media"],
      windows: ["clear-overlay"],
      settings: ["how-it-works"],
    },
  });
  const lines = menuArrangementLines(doc).join("\n");
  expect(lines).toContain("THE MENU AS IT STANDS RIGHT NOW");
  expect(lines).toContain(
    "- controls: transcript · Transcript | live-ai · Live AI | tracker · Tracker | panels · Panels",
  );
  expect(lines).toContain(
    "- camera: camera-power · Camera | media · Media | selfie-flip · Selfie camera | look · Look",
  );
  expect(lines).toContain("- windows: clear-overlay · Clear overlay");
  expect(lines).toContain("- settings: how-it-works · How it works");
  expect(lines).toContain(
    "return the COMPLETE id list for every tab you change",
  );
});

test("menu-rearrange routing catches question-style named-toggle asks before local toggles", async () => {
  for (const phrase of [
    "can you move the live AI toggle to the bottom",
    "move the toggles up/down in each category",
    "rearrange the menu",
    "put transcript first",
  ]) {
    expect(isMenuRearrangeRequest(phrase)).toBe(true);
  }
  expect(isMenuRearrangeRequest("move the input bar to top-left")).toBe(false);
  expect(isMenuRearrangeRequest("put a yellow star on my head")).toBe(false);

  const app = await readFile(
    join(repoRoot, "client/src/App.tsx"),
    "utf8",
  );
  const menuRoute = app.indexOf("if (isMenuRearrangeRequest(text))");
  const liveAiRoute = app.indexOf("if (liveAiCommand)");
  expect(menuRoute).toBeGreaterThan(-1);
  expect(liveAiRoute).toBeGreaterThan(menuRoute);
  // The local Live AI toggle no longer matches any sentence naming "live ai".
  expect(app).not.toContain("if (\n      /\\blive ai\\b/.test(t) ||");
  expect(app).toContain("const liveAiCommand =");
});
