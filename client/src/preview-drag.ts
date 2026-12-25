// Preview-card drag math: pure position helpers for the corner grab
// handle. Live positions are viewport pixels (left/top of the card),
// clamped fully on screen against the card's measured size. The
// PERSISTED form is percent-of-viewport (chip-arrangement style, so
// it survives viewport changes): conversions below round-trip through
// clampPreviewPosition at both ends.

export interface PreviewPosition {
  left: number;
  top: number;
}

/** Clamp a candidate card position so the whole card stays inside the
 *  viewport with `margin` to spare (a card larger than the viewport
 *  pins to the margin). */
export function clampPreviewPosition(
  pos: PreviewPosition,
  viewportW: number,
  viewportH: number,
  cardW: number,
  cardH: number,
  margin = 8,
): PreviewPosition {
  const maxLeft = Math.max(margin, viewportW - cardW - margin);
  const maxTop = Math.max(margin, viewportH - cardH - margin);
  return {
    left: Math.min(Math.max(pos.left, margin), maxLeft),
    top: Math.min(Math.max(pos.top, margin), maxTop),
  };
}

/** The position after dragging `start` by (dx, dy), clamped on screen. */
export function dragPreviewPosition(
  start: PreviewPosition,
  dx: number,
  dy: number,
  viewportW: number,
  viewportH: number,
  cardW: number,
  cardH: number,
  margin = 8,
): PreviewPosition {
  return clampPreviewPosition(
    { left: start.left + dx, top: start.top + dy },
    viewportW,
    viewportH,
    cardW,
    cardH,
    margin,
  );
}

/** The persisted spot form: left/top as percents of the viewport. */
export interface PreviewSpot {
  x: number;
  y: number;
}

function toPercent(value: number, total: number): number {
  if (!(total > 0)) return 0;
  const pct = (value / total) * 100;
  return Math.min(100, Math.max(0, Math.round(pct * 10) / 10));
}

/** Pixels → persisted percents (1 decimal, clamped 0–100). */
export function previewSpotFromPosition(
  pos: PreviewPosition,
  viewportW: number,
  viewportH: number,
): PreviewSpot {
  return {
    x: toPercent(pos.left, viewportW),
    y: toPercent(pos.top, viewportH),
  };
}

/** Persisted percents → clamped pixels for this viewport/card size. */
export function previewPositionFromSpot(
  spot: PreviewSpot,
  viewportW: number,
  viewportH: number,
  cardW: number,
  cardH: number,
): PreviewPosition {
  return clampPreviewPosition(
    { left: (spot.x / 100) * viewportW, top: (spot.y / 100) * viewportH },
    viewportW,
    viewportH,
    cardW,
    cardH,
  );
}

/** The center spot (percents) of a measured rect — the input bar's
 *  persisted form (chip spots are also center percents). */
export function centerSpotFromRect(
  rect: { left: number; top: number; width: number; height: number },
  viewportW: number,
  viewportH: number,
): PreviewSpot {
  return {
    x: toPercent(rect.left + rect.width / 2, viewportW),
    y: toPercent(rect.top + rect.height / 2, viewportH),
  };
}


export type CameraPreviewSource = "camera" | "video" | "photo" | "none";

/** What the camera preview shows, derived from the stage's own state:
 *  blank whenever the stage itself shows no feed picture. */
export function cameraPreviewStatus(
  source: CameraPreviewSource,
  feedHidden: boolean,
): "blank" | "camera" | "video" | "photo" {
  if (feedHidden || source === "none") return "blank";
  return source;
}
