// Driver guide index (R3 follow-up, owner-directed): the driver
// does NOT carry the whole context every turn. Like the library
// catalog pattern (one-line pointers always, full instructions
// only when the app is in play), guides are grouped into
// categories with discoverable keywords; a turn's text unlocks
// only the guides it matches (plus the ins-driver core), and the
// full text of just those rides the work prompt. The index
// summary itself is pointer-style and tiny.
import { SEED_NODES } from "./robotMapSeed";

export const GUIDE_CATEGORIES = {
  senses: [
    "ins-sense",
    "ins-charter",
    "ins-look",
    "ins-tracking",
    "ins-tracker",
    "ins-targeting",
    "ins-next-step",
  ],
  canvas: [
    "ins-slot",
    "ins-avatar",
    "ins-wallpaper",
    "ins-visual-answer",
    "ins-video",
    "ins-templates",
  ],
  apps: ["ins-library", "ins-dock", "ins-cartridge", "ins-terminal"],
  interaction: ["ins-balance", "ins-show", "ins-quick-intro"],
  system: ["ins-chat", "ins-driver"],
} as const;

export type GuideCategory = keyof typeof GUIDE_CATEGORIES;

/** Curated unlock keywords per guide (lowercase substrings). The
 *  driver core guide (ins-driver) is always included regardless. */
export const GUIDE_KEYWORDS: Record<string, string[]> = {
  "ins-sense": ["camera", "see", "scene", "watch", "weather", "outside", "web", "search", "lookup", "news"],
  "ins-charter": ["camera", "feed", "lens", "selfie", "flashlight", "hide feed", "mirror"],
  "ins-look": ["look", "recreation", "recreate", "peek", "what did you see"],
  "ins-tracking": ["track", "tracking", "rectangle", "rectangles", "boxes"],
  "ins-tracker": ["hands", "face", "body", "pose", "detector", "landmarks", "objects"],
  "ins-targeting": ["lock onto", "target", "mark the", "point at", "follow the"],
  "ins-next-step": ["next step", "offer", "suggest", "scenario"],
  "ins-slot": ["build", "draw", "put on screen", "window", "card", "game", "create", "screen", "canvas"],
  "ins-avatar": ["avatar", "dance", "blue", "color", "colour", "wave", "jump", "spin", "mood", "orb", "ghost"],
  "ins-wallpaper": ["wallpaper", "background", "raining"],
  "ins-visual-answer": ["layout", "visual answer", "answer by building", "title at the"],
  "ins-video": ["video", "watch", "youtube", "clip"],
  "ins-templates": ["template", "answer card", "proven shape"],
  "ins-library": ["calculator", "calculate", "notes", "timer", "weather", "media", "library", "play a video"],
  "ins-dock": ["dock", "saved window", "restore", "thumbnail", "save this"],
  "ins-cartridge": ["cartridge", "shelf", "file-backed"],
  "ins-terminal": ["terminal", "opencode", "shell", "bash", "command", "type into", "prompt"],
  "ins-balance": ["explain", "detail", "why", "how does", "tell me about"],
  "ins-show": ["show me", "perform", "present", "opening"],
  "ins-quick-intro": ["hello", "thanks", "hey"],
  "ins-chat": ["chat mode", "wiring map", "the map", "how do you work", "who are you"],
  "ins-driver": [],
};

/** Every seed instruction id, exactly once across categories. */
export const INDEXED_GUIDE_IDS: string[] = SEED_NODES.filter(
  (n) => n.kind === "instruction",
).map((n) => n.id);

/** Select guides for one turn: core first, then keyword matches
 *  by score (distinct keyword hits), capped in total. */
export function selectGuidesForTurn(
  userText: string,
  opts: { core?: string[]; maxGuides?: number } = {},
): string[] {
  const core = opts.core ?? ["ins-driver"];
  const max = opts.maxGuides ?? 6;
  const text = userText.toLowerCase();
  const scored: Array<{ id: string; score: number }> = [];
  for (const [id, keywords] of Object.entries(GUIDE_KEYWORDS)) {
    if (core.includes(id)) continue;
    let score = 0;
    for (const kw of keywords) if (text.includes(kw)) score++;
    if (score > 0) scored.push({ id, score });
  }
  scored.sort((a, b) => b.score - a.score);
  const out = [...core];
  for (const s of scored) {
    if (out.length >= max) break;
    out.push(s.id);
  }
  return out;
}

/** Compact pointer index for the driver prompt: categories, the
 *  guide ids under each, and a few trigger words so the model
 *  knows what unlocks what. No guide text rides here. */
export function buildDriverIndexSummary(): string {
  const triggers: Record<GuideCategory, string> = {
    senses: "camera/see/track/look",
    canvas: "build/draw/avatar/wallpaper/video",
    apps: "calculator/notes/timer/media/dock/cartridge/terminal",
    interaction: "explain/show/hello",
    system: "chat mode/map",
  };
  const lines = (Object.entries(GUIDE_CATEGORIES) as Array<
    [GuideCategory, readonly string[]]
  >).map(
    ([cat, ids]) =>
      `${cat} (${triggers[cat]}): ${ids.join(", ")}`,
  );
  return [
    "GUIDE INDEX (full text included this turn only for matched guides + ins-driver core; ask for a read of the map doc (getMap) to see any guide in full):",
    ...lines,
  ].join("\n");
}
