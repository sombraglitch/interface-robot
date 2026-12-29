// Deterministic overlay-widget index/search (slice 3): compact projection
// injected into Robot passes and deterministic lookup helpers.

import { expect, test } from "bun:test";
import {
  compactOverlayWidget,
  compactOverlayWidgets,
  findNamedOverlayWidget,
  searchOverlayWidgets,
  type OverlayWidgetLike,
} from "../client/src/overlay-widget-index";

const widgets: OverlayWidgetLike[] = [
  {
    id: 2,
    name: "Star Catcher Game",
    label: "Game",
    capabilityId: "panels.show",
    x: 35,
    y: 15,
    size: 64,
    hidden: false,
  },
  {
    id: 1,
    name: "Panels Lab Widget",
    label: "Panels Lab",
    capabilityId: "panels.show",
    x: 2,
    y: 2,
    size: 44,
    hidden: false,
  },
];

test("compact projection is exactly {id,name,label,capabilityId,x,y,size,hidden} and id-ascending", () => {
  expect(compactOverlayWidget(widgets[0]!)).toEqual({
    id: 2,
    name: "Star Catcher Game",
    label: "Game",
    capabilityId: "panels.show",
    x: 35,
    y: 15,
    size: 64,
    hidden: false,
  });
  expect(Object.keys(compactOverlayWidget(widgets[0]!))).toEqual([
    "id",
    "name",
    "label",
    "capabilityId",
    "x",
    "y",
    "size",
    "hidden",
  ]);
  expect(compactOverlayWidgets(widgets).map((w) => w.id)).toEqual([1, 2]);
});

test("search is deterministic, case-insensitive, and matches id/name/label/capabilityId", () => {
  expect(searchOverlayWidgets(widgets, "").map((w) => w.id)).toEqual([1, 2]);
  expect(searchOverlayWidgets(widgets, "   ").map((w) => w.id)).toEqual([1, 2]);
  expect(searchOverlayWidgets(widgets, "1").map((w) => w.id)).toEqual([1]);
  expect(searchOverlayWidgets(widgets, "GAME").map((w) => w.id)).toEqual([2]);
  expect(searchOverlayWidgets(widgets, "panels lab").map((w) => w.id)).toEqual([
    1,
  ]);
  expect(
    searchOverlayWidgets(widgets, "panels.show").map((w) => w.id),
  ).toEqual([1, 2]);
  expect(searchOverlayWidgets(widgets, "no-such-widget")).toEqual([]);
});

test("general-purpose widgets (capabilityId null) compact and search honestly", () => {
  const general: OverlayWidgetLike = {
    id: 3,
    name: "Color Blocks Game",
    label: "Blocks",
    capabilityId: null,
    x: 40,
    y: 68,
    size: 64,
    hidden: false,
  };
  expect(compactOverlayWidget(general)).toEqual({
    id: 3,
    name: "Color Blocks Game",
    label: "Blocks",
    capabilityId: null,
    x: 40,
    y: 68,
    size: 64,
    hidden: false,
  });
  const all = [...widgets, general];
  expect(searchOverlayWidgets(all, "game").map((w) => w.id)).toEqual([2, 3]);
  expect(searchOverlayWidgets(all, "panels.show").map((w) => w.id)).toEqual([
    1, 2,
  ]);
  // A null capability id is never searchable as the string "null"/"".
  expect(searchOverlayWidgets(all, "null").map((w) => w.id)).toEqual([]);
  expect(findNamedOverlayWidget(all, "panels.show")?.id).toBe(1);
  expect(findNamedOverlayWidget(all, "Color Blocks Game")?.id).toBe(3);
  expect(findNamedOverlayWidget(all, "Star Catcher Game")?.id).toBe(2);
});

test("findNamedOverlayWidget resolves id, name, label, capabilityId; ties pick lowest id", () => {
  expect(findNamedOverlayWidget(widgets, 2)?.id).toBe(2);
  expect(findNamedOverlayWidget(widgets, "1")?.id).toBe(1);
  expect(findNamedOverlayWidget(widgets, "panels lab widget")?.id).toBe(1);
  expect(findNamedOverlayWidget(widgets, "Game")?.id).toBe(2);
  // capabilityId is shared by both: deterministic lowest id wins.
  expect(findNamedOverlayWidget(widgets, "panels.show")?.id).toBe(1);
  expect(findNamedOverlayWidget(widgets, "nope")).toBeUndefined();
  expect(findNamedOverlayWidget(widgets, null)).toBeUndefined();
});
