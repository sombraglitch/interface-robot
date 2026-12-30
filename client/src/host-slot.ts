// Host-owned trusted slots for user-only capabilities.
//
// User-only descriptors (permission.avatarSubset === false) may only be
// invoked by the user tapping a host-rendered control in the stage-attached
// host layer. The Robot may choose among a small set of semantic style
// tokens and reserved-safe bounds, never raw CSS, arbitrary hex colors, or
// arbitrary pixel positions/sizes. This module is plain data/functions,
// importable from server code and tests too.

export const HOST_SLOT_LAYER_Z = 75;
export const HOST_SLOT_MIN_TOUCH = 44;
export const HOST_SLOT_MAX_SIZE = 56;
export const HOST_SLOT_EDGE_MARGIN = 8;
/** Bottom strip reserved for the input bar / tab strip so a host slot never
 *  parks on top of the ask bar. */
export const HOST_SLOT_BOTTOM_RESERVE = 96;

export const HOST_SLOT_ACCENTS = [
  "accent",
  "pin",
  "danger",
  "neutral",
] as const;
export type HostSlotAccent = (typeof HOST_SLOT_ACCENTS)[number];

/** Host-owned palette (theme.css variables) and their concrete hex values.
 *  User-only placements are normalized to these tokens server-side and
 *  rendered from the CSS variables client-side — never the raw model color. */
export const HOST_SLOT_CSS_VARS: Record<HostSlotAccent, string> = {
  accent: "var(--accent)",
  pin: "var(--pin)",
  danger: "var(--danger)",
  neutral: "var(--text)",
};

export const HOST_SLOT_COLOR_HEX: Record<HostSlotAccent, string> = {
  accent: "#3dff73",
  pin: "#ffb02e",
  danger: "#ff6b5e",
  neutral: "#e8f5e9",
};

/** Size is a host token, not arbitrary pixels: 44px minimum touch target,
 *  with one larger 56px token. Values in between snap to the nearest step
 *  (lower on ties so legacy 44 stays 44). */
export function hostSlotSize(raw: number | undefined): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return HOST_SLOT_MIN_TOUCH;
  }
  return raw >= (HOST_SLOT_MIN_TOUCH + HOST_SLOT_MAX_SIZE) / 2
    ? HOST_SLOT_MAX_SIZE
    : HOST_SLOT_MIN_TOUCH;
}

/** Map an existing placement color to a host semantic token. Known palette
 *  hexes keep their meaning; anything else is constrained by descriptor
 *  semantics (`avatar.muteOff` gets the secondary pin accent, the rest
 *  accent). */
export function hostSlotAccentFor(
  capabilityId: string,
  rawColor?: string,
): HostSlotAccent {
  const normalized = (rawColor ?? "").trim().toLowerCase();
  for (const token of HOST_SLOT_ACCENTS) {
    if (normalized === HOST_SLOT_COLOR_HEX[token]) return token;
  }
  if (capabilityId === "avatar.muteOff") return "pin";
  return "accent";
}

export function isHostSlotAccent(value: unknown): value is HostSlotAccent {
  return (
    typeof value === "string" &&
    (HOST_SLOT_ACCENTS as readonly string[]).includes(value)
  );
}

export interface HostSlotViewport {
  width: number;
  height: number;
}

export interface HostSlotControlBox {
  width: number;
  height: number;
}

export interface HostSlotPosition {
  left: number;
  top: number;
  clamped: boolean;
  maxLeft: number;
  maxTop: number;
}

const clampPercent = (value: number): number =>
  Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;

/** Clamp a placement's percentage anchor into the reserved safe rectangle of
 *  the viewport: the whole control (at least the 44px touch height) stays
 *  inside `margin` from every edge, so no part is clipped and no control is
 *  parked off-screen. Returns integer CSS pixels. */
export function clampHostSlotPosition(
  xPercent: number,
  yPercent: number,
  viewport: HostSlotViewport,
  control: HostSlotControlBox,
  margin: number = HOST_SLOT_EDGE_MARGIN,
  bottomReserve: number = HOST_SLOT_BOTTOM_RESERVE,
): HostSlotPosition {
  const vw = Math.max(0, Math.round(viewport.width));
  const vh = Math.max(0, Math.round(viewport.height));
  const edge = Math.max(0, Math.round(margin));
  const bottom = Math.max(edge, Math.round(bottomReserve));
  const usableH = Math.max(HOST_SLOT_MIN_TOUCH, vh - bottom);
  const controlW = Math.max(
    HOST_SLOT_MIN_TOUCH,
    Math.min(
      Math.round(control.width) || HOST_SLOT_MIN_TOUCH,
      Math.max(HOST_SLOT_MIN_TOUCH, vw - edge * 2),
    ),
  );
  const controlH = Math.max(
    HOST_SLOT_MIN_TOUCH,
    Math.min(
      Math.round(control.height) || HOST_SLOT_MIN_TOUCH,
      Math.max(HOST_SLOT_MIN_TOUCH, usableH - edge),
    ),
  );
  const maxLeft = Math.max(edge, vw - controlW - edge);
  const maxTop = Math.max(edge, vh - bottom - controlH);
  const rawLeft = Math.round((clampPercent(xPercent) / 100) * vw);
  const rawTop = Math.round((clampPercent(yPercent) / 100) * vh);
  const left = Math.min(maxLeft, Math.max(edge, rawLeft));
  const top = Math.min(maxTop, Math.max(edge, rawTop));
  return {
    left,
    top,
    clamped: left !== rawLeft || top !== rawTop,
    maxLeft,
    maxTop,
  };
}
