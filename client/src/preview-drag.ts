// Preview-card drag math: pure position helpers for the corner grab
// handle. Positions are viewport pixels (left/top of the card); the
// card stays fully on screen by clamping against the viewport minus
// the card's measured size. Session-only by design — no persistence
// in this slice (chip spots persist via chip_arrangement; preview
// placement persistence is a later decision, not assumed here).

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
