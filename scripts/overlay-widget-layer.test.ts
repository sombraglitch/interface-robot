// Overlay-widget layer (slice 2): the App-root widget layer above
// captures/history/menu (z-[60]) and below the orb (z-[70]), unique
// data-ov-root (never id="ov-root"), shared slot runner, canvas-only
// capability calls, and drag math. Source pins + pure helpers; the live
// behavior is covered by the throwaway phone-width proof.

import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  clampWidgetPosition,
  dragWidgetPosition,
  OVERLAY_WIDGET_LAYER_Z,
  parseWidgetSlots,
  WIDGET_BASE_SIZE,
  WIDGET_BASE_WIDTH_CSS,
  WIDGET_DRAG_THRESHOLD_PX,
  WIDGET_HANDLE_SIZE,
  widgetScale,
} from "../client/src/overlay-widget-math";

const repoRoot = join(import.meta.dir, "..");

test("z-order constants: above captures/history/menu (60), below orb (70)", () => {
  expect(OVERLAY_WIDGET_LAYER_Z).toBe(65);
  expect(OVERLAY_WIDGET_LAYER_Z).toBeGreaterThan(60);
  expect(OVERLAY_WIDGET_LAYER_Z).toBeLessThan(70);
  expect(WIDGET_DRAG_THRESHOLD_PX).toBe(6);
});

test("widgetScale: size is whole-widget scale (44 = 1x), clamped 24-80; handle fixed", () => {
  expect(WIDGET_BASE_SIZE).toBe(44);
  expect(WIDGET_HANDLE_SIZE).toBe(44);
  expect(WIDGET_BASE_WIDTH_CSS).toBe("min(50vw, 220px)");
  expect(widgetScale(44)).toBe(1);
  expect(widgetScale(72)).toBe(1.64);
  expect(widgetScale(24)).toBe(0.55);
  expect(widgetScale(80)).toBe(1.82);
  expect(widgetScale(0)).toBe(0.55);
  expect(widgetScale(999)).toBe(1.82);
  expect(widgetScale(undefined)).toBe(1);
});

test("clampWidgetPosition keeps the WHOLE widget box inside the viewport at scale", () => {
  const viewport = { width: 390, height: 844 };
  const box = { width: 195, height: 154 };
  // A stored bottom-right offscreen position is rescued inside the viewport.
  expect(clampWidgetPosition({ x: 95, y: 100 }, box, viewport)).toEqual({
    x: 50,
    y: 81.7,
  });
  // Negative / over-100 clamp to the edges.
  expect(clampWidgetPosition({ x: -20, y: -5 }, box, viewport)).toEqual({
    x: 0,
    y: 0,
  });
  // A position already inside is unchanged (aside from 0.1 flooring).
  expect(clampWidgetPosition({ x: 2, y: 2 }, box, viewport)).toEqual({
    x: 2,
    y: 2,
  });
  // A box larger than the viewport pins to the top-left corner.
  expect(
    clampWidgetPosition({ x: 80, y: 80 }, { width: 600, height: 1000 }, viewport),
  ).toEqual({ x: 0, y: 0 });
  // Zero viewport never yields NaN/Infinity.
  expect(
    clampWidgetPosition({ x: 50, y: 50 }, box, { width: 0, height: 0 }),
  ).toEqual({ x: 0, y: 0 });
});

test("parseWidgetSlots tolerates missing fields and malformed JSON", () => {
  expect(
    parseWidgetSlots(JSON.stringify({ html: "<b>x</b>", css: "b{}", js: "1;" })),
  ).toEqual({ html: "<b>x</b>", css: "b{}", js: "1;" });
  expect(parseWidgetSlots(JSON.stringify({ html: "<b>x</b>" }))).toEqual({
    html: "<b>x</b>",
    css: "",
    js: "",
  });
  expect(parseWidgetSlots("not json")).toEqual({ html: "", css: "", js: "" });
  expect(parseWidgetSlots("null")).toEqual({ html: "", css: "", js: "" });
});

test("dragWidgetPosition: percents of viewport, clamped 0-100, 0.1 rounding", () => {
  expect(
    dragWidgetPosition({ x: 20, y: 30 }, 39, 84.4, { width: 390, height: 844 }),
  ).toEqual({ x: 30, y: 40 });
  expect(
    dragWidgetPosition({ x: 90, y: 90 }, 100, 100, { width: 390, height: 844 }),
  ).toEqual({ x: 100, y: 100 });
  expect(
    dragWidgetPosition({ x: 10, y: 10 }, -100, -100, {
      width: 390,
      height: 844,
    }),
  ).toEqual({ x: 0, y: 0 });
  // Zero viewport never yields NaN/Infinity.
  expect(
    dragWidgetPosition({ x: 20, y: 30 }, 0, 0, { width: 0, height: 0 }),
  ).toEqual({ x: 20, y: 30 });
});

test("widget layer source pins: fixed z-[65], pointer-events split, unique data-ov-root, shared runner, drag persistence, canvas-only caller", async () => {
  const layer = await readFile(
    join(repoRoot, "client/src/overlay-widget-layer.tsx"),
    "utf8",
  );
  const app = await readFile(join(repoRoot, "client/src/App.tsx"), "utf8");
  const runner = await readFile(
    join(repoRoot, "client/src/slot-script-runner.ts"),
    "utf8",
  );

  // App-root fixed layer with the audited stacking + pointer rules.
  expect(layer).toContain('className="fixed inset-0 z-[65]"');
  expect(layer).toContain('style={{ pointerEvents: "none" }}');
  expect(layer).toContain("pointer-events-auto");
  expect(layer).toContain('data-overlay-widget-layer');

  // Unique data-ov-root, never id="ov-root" (check code lines; comments
  // may name the forbidden id when explaining the rule).
  const layerCode = layer
    .split("\n")
    .filter((line) => !line.trim().startsWith("//"))
    .join("\n");
  expect(layer).toContain('const scopeId = `widget-${widget.id}`;');
  expect(layer).toContain("data-ov-root={scopeId}");
  expect(layerCode).not.toContain('id="ov-root"');
  expect(layerCode).not.toContain('<div id=');
  expect(layer).toContain('scopeOvCss(`${OV_BASE_CSS}\\n${slots.css}`, scopeId)');

  // Shared slot runner, host-written capability state, App's canvas handler.
  expect(layer).toContain("createSlotApi(");
  expect(layer).toContain("runSlotScript(");
  expect(layer).toContain("syncCapabilityElements(root)");
  expect(layer).toContain("onClick={onSayClick}");
  // The overlayWidgets query is shared in App (layer gets the rows as a prop
  // so the same list feeds the avatar hostContext index).
  expect(app).toContain("api.listOverlayWidgets({})");
  expect(app).toContain("widgets={overlayWidgets}");
  expect(layer).toContain("widgets: OverlayWidgetRecord[];");
  expect(layer).toContain(".filter((w) => !w.hidden)");

  // Size scales the whole frame/content; the drag handle stays fixed.
  expect(layer).toContain("const scale = widgetScale(widget.size);");
  expect(layer).toContain("data-widget-scale={scale}");
  expect(layer).toContain("width: `calc(${WIDGET_BASE_WIDTH_CSS} * ${scale})`");
  expect(layer).toContain("zoom: scale");
  expect(layer).toContain("width: WIDGET_BASE_WIDTH_CSS");
  expect(layer).toContain("width: WIDGET_HANDLE_SIZE");
  expect(layer).toContain("height: WIDGET_HANDLE_SIZE");
  expect(layer).not.toContain("minHeight: handleSize");
  // Authored root fills the frame; general widgets may carry a null capability.
  expect(layer).toContain('className="relative w-full"');
  expect(layer).toContain("widget.capabilityId ?? undefined");

  // Clamping: measure frame box, rescue offscreen render without touching the
  // row, clamp drags, expose the clamped flag.
  expect(layer).toContain("clampWidgetPosition(");
  expect(layer).toContain("new ResizeObserver(report)");
  expect(layer).toContain("onMeasure(widget.id, { width, height })");
  expect(layer).toContain("data-widget-position-clamped={clamped ? \"true\" : \"false\"}");
  expect(app).toContain("refetchInterval: 15_000");
  expect(app).toContain("const applyOverlayWidgetResult = useCallback(");
  expect(app).toContain('queryClient.invalidateQueries({ queryKey: ["overlayWidgets"] })');
  const usePasses = await readFile(
    join(repoRoot, "client/src/use-passes.ts"),
    "utf8",
  );
  expect(usePasses).toContain("applyOverlayWidgetResult(data);");
  expect(usePasses.match(/applyOverlayWidgetResult\(data\);/g)?.length).toBe(2);

  // Drag: pointer capture, threshold, persistent save on pointerup.
  expect(layer).toContain("setPointerCapture(e.pointerId)");
  expect(layer).toContain("releasePointerCapture(e.pointerId)");
  expect(layer).toContain("WIDGET_DRAG_THRESHOLD_PX");
  expect(layer).toContain(".saveOverlayWidget(");

  // App mounts the layer at root, after captures/history overlays, with the
  // canvas-authored click handler (caller "canvas").
  expect(app).toContain(
    'import { OverlayWidgetLayer } from "./overlay-widget-layer";',
  );
  const mount = app.indexOf("<OverlayWidgetLayer");
  expect(mount).toBeGreaterThan(-1);
  expect(app).toContain("onSayClick={onOvSayClick}");
  const historyOverlay = app.indexOf('aria-label="Close history"');
  const capturesOverlay = app.indexOf('aria-label="Close saved captures"');
  expect(historyOverlay).toBeGreaterThan(-1);
  expect(capturesOverlay).toBeGreaterThan(historyOverlay);
  expect(mount).toBeGreaterThan(capturesOverlay);

  // Shared runner keeps authored calls at caller "canvas" only.
  expect(runner).toContain(
    "invokeHostCapability(capabilityId, p, { caller: \"canvas\" })",
  );
  expect(runner).not.toContain('caller: "user"');
});
