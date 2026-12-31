// Formal host-primitive declaration for the terminal / chat / camera preview
// shell. A UI Manager declaration carries ONLY kind + surface stage + semantic
// accent/size/zone; the host resolves the label from the kind, reads the live
// open state, supplies the data dependency (terminal session / chat entries /
// camera feed), and keeps the existing persisted spot in chip_arrangement.
// No label, raw CSS/HTML, hex color, command id, or pixel position is stored.

import {
  HOST_SLOT_ACCENTS,
  HOST_SLOT_SIZES,
  type HostSlotAccent,
  type HostSlotSizeToken,
} from "./host-slot";
import {
  PREVIEW_CARD_FALLBACK_HEIGHT,
  previewCardWidthFor,
  previewSpotForLabel,
  type PreviewSpot,
} from "./preview-drag";

export const PREVIEW_PIECE_KINDS = ["terminal", "chat", "camera"] as const;
export type PreviewPieceKind = (typeof PREVIEW_PIECE_KINDS)[number];

/** Reuses the existing named-preview spot vocabulary (`preview.<kind>.move`)
 *  and the kind-specific stack default (`home`). */
export const PREVIEW_PIECE_ZONES = [
  "home",
  "top-left",
  "top-right",
  "bottom-left",
  "bottom-right",
  "center",
] as const;
export type PreviewPieceZone = (typeof PREVIEW_PIECE_ZONES)[number];

export const PREVIEW_SHELL_DECLARATION_KEYS = [
  "kind",
  "surface",
  "accent",
  "size",
  "zone",
] as const;

export interface PreviewShellDeclaration {
  kind: PreviewPieceKind;
  surface: "stage";
  accent: HostSlotAccent;
  size: HostSlotSizeToken;
  zone: PreviewPieceZone;
}

/** Host-resolved labels: never stored in the declaration. */
export const PREVIEW_SHELL_LABELS: Record<PreviewPieceKind, string> = {
  terminal: "Terminal",
  chat: "Chat",
  camera: "Camera",
};

export const PREVIEW_SHELL_DEFAULT_ACCENTS: Record<
  PreviewPieceKind,
  HostSlotAccent
> = {
  terminal: "accent",
  chat: "pin",
  camera: "danger",
};

export const DEFAULT_PREVIEW_SHELL_DECLARATIONS: readonly PreviewShellDeclaration[] =
  PREVIEW_PIECE_KINDS.map((kind) => ({
    kind,
    surface: "stage" as const,
    accent: PREVIEW_SHELL_DEFAULT_ACCENTS[kind],
    size: "md" as const,
    zone: "home" as const,
  }));

/** Semantic preview widths. `md` is the existing preview shell width; `lg`
 *  is one larger host token. Both stay inside the viewport. */
export const PREVIEW_CARD_SIZE_TOKENS: Record<
  HostSlotSizeToken,
  { maxWidth: number; widthFraction: number }
> = {
  md: { maxWidth: 320, widthFraction: 0.72 },
  lg: { maxWidth: 360, widthFraction: 0.88 },
};

export function previewCardWidthForSize(
  viewportW: number,
  size: HostSlotSizeToken = "md",
): number {
  const token = PREVIEW_CARD_SIZE_TOKENS[size] ?? PREVIEW_CARD_SIZE_TOKENS.md;
  if (size === "md") return previewCardWidthFor(viewportW);
  return Math.min(token.maxWidth, viewportW * token.widthFraction);
}

export function isPreviewPieceKind(value: unknown): value is PreviewPieceKind {
  return (
    typeof value === "string" &&
    (PREVIEW_PIECE_KINDS as readonly string[]).includes(value)
  );
}

export function isPreviewPieceZone(
  value: unknown,
): value is PreviewPieceZone {
  return (
    typeof value === "string" &&
    (PREVIEW_PIECE_ZONES as readonly string[]).includes(value)
  );
}

function normalizePreviewKind(raw: unknown): PreviewPieceKind | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim().toLowerCase();
  if ((PREVIEW_PIECE_KINDS as readonly string[]).includes(value)) {
    return value as PreviewPieceKind;
  }
  // Accept the dotted command prefix as an input alias; canonical output is
  // always the bare kind.
  if (value.startsWith("preview.")) {
    const bare = value.slice("preview.".length);
    if ((PREVIEW_PIECE_KINDS as readonly string[]).includes(bare)) {
      return bare as PreviewPieceKind;
    }
  }
  return null;
}

/** Strict declaration normalizer: exactly kind + surface stage + semantic
 *  accent/size/zone. Extra keys (label, html, css, style, color, command,
 *  x/y, …), raw hex/invalid tokens, and unknown kinds reject the entry. */
export function normalizePreviewShellDeclaration(
  raw: unknown,
): PreviewShellDeclaration | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (
      !(PREVIEW_SHELL_DECLARATION_KEYS as readonly string[]).includes(key)
    ) {
      return null;
    }
  }
  const kind = normalizePreviewKind(obj.kind);
  if (!kind) return null;

  if (
    obj.surface !== undefined &&
    obj.surface !== "stage" &&
    obj.surface !== "canvas"
  ) {
    return null;
  }

  let accent: HostSlotAccent;
  if (obj.accent === undefined) {
    accent = PREVIEW_SHELL_DEFAULT_ACCENTS[kind];
  } else if (
    typeof obj.accent === "string" &&
    (HOST_SLOT_ACCENTS as readonly string[]).includes(obj.accent)
  ) {
    accent = obj.accent as HostSlotAccent;
  } else {
    return null;
  }

  let size: HostSlotSizeToken;
  if (obj.size === undefined) size = "md";
  else if (
    typeof obj.size === "string" &&
    (HOST_SLOT_SIZES as readonly string[]).includes(obj.size)
  ) {
    size = obj.size as HostSlotSizeToken;
  } else if (obj.size === 44) size = "md";
  else if (obj.size === 56) size = "lg";
  else return null;

  let zone: PreviewPieceZone;
  if (obj.zone === undefined) zone = "home";
  else if (isPreviewPieceZone(obj.zone)) zone = obj.zone;
  else return null;

  return { kind, surface: "stage", accent, size, zone };
}

export function previewShellDeclarationFor(
  declarations: readonly PreviewShellDeclaration[] | null | undefined,
  kind: PreviewPieceKind,
): PreviewShellDeclaration | null {
  return declarations?.find((decl) => decl.kind === kind) ?? null;
}

/** Fallback screen spot from a declaration's zone: `home` keeps the
 *  existing kind-specific default stack; the other zones mirror the existing
 *  named preview move anchors. A persisted chip_arrangement spot always wins
 *  at the call site. */
export function previewSpotForDeclaration(
  declaration: PreviewShellDeclaration | null | undefined,
  viewportW: number,
  viewportH: number,
): PreviewSpot | null {
  if (!declaration || declaration.zone === "home") return null;
  return (
    previewSpotForLabel(
      declaration.zone,
      viewportW,
      viewportH,
      previewCardWidthForSize(viewportW, declaration.size),
      PREVIEW_CARD_FALLBACK_HEIGHT,
    ) ?? null
  );
}

/** Camera viewpoint invariant: the host camera preview is actually mounted
 *  only when it is open, declared, past the intro, and not hidden by an
 *  avatar takeover. */
export function cameraPreviewOwnsViewpoint(opts: {
  cameraPreviewOpen: boolean;
  declared: boolean;
  introDone: boolean;
  avatarTakeover: boolean;
}): boolean {
  return (
    opts.cameraPreviewOpen &&
    opts.declared &&
    opts.introDone &&
    !opts.avatarTakeover
  );
}

/** Camera viewpoint invariant: while the host camera preview is visible and a
 *  stage picture would otherwise be shown, suppress the stage feed (one camera
 *  picture at a time). Blank/hidden previews need no suppression. */
export function stageFeedSuppressedForCameraPreview(opts: {
  cameraPreviewVisible: boolean;
  source: "camera" | "photo" | "video" | "none";
  feedHidden: boolean;
}): boolean {
  return (
    opts.cameraPreviewVisible &&
    opts.source !== "none" &&
    !opts.feedHidden
  );
}
