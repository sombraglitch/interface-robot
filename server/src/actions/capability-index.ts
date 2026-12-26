// Code-side relevance index for the wiring map's instruction pieces.
//
// The wiring map (`map_doc`) remains the authority for instruction TEXT and
// for which guide may enter which pass (`guides.line`). This index only
// decides which of a pass's wired guides are RELEVANT to the request, so
// optional capability catalogs (menu, dock, library, templates) do not load
// on every draw/place pass.
//
// Keeping the index code-side needs no DB migration and no map schema change:
// every id below is an existing instruction node id in GUIDE_DEFAULTS.

import { LIBRARY_CATALOG, openLibraryAppId } from "./dock";
import { offeredTemplates } from "./templates";
import { CONTROL_REGISTRY } from "../../../client/src/registry";

export type CapabilityCategory =
  | "canvas-core"
  | "camera-vision"
  | "shell-catalogs"
  | "place-presentation";

export interface CapabilityContext {
  passId: string;
  /** The user's instruction for this pass (absent on automatic passes). */
  instruction?: string | null;
  /** Current HTML slot, used to notice a displayed library app. */
  slotsHtml?: string;
}

export interface CapabilityEntry {
  category: CapabilityCategory;
  guides: readonly string[];
  when: (ctx: CapabilityContext) => boolean;
}

const MENU_WORD_RE = /\b(menu|hamburger|sheet)\b/i;
const MENU_REORDER_RE = /\b(rearrange|reorder|reorganize|tidy|sort)\b/i;
const MENU_ORDER_RE =
  /\b(move|put|shift|send|bring|place|push|order|group|first|last|top|bottom|up|down|above|below|higher|lower)\b/i;
const MENU_NOUN_RE =
  /\b(toggle|toggles|control|controls|button|buttons|item|items|entry|entries|option|options|setting|settings|category|categories|tab|tabs|section|sections|row|rows|group|groups|menu|list)\b/i;
const OTHER_SHELL_RE =
  /\b(preview|input bar|basket|tray|chip|chips|canvas|dock|wallpaper|skin)\b/i;
const MENU_CONTROL_TERMS = CONTROL_REGISTRY.filter(
  (def) => def.tab !== "stage",
).flatMap((def) => [def.id.toLowerCase(), def.label.toLowerCase()]);
const DOCK_RE =
  /\b(dock|slot machine|saved windows?|tool library|save (?:this|the|it)|put (?:this|it) away)\b/i;

function mentionsMenuControl(text: string): boolean {
  const lower = text.toLowerCase();
  return MENU_CONTROL_TERMS.some(
    (term) =>
      term.length >= 3 &&
      new RegExp(`\\b${escapeRegExp(term)}\\b`, "i").test(lower),
  );
}

/** Menu guide is relevant when the ask is about the menu/shell order.
 *  Natural phrasing counts too: “move the toggles up/down in each category”
 *  has no word “menu” but is clearly an ordering ask about the menu's groups
 *  and controls. */
export function menuRelevant(instruction?: string | null): boolean {
  if (!instruction) return false;
  if (MENU_WORD_RE.test(instruction)) return true;
  if (MENU_REORDER_RE.test(instruction)) return true;
  if (!MENU_ORDER_RE.test(instruction)) return false;
  if (MENU_NOUN_RE.test(instruction)) return true;
  return (
    !OTHER_SHELL_RE.test(instruction) && mentionsMenuControl(instruction)
  );
}

/** Dock guide is only relevant when the ask touches the dock's jobs. */
export function dockRelevant(instruction?: string | null): boolean {
  return !!instruction && DOCK_RE.test(instruction);
}

/** Library guide (pointer catalog + in-play app packs) is only relevant when
 *  a library app is displayed on the canvas or named in the ask. */
export function libraryRelevant(
  instruction?: string | null,
  slotsHtml?: string,
): boolean {
  if (openLibraryAppId(slotsHtml ?? "")) return true;
  const text = (instruction ?? "").toLowerCase();
  if (!text) return false;
  if (/\b(library|tool library)\b/.test(text)) return true;
  return LIBRARY_CATALOG.some((app) =>
    app.names.some((name) => text.includes(name)),
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Template guide is only relevant when the ask mentions a template (by id,
 *  name, or one of the manifest keywords) or asks for the template library. */
export function templatesRelevant(instruction?: string | null): boolean {
  const text = instruction ?? "";
  if (!text.trim()) return false;
  if (/\btemplates?\b/i.test(text)) return true;
  return offeredTemplates().some((tpl) => {
    if (new RegExp(`\\b${escapeRegExp(tpl.id)}\\b`, "i").test(text)) return true;
    if (
      tpl.name &&
      new RegExp(`\\b${escapeRegExp(tpl.name)}\\b`, "i").test(text)
    ) {
      return true;
    }
    return tpl.keywords.some((keyword) =>
      new RegExp(`\\b${escapeRegExp(keyword)}\\b`, "i").test(text),
    );
  });
}

/** The index. Terminal and look packs keep their existing dedicated
 *  triggers (terminalLines / lookLines) and are not duplicated here. */
export const CAPABILITY_INDEX: readonly CapabilityEntry[] = [
  {
    category: "canvas-core",
    guides: [
      "ins-slot",
      "ins-sense",
      "ins-avatar",
      "ins-video",
      "ins-wallpaper",
    ],
    when: () => true,
  },
  {
    category: "camera-vision",
    guides: [
      "ins-charter",
      "ins-tracker",
      "ins-tracking",
      "ins-targeting",
      "ins-next-step",
    ],
    when: () => true,
  },
  {
    category: "shell-catalogs",
    guides: ["ins-menu"],
    when: (ctx) => menuRelevant(ctx.instruction),
  },
  {
    category: "shell-catalogs",
    guides: ["ins-dock"],
    when: (ctx) => dockRelevant(ctx.instruction),
  },
  {
    category: "shell-catalogs",
    guides: ["ins-library"],
    when: (ctx) => libraryRelevant(ctx.instruction, ctx.slotsHtml),
  },
  {
    category: "shell-catalogs",
    guides: ["ins-templates"],
    when: (ctx) => templatesRelevant(ctx.instruction),
  },
  {
    category: "place-presentation",
    guides: ["ins-show", "ins-balance", "ins-visual-answer"],
    when: () => true,
  },
];

/** Every guide id the code-side index knows about. Passes include these in
 *  their `composedIds` so `extras()` never appends a gated guide just because
 *  it is wired to the pass. */
export const CAPABILITY_GUIDE_IDS: readonly string[] = [
  ...new Set(CAPABILITY_INDEX.flatMap((entry) => entry.guides)),
];

/** The guide ids the index marks relevant for this pass/request. */
export function relevantCapabilityGuideIds(
  ctx: CapabilityContext,
): Set<string> {
  const out = new Set<string>();
  for (const entry of CAPABILITY_INDEX) {
    if (entry.when(ctx)) for (const id of entry.guides) out.add(id);
  }
  return out;
}
