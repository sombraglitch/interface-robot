// Widget-remove routing: any request naming widget(s) with a remove/erase/
// delete/hide (or clear) verb must reach the Interface Robot pass BEFORE the
// local clear-overlay and named-piece removal branches; direct clear-canvas
// commands (canvas named, no widget mentioned) keep their local route.

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isWidgetRemoveRequest } from "../client/src/capability-authoring";

const repoRoot = join(import.meta.dir, "..");

test("widget + remove/erase/delete/hide routes to the Robot pass", () => {
  for (const phrase of [
    "remove the widget",
    "remove widgets",
    "erase the widget",
    "erase widgets from the screen",
    "delete the widget",
    "delete widgets",
    "hide the widget",
    "hide widgets",
    "hide the Star Tap Game widget",
    "remove the Panels Lab Widget",
    "delete widget 2",
    "clear the widget overlay",
    "get rid of the widget",
    "REMOVE WIDGET",
    // Ambiguous requests that name a widget still route to the pass,
    // never to an automated clear canvas.
    "remove the widget and clear the canvas",
    "clear everything and remove the widget",
  ]) {
    expect(isWidgetRemoveRequest(phrase), phrase).toBe(true);
  }
});

test("direct canvas/piece commands without a widget mention are not widget-remove", () => {
  for (const phrase of [
    "clear canvas",
    "clear the canvas",
    "clear the screen",
    "clear overlays",
    "clear the overlay",
    "remove the overlay",
    "erase elements",
    "remove the laser",
    "take the UFO off",
    "create a widget",
    "show the widget",
    "make the widget bigger",
    "",
  ]) {
    expect(isWidgetRemoveRequest(phrase), phrase).toBe(false);
  }
  expect(isWidgetRemoveRequest(undefined)).toBe(false);
  expect(isWidgetRemoveRequest(null)).toBe(false);
});

test("App routes widget removal before every local clear/remove-canvas branch", async () => {
  const app = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  const guard = app.indexOf("if (isWidgetRemoveRequest(text))");
  expect(guard).toBeGreaterThan(-1);
  expect(app.slice(guard, guard + 200)).toContain("placeOverlay(text, viaVoice);");
  expect(app).toContain("isWidgetRemoveRequest,");

  // Before erase-marks, clear-overlay, and named-piece removal.
  const eraseMarks = app.indexOf("Erase the agent's marks.");
  const clearOverlay = app.indexOf("Clear the HTML overlay layer");
  const namedRemoval = app.indexOf("Named-piece removal:");
  const removeOverlayPieceCall = app.indexOf("removeOverlayPiece(text, viaVoice);");
  expect(eraseMarks).toBeGreaterThan(guard);
  expect(clearOverlay).toBeGreaterThan(guard);

  expect(namedRemoval).toBeGreaterThan(guard);
  expect(removeOverlayPieceCall).toBeGreaterThan(guard);

  // Direct clear-canvas command preserved (canvas named, no widget): the
  // local clear branch still matches clear/remove/erase + canvas and empties
  // the canvas creation only.
  expect(app).toContain(
    "/\\b(clear|remove|erase)\\b[^.]*\\b(overlays?|elements?|canvas)\\b/.test(t)",
  );
  expect(app).toContain("explicitEmptySaveRef.current = true;");
  expect(app).toContain("setSlots(EMPTY_SLOTS);");
  const clearEnd = app.indexOf("Named-piece removal:", clearOverlay);
  expect(clearEnd).toBeGreaterThan(clearOverlay);
  const clearBlock = app.slice(clearOverlay, clearEnd);
  expect(clearBlock).not.toContain("overlayWidget");
  expect(clearBlock).not.toContain("overlay_widget");
});

test("server resolves Robot hide/remove/update targets by existing name when id is omitted", async () => {
  const widgets = await readFile(
    join(repoRoot, "server/src/actions/widgets.ts"),
    "utf8",
  );
  expect(widgets).toContain("findNamedOverlayWidget");
  expect(widgets).toContain("async function resolveWidgetOpId(");
  expect(widgets).toContain(
    "needs an existing id or an exact widget name — nothing was changed.",
  );
  // Hide only sets the flag; remove deletes the row.
  expect(widgets).toContain("hidden: args.hidden, updatedAt: new Date()");
  expect(widgets).toContain("await db\n          .delete(schema.overlayWidgets)");
});
