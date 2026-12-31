// Host-owned trusted slots for user-only capabilities.
//
// User-only descriptors (permission.avatarSubset === false) may only be
// invoked by the user tapping a host-rendered control in the stage-attached
// host layer. The Robot may choose among a small set of semantic style
// tokens and reserved-safe bounds, never raw CSS, arbitrary hex colors, or
// arbitrary pixel positions/sizes. This module is plain data/functions,
// importable from server code and tests too.

import { isUserOnlyCapabilityId } from "./capability-catalog";
import type {
  CapabilityPlacement,
  CapabilityPlacementOp,
} from "./capability-bridge";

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

/** Semantic host size tokens (never arbitrary px). */
export const HOST_SLOT_SIZES = ["md", "lg"] as const;
export type HostSlotSizeToken = (typeof HOST_SLOT_SIZES)[number];
export const HOST_SLOT_SIZE_PX: Record<HostSlotSizeToken, number> = {
  md: 44,
  lg: 56,
};

export const HOST_SLOT_ZONES = [
  "top-left",
  "top-center",
  "top-right",
  "middle-left",
  "center",
  "middle-right",
  "bottom-left",
  "bottom-center",
  "bottom-right",
] as const;
export type HostSlotZone = (typeof HOST_SLOT_ZONES)[number];

/** Percentage anchors for the reserved zone grid. The renderer still runs
 *  the declaration through clampHostSlotPosition, so a zone can never push a
 *  control outside the reserved viewport rectangle. */
export const HOST_SLOT_ZONE_ANCHORS: Record<
  HostSlotZone,
  { x: number; y: number }
> = {
  "top-left": { x: 8, y: 8 },
  "top-center": { x: 50, y: 8 },
  "top-right": { x: 92, y: 8 },
  "middle-left": { x: 8, y: 45 },
  center: { x: 50, y: 45 },
  "middle-right": { x: 92, y: 45 },
  "bottom-left": { x: 8, y: 88 },
  "bottom-center": { x: 50, y: 88 },
  "bottom-right": { x: 92, y: 88 },
};

/** The only declaration shape a UI Manager may write for a host-slot
 *  piece. There is deliberately no label/color/HTML/CSS/JS/x/y: the host
 *  resolves the label from the descriptor, reads live state from
 *  descriptor.current(), and persists state in the descriptor's existing
 *  ledger (placements + avatar.muted for the avatar mute pair). */
export interface HostSlotDeclaration {
  capabilityId: string;
  surface: "stage";
  accent: HostSlotAccent;
  size: HostSlotSizeToken;
  zone: HostSlotZone;
}

export const HOST_SLOT_DECLARATION_KEYS = [
  "capabilityId",
  "surface",
  "accent",
  "size",
  "zone",
] as const;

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

export function isHostSlotSizeToken(
  value: unknown,
): value is HostSlotSizeToken {
  return (
    typeof value === "string" &&
    (HOST_SLOT_SIZES as readonly string[]).includes(value)
  );
}

export function isHostSlotZone(value: unknown): value is HostSlotZone {
  return (
    typeof value === "string" &&
    (HOST_SLOT_ZONES as readonly string[]).includes(value)
  );
}

/** Snap an arbitrary legacy pixel size to a semantic host size token. */
export function hostSlotSizeTokenFromPx(
  raw: number | undefined,
): HostSlotSizeToken {
  return hostSlotSize(raw) === HOST_SLOT_MAX_SIZE ? "lg" : "md";
}

/** Resolve a stored size token (or legacy numeric px) to host pixels. */
export function hostSlotPx(raw: unknown): number {
  if (isHostSlotSizeToken(raw)) return HOST_SLOT_SIZE_PX[raw];
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return hostSlotSize(raw);
  }
  return HOST_SLOT_MIN_TOUCH;
}

/** Map a legacy percentage position to the nearest reserved host zone. */
export function hostSlotZoneFromPosition(
  xPercent?: number,
  yPercent?: number,
): HostSlotZone {
  const x =
    typeof xPercent === "number" && Number.isFinite(xPercent)
      ? clampPercent(xPercent)
      : 20;
  const y =
    typeof yPercent === "number" && Number.isFinite(yPercent)
      ? clampPercent(yPercent)
      : 40;
  const col = x < 34 ? "left" : x < 67 ? "center" : "right";
  const row = y < 34 ? "top" : y < 67 ? "middle" : "bottom";
  if (row === "middle" && col === "center") return "center";
  return `${row}-${col}` as HostSlotZone;
}

/** Strict declaration normalizer: exactly capabilityId + surface stage +
 *  semantic accent/size/zone. Any extra key (html/css/style/color/label/x/y),
 *  arbitrary hex/string values, or unknown/non-user-only ids reject the whole
 *  declaration (null). */
export function normalizeHostSlotDeclaration(
  raw: unknown,
): HostSlotDeclaration | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (
      !(HOST_SLOT_DECLARATION_KEYS as readonly string[]).includes(key)
    ) {
      return null;
    }
  }
  if (typeof obj.capabilityId !== "string") return null;
  const capabilityId = obj.capabilityId.trim();
  if (!isUserOnlyCapabilityId(capabilityId)) return null;

  // surface is canonically stage; older canvas declarations repair to stage.
  if (
    obj.surface !== undefined &&
    obj.surface !== "stage" &&
    obj.surface !== "canvas"
  ) {
    return null;
  }

  let accent: HostSlotAccent;
  if (obj.accent === undefined) {
    accent = hostSlotAccentFor(capabilityId);
  } else if (isHostSlotAccent(obj.accent)) {
    accent = obj.accent;
  } else {
    return null;
  }

  let size: HostSlotSizeToken;
  if (obj.size === undefined) size = "md";
  else if (isHostSlotSizeToken(obj.size)) size = obj.size;
  else if (obj.size === HOST_SLOT_SIZE_PX.md) size = "md";
  else if (obj.size === HOST_SLOT_SIZE_PX.lg) size = "lg";
  else return null;

  let zone: HostSlotZone;
  if (obj.zone === undefined) zone = "top-left";
  else if (isHostSlotZone(obj.zone)) zone = obj.zone;
  else return null;

  return { capabilityId, surface: "stage", accent, size, zone };
}

export function isHostSlotDeclaration(
  value: unknown,
): value is HostSlotDeclaration {
  return normalizeHostSlotDeclaration(value) !== null;
}

/** Apply Robot placement-order ops for user-only descriptors to the
 *  declaration array. `place`/`update` build the canonical five-field
 *  declaration (deriving zone from legacy x/y and tokens from legacy
 *  size/color); `label` is ignored because the host resolves the label.
 *  Non-user-only entries and other host entries are preserved. */
export function applyHostSlotPlacementOrder(
  current: readonly CapabilityPlacement[],
  ops: readonly CapabilityPlacementOp[],
): CapabilityPlacement[] {
  let next = [...current];
  for (const op of ops) {
    if (!isUserOnlyCapabilityId(op.capabilityId)) continue;
    const capabilityId = op.capabilityId.trim();
    if (op.op === "remove") {
      next = next.filter((p) => p.capabilityId !== capabilityId);
      continue;
    }
    const index = next.findIndex((p) => p.capabilityId === capabilityId);
    const existing =
      index >= 0 ? normalizeHostSlotDeclaration(next[index]) : null;
    if (op.op === "update" && !existing) continue;
    const accent =
      typeof op.color === "string"
        ? hostSlotAccentFor(capabilityId, op.color)
        : (existing?.accent ?? hostSlotAccentFor(capabilityId));
    const opSize = (op as { size?: unknown }).size;
    const size =
      opSize !== undefined
        ? typeof opSize === "number" && Number.isFinite(opSize)
          ? hostSlotSizeTokenFromPx(opSize)
          : opSize === "lg"
            ? "lg"
            : "md"
        : (existing?.size ?? "md");
    const zone =
      op.x !== undefined || op.y !== undefined
        ? hostSlotZoneFromPosition(op.x ?? 20, op.y ?? 40)
        : (existing?.zone ?? "top-left");
    const declaration: HostSlotDeclaration = {
      capabilityId,
      surface: "stage",
      accent,
      size,
      zone,
    };
    if (index >= 0) next[index] = declaration;
    else next.push(declaration);
  }
  return next.slice(0, 30);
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
