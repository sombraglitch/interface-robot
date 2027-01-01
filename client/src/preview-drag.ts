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

export type PreviewKind = "terminal" | "chat" | "camera";
export const PREVIEW_KINDS: readonly PreviewKind[] = [
  "terminal",
  "chat",
  "camera",
];
export const PREVIEW_CARD_MAX_WIDTH = 320;
export const PREVIEW_CARD_WIDTH_FRACTION = 0.72;
export const PREVIEW_CARD_FALLBACK_HEIGHT = 191;
export const PREVIEW_DEFAULT_LEFT = 120;
export const PREVIEW_DEFAULT_BOTTOM = 56;
export const PREVIEW_DEFAULT_GAP = 8;

/** The preview card's CSS width for a viewport: `min(320px, 72vw)`. */
export function previewCardWidthFor(viewportW: number): number {
  return Math.min(
    PREVIEW_CARD_MAX_WIDTH,
    viewportW * PREVIEW_CARD_WIDTH_FRACTION,
  );
}

/** The persisted left/top-percent spot for a named preview move label:
 *  home -> null (default anchor), corners -> their edge anchors (clamped on
 *  render to the 8px margin), center -> the spot that puts the card's CENTRE
 *  at the viewport's centre. Unknown labels -> undefined. */
export function previewSpotForLabel(
  label: string,
  viewportW: number,
  viewportH: number,
  cardW = previewCardWidthFor(viewportW),
  cardH = PREVIEW_CARD_FALLBACK_HEIGHT,
): PreviewSpot | null | undefined {
  if (label === "home") return null;
  if (label === "top-left") return { x: 0, y: 0 };
  if (label === "top-right") return { x: 100, y: 0 };
  if (label === "bottom-left") return { x: 0, y: 100 };
  if (label === "bottom-right") return { x: 100, y: 100 };
  if (label === "center") {
    return {
      x: toPercent((viewportW - cardW) / 2, viewportW),
      y: toPercent((viewportH - cardH) / 2, viewportH),
    };
  }
  return undefined;
}

/** Default anchor for a preview card when it has no saved spot: the
 *  terminal keeps the original bottom-left spot beside the perch orb,
 *  and chat/camera stack upward from it in the fixed PREVIEW_KINDS order
 *  so several open previews do not land on top of one another. The stack
 *  compresses when the viewport is too short, and the position always
 *  clamps fully on screen (so the old 120px anchor never overflows a
 *  narrow viewport). */
export function previewDefaultPosition(
  kind: PreviewKind,
  viewportW: number,
  viewportH: number,
  cardW: number,
  cardH: number,
  margin = 8,
): PreviewPosition {
  const index = Math.max(0, PREVIEW_KINDS.indexOf(kind));
  const maxStep = Math.max(
    0,
    viewportH - PREVIEW_DEFAULT_BOTTOM - margin - cardH,
  );
  const desiredStep = cardH + PREVIEW_DEFAULT_GAP;
  const step =
    PREVIEW_KINDS.length > 1 &&
    maxStep < desiredStep * (PREVIEW_KINDS.length - 1)
      ? maxStep / (PREVIEW_KINDS.length - 1)
      : desiredStep;
  const top = viewportH - PREVIEW_DEFAULT_BOTTOM - cardH - index * step;
  return clampPreviewPosition(
    { left: PREVIEW_DEFAULT_LEFT, top },
    viewportW,
    viewportH,
    cardW,
    cardH,
    margin,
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

/** The shell pieces that carry a user-movable spot or tint. */
export interface ShellPositionState {
  spots: Record<string, PreviewSpot | null>;
  basket: readonly string[];
  preview: {
    terminal: PreviewSpot | null;
    chat: PreviewSpot | null;
    camera: PreviewSpot | null;
  };
  inputBar: { spot: PreviewSpot | null; color: string | null };
  trayHidden?: boolean;
  basketTray?: PreviewSpot | null;
  basketTrayColor?: string | null;
}

/** True when any chip, saved basket entry, preview card, input bar, or the
 *  basket tray has moved/been tinted away from its default (or the tray is
 *  hidden). */
export function hasShellPositionsToReset(input: ShellPositionState): boolean {
  return (
    Object.values(input.spots).some((spot) => spot != null) ||
    input.basket.length > 0 ||
    input.preview.terminal != null ||
    input.preview.chat != null ||
    input.preview.camera != null ||
    input.inputBar.spot != null ||
    input.inputBar.color != null ||
    input.trayHidden === true ||
    input.basketTray != null ||
    input.basketTrayColor != null
  );
}

export const INPUT_BAR_MAX_WIDTH = 560;
export const INPUT_BAR_WIDTH_FRACTION = 0.92;
export const INPUT_BAR_FALLBACK_HEIGHT = 58;

/** Semantic input-bar width tokens: md preserves the original
 *  `min(560px, 92vw)`; lg is the wider host step `min(680px, 96vw)`. */
export const INPUT_BAR_WIDTH_TOKENS = {
  md: { maxWidth: INPUT_BAR_MAX_WIDTH, widthFraction: INPUT_BAR_WIDTH_FRACTION },
  lg: { maxWidth: 680, widthFraction: 0.96 },
} as const;
export type InputBarSizeToken = keyof typeof INPUT_BAR_WIDTH_TOKENS;

/** The input bar's fixed width for a viewport:
 *  `md` = `min(560px, 92vw)`, `lg` = `min(680px, 96vw)`. */
export function inputBarWidthFor(
  viewportW: number,
  size: InputBarSizeToken = "md",
): number {
  const token = INPUT_BAR_WIDTH_TOKENS[size] ?? INPUT_BAR_WIDTH_TOKENS.md;
  return Math.min(token.maxWidth, viewportW * token.widthFraction);
}

/** CSS custom-property map for the input bar's recolor: tints the bar's
 *  accent-driven children (menu icon/border, focus border, send button)
 *  without painting a background on the bar itself. */
export function inputBarAccentStyle(
  colorHex: string | null,
): { "--accent": string } | null {
  return colorHex ? { "--accent": colorHex } : null;
}

/** Clamp a centre-percent spot so the whole piece stays on screen with
 *  `margin` to spare. Shared by the input bar and the basket tray/restore
 *  pill; the returned value is the clamped top-left pixel position. */
export function centerPositionFromSpot(
  spot: PreviewSpot,
  viewportW: number,
  viewportH: number,
  width: number,
  height: number,
  margin = 8,
): PreviewPosition {
  return clampPreviewPosition(
    {
      left: (spot.x / 100) * viewportW - width / 2,
      top: (spot.y / 100) * viewportH - height / 2,
    },
    viewportW,
    viewportH,
    width,
    height,
    margin,
  );
}

/** Clamp an input-bar center spot so the whole bar stays on screen with
 *  `margin` to spare. The spot is center percents (presets included), the
 *  returned value is the clamped top-left pixel position. */
export function inputBarPositionFromSpot(
  spot: PreviewSpot,
  viewportW: number,
  viewportH: number,
  barW: number,
  barH: number,
  margin = 8,
): PreviewPosition {
  return centerPositionFromSpot(
    spot,
    viewportW,
    viewportH,
    barW,
    barH,
    margin,
  );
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
