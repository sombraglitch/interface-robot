// Pure helpers for the App-root overlay-widget layer (no React, no
// browser APIs) so tests can pin them without a DOM.

export interface OverlayWidgetRecord {
  id: number;
  name: string;
  /** null = general-purpose widget (game/timer/notes…) with no capability. */
  capabilityId: string | null;
  slotsJson: string;
  x: number;
  y: number;
  /** Scale input: 44 = 1×, clamped 24–80 (≈0.55×–1.82×). */
  size: number;
  color: string;
  label: string;
  hidden: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Widget layer stacking: above captures/history/menu (z-[60]), below the
 *  orb/avatar surface (z-[70]). */
export const OVERLAY_WIDGET_LAYER_Z = 65;
export const WIDGET_DRAG_THRESHOLD_PX = 6;

/** The ledger's neutral scale (size 44 = 1×). */
export const WIDGET_BASE_SIZE = 44;
export const WIDGET_SIZE_MIN = 24;
export const WIDGET_SIZE_MAX = 80;
/** The drag handle stays a fixed touch-sized control regardless of scale. */
export const WIDGET_HANDLE_SIZE = 44;
/** Logical authored-content width; the whole content is scaled from this,
 *  and the scaled frame is width = WIDGET_BASE_WIDTH_CSS * scale. */
export const WIDGET_BASE_WIDTH_CSS = "min(50vw, 220px)";

/** Whole-widget scale from the ledger's size: 44 → 1, 24 → 0.55,
 *  72 → 1.64, 80 → 1.82 (clamped, rounded to 2 decimals). Drives the
 *  authored frame/content only; the drag handle stays fixed. */
export function widgetScale(size: number | null | undefined): number {
  const raw =
    typeof size === "number" && Number.isFinite(size) ? size : WIDGET_BASE_SIZE;
  const clamped = Math.min(WIDGET_SIZE_MAX, Math.max(WIDGET_SIZE_MIN, raw));
  return Math.round((clamped / WIDGET_BASE_SIZE) * 100) / 100;
}

export function parseWidgetSlots(slotsJson: string): {
  html: string;
  css: string;
  js: string;
} {
  try {
    const parsed = JSON.parse(slotsJson) as {
      html?: unknown;
      css?: unknown;
      js?: unknown;
    } | null;
    if (parsed && typeof parsed === "object") {
      return {
        html: typeof parsed.html === "string" ? parsed.html : "",
        css: typeof parsed.css === "string" ? parsed.css : "",
        js: typeof parsed.js === "string" ? parsed.js : "",
      };
    }
  } catch {
    // malformed slots render empty, never throw the layer down
  }
  return { html: "", css: "", js: "" };
}

/** Drag math: pixels → viewport percents, clamped 0–100 and rounded to
 *  0.1 (the ledger's precision). Pure so tests can pin it. */
export function dragWidgetPosition(
  origin: { x: number; y: number },
  dx: number,
  dy: number,
  viewport: { width: number; height: number },
): { x: number; y: number } {
  const w = viewport.width > 0 ? viewport.width : 1;
  const h = viewport.height > 0 ? viewport.height : 1;
  const round = (n: number) =>
    Math.round(Math.min(100, Math.max(0, n)) * 10) / 10;
  return {
    x: round(origin.x + (dx / w) * 100),
    y: round(origin.y + (dy / h) * 100),
  };
}

/** Clamp a widget's top-left percent position so the WHOLE widget box
 *  (frame + handle at the current scale) stays inside the viewport.
 *  The box is measured in viewport px; the returned percents always put
 *  the box's right/bottom edges at or before the viewport edges (floored
 *  to the ledger's 0.1 precision so rounding never pushes it back out).
 *  A box larger than the viewport clamps to the top-left corner (0,0).
 *  Pure: render-rescue and drag both use this; the stored row is never
 *  changed by clamping. */
export function clampWidgetPosition(
  pos: { x: number; y: number },
  box: { width: number; height: number },
  viewport: { width: number; height: number },
): { x: number; y: number } {
  const vw = viewport.width > 0 ? viewport.width : 1;
  const vh = viewport.height > 0 ? viewport.height : 1;
  const boxW = Math.min(Math.max(0, box.width), vw);
  const boxH = Math.min(Math.max(0, box.height), vh);
  const maxLeft = Math.max(0, vw - boxW);
  const maxTop = Math.max(0, vh - boxH);
  const left = Math.min(maxLeft, Math.max(0, (pos.x / 100) * vw));
  const top = Math.min(maxTop, Math.max(0, (pos.y / 100) * vh));
  const floorPct = (px: number, total: number) =>
    Math.min(100, Math.max(0, Math.floor((px / total) * 1000) / 10));
  return {
    x: floorPct(left, vw),
    y: floorPct(top, vh),
  };
}
