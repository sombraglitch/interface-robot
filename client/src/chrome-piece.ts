// Formal UI Manager declarations for host-rendered shell chrome.
//
// Slice 1 covers the canvas transcript only. Future chrome (the input bar)
// extends the same closed five-field contract without accepting arbitrary
// labels, text, HTML, CSS, or hex colors.
export const CHROME_PIECE_KINDS = ["transcript"] as const;
export type ChromePieceKind = (typeof CHROME_PIECE_KINDS)[number];

export const CHROME_PIECE_SURFACES = ["shell"] as const;
export type ChromePieceSurface = (typeof CHROME_PIECE_SURFACES)[number];

export const CHROME_PIECE_SIZES = ["md", "lg"] as const;
export type ChromePieceSize = (typeof CHROME_PIECE_SIZES)[number];

export const CHROME_PIECE_ZONES = ["home"] as const;
export type ChromePieceZone = (typeof CHROME_PIECE_ZONES)[number];

export const CHROME_PIECE_ACCENTS = [
  "accent",
  "pin",
  "danger",
  "neutral",
] as const;
export type ChromePieceAccent = (typeof CHROME_PIECE_ACCENTS)[number];

export const CHROME_PIECE_DECLARATION_KEYS = [
  "kind",
  "surface",
  "accent",
  "size",
  "zone",
] as const;

export interface ChromePieceDeclaration {
  kind: ChromePieceKind;
  surface: ChromePieceSurface;
  accent: ChromePieceAccent;
  size: ChromePieceSize;
  zone: ChromePieceZone;
}

export const DEFAULT_TRANSCRIPT_DECLARATION: ChromePieceDeclaration = {
  kind: "transcript",
  surface: "shell",
  accent: "accent",
  size: "md",
  zone: "home",
};

/** Missing legacy documents normalize to this single declaration. */
export const DEFAULT_CHROME_PIECE_DECLARATIONS: readonly ChromePieceDeclaration[] =
  [DEFAULT_TRANSCRIPT_DECLARATION];

/** Host size tokens: md is the existing max-h-44 (11rem), lg is max-h-64
 *  (16rem). Never arbitrary pixels. */
export const CHROME_PIECE_MAX_HEIGHT: Record<ChromePieceSize, string> = {
  md: "11rem",
  lg: "16rem",
};

export function isChromePieceKind(value: unknown): value is ChromePieceKind {
  return (
    typeof value === "string" &&
    (CHROME_PIECE_KINDS as readonly string[]).includes(value)
  );
}

export function isChromePieceSize(value: unknown): value is ChromePieceSize {
  return (
    typeof value === "string" &&
    (CHROME_PIECE_SIZES as readonly string[]).includes(value)
  );
}

export function isChromePieceAccent(
  value: unknown,
): value is ChromePieceAccent {
  return (
    typeof value === "string" &&
    (CHROME_PIECE_ACCENTS as readonly string[]).includes(value)
  );
}

/** Strict declaration normalizer: exactly kind + surface shell + semantic
 *  accent/size/zone. Missing fields get the legacy transcript defaults;
 *  extra keys (label/html/css/style/color/x/y/...), unknown kind/tokens,
 *  raw hex, and non-transcript kinds are rejected (null). */
export function normalizeChromePieceDeclaration(
  raw: unknown,
): ChromePieceDeclaration | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (
      !(CHROME_PIECE_DECLARATION_KEYS as readonly string[]).includes(key)
    ) {
      return null;
    }
  }
  const kind = obj.kind ?? "transcript";
  if (!isChromePieceKind(kind)) return null;

  const surface = obj.surface ?? "shell";
  if (surface !== "shell") return null;

  const accent = obj.accent ?? "accent";
  if (!isChromePieceAccent(accent)) return null;

  const size = obj.size ?? "md";
  if (!isChromePieceSize(size)) return null;

  const zone = obj.zone ?? "home";
  if (zone !== "home") return null;

  return { kind, surface, accent, size, zone };
}

/** Normalize a declaration list, rejecting invalid entries and duplicate
 *  kinds (first valid declaration wins). This slice has one allowed kind.
 *  Empty or invalid-only input falls back to the non-deletable transcript
 *  default (accent, md, home zone, shell surface), exactly like a missing
 *  legacy field. */
export function normalizeChromePieceDeclarations(
  raw: unknown,
): ChromePieceDeclaration[] {
  if (!Array.isArray(raw)) return [DEFAULT_TRANSCRIPT_DECLARATION];
  const out: ChromePieceDeclaration[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const clean = normalizeChromePieceDeclaration(item);
    if (!clean) continue;
    if (seen.has(clean.kind)) continue;
    seen.add(clean.kind);
    out.push(clean);
    if (out.length >= CHROME_PIECE_KINDS.length) break;
  }
  return out.length > 0 ? out : [DEFAULT_TRANSCRIPT_DECLARATION];
}

export function chromePieceDeclarationFor(
  declarations: readonly ChromePieceDeclaration[] | null | undefined,
  kind: ChromePieceKind,
): ChromePieceDeclaration | null {
  return declarations?.find((decl) => decl.kind === kind) ?? null;
}
