// Formal UI Manager declarations for host-rendered shell chrome.
//
// Two kinds: "transcript" and "inputbar".
// Each declaration is exactly
// { kind, surface, accent, size, zone }.
// Never label, text, HTML, CSS, JS,
// hex color, or pixel coordinates.
export const CHROME_PIECE_KINDS = ["transcript", "inputbar"] as const;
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

export const DEFAULT_INPUTBAR_DECLARATION: ChromePieceDeclaration = {
  kind: "inputbar",
  surface: "shell",
  accent: "accent",
  size: "md",
  zone: "home",
};

/** Missing/empty/invalid-only declarations normalize to both mandatory pieces.
*/
export const DEFAULT_CHROME_PIECE_DECLARATIONS: readonly ChromePieceDeclaration[] =
  [DEFAULT_TRANSCRIPT_DECLARATION, DEFAULT_INPUTBAR_DECLARATION];

/** Transcript size tokens: md = 11rem (max-h-44), lg = 16rem (max-h-64). */
export const CHROME_PIECE_MAX_HEIGHT: Record<ChromePieceSize, string> = {
  md: "11rem",
  lg: "16rem",
};

export function defaultChromePieceDeclaration(
  kind: ChromePieceKind,
): ChromePieceDeclaration {
  return kind === "inputbar"
    ?
DEFAULT_INPUTBAR_DECLARATION
    : DEFAULT_TRANSCRIPT_DECLARATION;
}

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
 *  accent/size/zone.
Extra keys, invalid tokens/hex, unknown kinds return null.
*/
export function normalizeChromePieceDeclaration(
  raw: unknown,
): ChromePieceDeclaration | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    const allowed = (CHROME_PIECE_DECLARATION_KEYS as readonly string[]).includes(
      key,
    );
    if (!allowed) return null;
  }
  const kind = obj.kind ??
"transcript";
  if (!isChromePieceKind(kind)) return null;
  const surface = obj.surface ??
"shell";
  if (surface !== "shell") return null;
  const accent = obj.accent ??
"accent";
  if (!isChromePieceAccent(accent)) return null;
  const size = obj.size ??
"md";
  if (!isChromePieceSize(size)) return null;
  const zone = obj.zone ??
"home";
  if (zone !== "home") return null;
  return { kind, surface, accent, size, zone };
}

/** Strict valid entries only (no fallback), for the Robot order channel.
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

/** Stored declaration list normalizer: drops invalid entries and duplicate
 *  kinds (first valid wins), then fills every missing mandatory kind with
 *  its default.
Empty or invalid-only input returns both transcript and inputbar.
*/
export function normalizeChromePieceDeclarations(
  raw: unknown,
): ChromePieceDeclaration[] {
  const valid = validChromePieceDeclarations(raw);
  const byKind = new Map(valid.map((decl) => [decl.kind, decl] as const));
  return CHROME_PIECE_KINDS.map((kind) => {
    return byKind.get(kind) ??
defaultChromePieceDeclaration(kind);
  });
}

export function chromePieceDeclarationFor(
  declarations: readonly ChromePieceDeclaration[] | null | undefined,
  kind: ChromePieceKind,
): ChromePieceDeclaration | null {
  const hit = declarations?.find((decl) => decl.kind === kind);
  return hit ??
null;
}

export function transcriptChromeRelevant(
  instruction?: string | null,
): boolean {
  if (!instruction) return false;
  const text = instruction.trim();
  if (!text) return false;
  return /\btranscript\b/i.test(text) || /\bchrome\s*pieces?\b/i.test(text);
}

export function inputBarChromeRelevant(
  instruction?: string | null,
): boolean {
  if (!instruction) return false;
  const text = instruction.trim();
  if (!text) return false;
  return /\binput\s*bar\b/i.test(text) || /\bchrome\s*pieces?\b/i.test(text);
}

export function chromePieceRelevant(instruction?: string | null): boolean {
  return (
    transcriptChromeRelevant(instruction) ||
    inputBarChromeRelevant(instruction)
  );
}

const CHROME_ACTION_RE =
  /\b(make|set|change|update|style|restyle|resize|declare|enlarge|shrink|large|larger|lg|medium|small|smaller|md|taller|shorter|bigger|big|pin|danger|neutral|accent|orange|amber|red|green)\b/i;

function isChromeQuestion(instruction: string): boolean {
  const questionStart =
    /^(what|what's|whats|how|why|does|do|is|are|was|were|where|when|which|who|can i|could i|should i|may i)\b/i;
  return questionStart.test(instruction) || /\?\s*$/.test(instruction);
}

export function transcriptChromeActionRequest(
  instruction?: string | null,
): boolean {
  if (!instruction) return false;
  const text = instruction.trim();
  if (!text) return false;
  if (!transcriptChromeRelevant(text)) return false;
  if (isChromeQuestion(text)) return false;
  return CHROME_ACTION_RE.test(text);
}

export function inputBarChromeActionRequest(
  instruction?: string | null,
): boolean {
  if (!instruction) return false;
  const text = instruction.trim();
  if (!text) return false;
  if (!inputBarChromeRelevant(text)) return false;
  if (isChromeQuestion(text)) return false;
  return CHROME_ACTION_RE.test(text);
}

export function chromePieceActionRequest(
  instruction?: string | null,
): boolean {
  return (
    transcriptChromeActionRequest(instruction) ||
    inputBarChromeActionRequest(instruction)
  );
}

export function requestedChromeKinds(
  instruction?: string | null,
): ChromePieceKind[] {
  if (!instruction || !chromePieceActionRequest(instruction)) return [];
  const text = instruction.trim();
  const kinds: ChromePieceKind[] = [];
  if (/\btranscript\b/i.test(text)) kinds.push("transcript");
  if (/\binput\s*bar\b/i.test(text)) kinds.push("inputbar");
  if (kinds.length === 0 && /\bchrome\s*pieces?\b/i.test(text)) {
    return [...CHROME_PIECE_KINDS];
  }
  return kinds;
}

const GUIDE_PARTS = [
  "TRANSCRIPT CHROME PIECE (host-rendered REAL transcript):",
  "when the user asks to change the real transcript's look/size/accent",
  "or to declare a transcript chrome piece (large, lg, taller, pin, accent,",
  "declare), DO NOT build a canvas card, HTML/CSS/JS lookalike, or",
  "transcript.toggle button. Return the `layout` field with",
  "`chromePieces: [{ kind:'transcript', surface:'shell',",
  "accent:'accent'|'pin'|'danger'|'neutral', size:'md'|'lg', zone:'home' }]`",
  "and keep all three slot edits on 'keep' unless the user also asked for a",
  "separate canvas piece.",
  "Token meanings: `accent`=theme green accent;",
  "`pin`=theme amber/orange accent token (NOT a pinned position);",
  "`danger`=red accent; `neutral`=neutral text;",
  "`size:'md'`=11rem (current max-h-44),",
  "`size:'lg'`=taller 16rem (max-h-64);",
  "`zone:'home'` only (docked above the input bar; there are no other positions).",
  "Never claim the transcript was declared or changed unless you actually",
  "returned a valid `layout.chromePieces` order that the host can apply;",
  "if you did not, say plainly that nothing changed.",
  "INPUT BAR CHROME PIECE (host-rendered REAL input bar):",
  "the input bar is mandatory and cannot be removed. When asked to change",
  "its accent/size or declare it, return the same `layout` field with",
  "`chromePieces: [{ kind:'inputbar', surface:'shell',",
  "accent:'accent'|'pin'|'danger'|'neutral', size:'md'|'lg', zone:'home' }]`",
  "and keep all three slot edits on 'keep'; NEVER build a canvas card or",
  "lookalike for the input bar. For the input bar, `size:'md'` is the current",
  "width (560px, max 92vw) and `size:'lg'` is wider (680px, max 96vw);",
  "accent/size/zone token meanings are the same (`pin` is the amber/orange",
  "accent token, NOT a pinned position; `zone:'home'` only).",
  "Hiding/showing remains inputbar.hide/inputbar.show session state —",
  "the declaration never removes it. Never claim the input bar declaration",
  "was changed unless you actually returned a valid `layout.chromePieces`",
  "order; otherwise say plainly that nothing changed.",
];
export const TRANSCRIPT_CHROME_GUIDE = GUIDE_PARTS.join(" ");
export const CHROME_PIECE_GUIDE = TRANSCRIPT_CHROME_GUIDE;

export const TRANSCRIPT_CHROME_NO_ORDER_LINE = [
  "I didn't change the transcript declaration — nothing changed.",
  "The real transcript is host-rendered: restyling it needs a valid",
  "layout.chromePieces order ({ kind:'transcript', surface:'shell',",
  "accent:'accent'|'pin'|'danger'|'neutral', size:'md'|'lg', zone:'home' }),",
  "never a canvas card. I'll only say it changed after that valid order is",
  "emitted and applied.",
].join(" ");

export const INPUTBAR_CHROME_NO_ORDER_LINE = [
  "I didn't change the input bar declaration — nothing changed.",
  "The real input bar is host-rendered and mandatory: restyling it needs a",
  "valid layout.chromePieces order ({ kind:'inputbar', surface:'shell',",
  "accent:'accent'|'pin'|'danger'|'neutral', size:'md'|'lg', zone:'home' }),",
  "never a canvas card. I'll only say it changed after that valid order is",
  "emitted and applied.",
].join(" ");

export const CHROME_PIECE_NO_ORDER_LINE = [
  "I didn't change the transcript or input bar declarations — nothing changed.",
  "Both are host-rendered: restyling them needs a valid layout.chromePieces",
  "order ({ kind:'transcript'|'inputbar', surface:'shell',",
  "accent:'accent'|'pin'|'danger'|'neutral', size:'md'|'lg', zone:'home' }),",
  "never a canvas card. I'll only say it changed after that valid order is",
  "emitted and applied.",
].join(" ");

export function chromeNoOrderLine(
  kinds: readonly ChromePieceKind[],
): string {
  if (kinds.length === 1 && kinds[0] === "inputbar") {
    return INPUTBAR_CHROME_NO_ORDER_LINE;
  }
  if (kinds.length === 1 && kinds[0] === "transcript") {
    return TRANSCRIPT_CHROME_NO_ORDER_LINE;
  }
  return CHROME_PIECE_NO_ORDER_LINE;
}

export const INPUTBAR_TINT_ACCENTS: Record<string, ChromePieceAccent> = {
  default: "accent",
  green: "accent",
  amber: "pin",
  pink: "danger",
  blue: "neutral",
};

export function inputBarTintToAccent(tint?: string | null): ChromePieceAccent {
  const key = tint ?
tint.toLowerCase() : "default";
  return INPUTBAR_TINT_ACCENTS[key] ?
INPUTBAR_TINT_ACCENTS[key] : "accent";
}

function formatChromeDeclaration(decl: ChromePieceDeclaration): string {
  const parts = [
    decl.kind,
    `surface=${decl.surface}`,
    `accent=${decl.accent}`,
    `size=${decl.size}`,
    `zone=${decl.zone}`,
  ];
  return parts.join(" · ");
}

export function chromePiecePromptLines(
  current: readonly ChromePieceDeclaration[] | null | undefined,
): string[] {
  const safe =
    current && current.length > 0 ?
current : DEFAULT_CHROME_PIECE_DECLARATIONS;
  const transcript =
    safe.find((d) => d.kind === "transcript") ??
DEFAULT_TRANSCRIPT_DECLARATION;
  const inputbar =
    safe.find((d) => d.kind === "inputbar") ??
DEFAULT_INPUTBAR_DECLARATION;
  return [
    TRANSCRIPT_CHROME_GUIDE,
    `CURRENT TRANSCRIPT CHROME DECLARATION (host truth, exact five fields): ${formatChromeDeclaration(transcript)}`,
    `CURRENT INPUT BAR CHROME DECLARATION (host truth, exact five fields): ${formatChromeDeclaration(inputbar)}`,
  ];
}
