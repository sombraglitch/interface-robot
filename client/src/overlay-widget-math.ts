// Pure helpers for the App-root overlay-widget layer (no React, no
// browser APIs) so tests can pin them without a DOM.

export interface OverlayWidgetRecord {
  id: number;
  name: string;
  capabilityId: string;
  slotsJson: string;
  x: number;
  y: number;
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
