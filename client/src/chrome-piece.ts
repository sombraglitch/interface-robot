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

/** Strict valid entries only: invalid entries and duplicate kinds are dropped
 *  (first valid declaration wins), with no fallback.
 *  Used by the Robot layout
 *  order channel so an empty/invalid order changes nothing.
*/
export function validChromePieceDeclarations(
  raw: unknown,
): ChromePieceDeclaration[] {
  if (!Array.isArray(raw)) return [];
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
  return out;
}

/** Normalize a declaration list, rejecting invalid entries and duplicate
 *  kinds (first valid declaration wins).
 *  This slice has one allowed kind.
 *  Empty or invalid-only input falls back to the non-deletable transcript
 *  default (accent, md, home zone, shell surface), exactly like a missing
 *  legacy field. */
export function normalizeChromePieceDeclarations(
  raw: unknown,
): ChromePieceDeclaration[] {
  const valid = validChromePieceDeclarations(raw);
  return valid.length > 0 ? valid : [DEFAULT_TRANSCRIPT_DECLARATION];
}

export function chromePieceDeclarationFor(
  declarations: readonly ChromePieceDeclaration[] | null | undefined,
  kind: ChromePieceKind,
): ChromePieceDeclaration | null {
  return declarations?.find((decl) => decl.kind === kind) ?? null;
}

/** Whether an ask is about the real host-rendered transcript chrome piece
 *  (transcript styling/size/accent/declaration or the words "chrome piece").
 *  Used to inject the declaration guide + current state into Robot passes. */
export function transcriptChromeRelevant(
  instruction?: string | null,
): boolean {
  if (!instruction) return false;
  const text = instruction.trim();
  if (!text) return false;
  return /\btranscript\b/i.test(text) || /\bchrome\s*pieces?\b/i.test(text);
}

const TRANSCRIPT_CHROME_ACTION_RE =
  /\b(make|set|change|update|style|restyle|resize|declare|enlarge|shrink|large|larger|lg|small|smaller|md|taller|shorter|bigger|big|pin|danger|neutral|accent|orange|amber|red|green)\b/i;

/** Whether the instruction asks to change or declare the transcript chrome
 *  piece (not merely a question about it). */
export function transcriptChromeActionRequest(
  instruction?: string | null,
): boolean {
  if (!instruction) return false;
  const text = instruction.trim();
  if (!text) return false;
  if (!transcriptChromeRelevant(text)) return false;
  if (
    /^(what|what's|whats|how|why|does|do|is|are|was|were|where|when|which|who|can i|could i|should i|may i)\b/i.test(
      text,
    ) ||
    /\?\s*$/.test(text)
  ) {
    return false;
  }
  return TRANSCRIPT_CHROME_ACTION_RE.test(text);
}

export const TRANSCRIPT_CHROME_GUIDE =
  "TRANSCRIPT CHROME PIECE (host-rendered REAL transcript): when the user asks to change the real transcript's look/size/accent or to declare a transcript chrome piece (words like large, lg, taller, pin, accent, declare), DO NOT build a canvas card, HTML/CSS/JS lookalike, or transcript.toggle button. Return the `layout` field with `chromePieces: [{ kind:'transcript', surface:'shell', accent:'accent'|'pin'|'danger'|'neutral', size:'md'|'lg', zone:'home' }]` and keep all three slot edits on 'keep' unless the user also asked for a separate canvas piece. Token meanings: `accent`=theme green accent; `pin`=theme amber/orange accent token (NOT a pinned position); `danger`=red accent; `neutral`=neutral text; `size:'md'`=11rem (current max-h-44), `size:'lg'`=taller 16rem (max-h-64); `zone:'home'` only (docked above the input bar; there are no other positions). Never claim the transcript was declared or changed unless you actually returned a valid `layout.chromePieces` order that the host can apply; if you did not, say plainly that nothing changed.";

export const TRANSCRIPT_CHROME_NO_ORDER_LINE =
  "I didn't change the transcript declaration — nothing changed. The real transcript is host-rendered: restyling it needs a valid layout.chromePieces order ({ kind:'transcript', surface:'shell', accent:'accent'|'pin'|'danger'|'neutral', size:'md'|'lg', zone:'home' }), never a canvas card. I'll only say it changed after that valid order is emitted and applied.";

/** Prompt lines carrying the exact transcript declaration shape, token
 *  meanings, and the current stored declaration (host truth). */
export function chromePiecePromptLines(
  current: readonly ChromePieceDeclaration[] | null | undefined,
): string[] {
  const declarations =
    current && current.length > 0
      ?
current
      : DEFAULT_CHROME_PIECE_DECLARATIONS;
  return [
    TRANSCRIPT_CHROME_GUIDE,
    `CURRENT TRANSCRIPT CHROME DECLARATION (host truth, exact five fields): ${declarations
      .map(
        (d) =>
          `${d.kind} · surface=${d.surface} · accent=${d.accent} · size=${d.size} · zone=${d.zone}`,
      )
      .join(" | ")}`,
  ];
}
