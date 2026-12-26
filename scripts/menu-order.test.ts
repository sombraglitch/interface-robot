// Direct menu-row reordering: the pure move helper keeps every id, respects
// locked/protected positions, and the App wiring persists the FULL affected
// tab order to menu_arrangement.

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { moveMenuItem } from "../client/src/menu-order";
import { MENU_GUIDE } from "../server/src/actions/guides";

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
  expect(app).toContain("import { moveMenuItem } from \"./menu-order\"");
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
