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
import { isMenuRearrangeRequest } from "../../../client/src/menu-order";
import { userOnlyStagePlacementGuide } from "./capability-guard";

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

const DOCK_RE =
  /\b(dock|slot machine|saved windows?|tool library|save (?:this|the|it)|put (?:this|it) away)\b/i;

const CAPABILITY_AUTHORING_RE =
  /\b(button|buttons|toggle|toggles|switch|switches|control|controls|capability|capabilities|data-capability|clickable|interactive|transcript)\b/i;

/** Whether this ask is about authoring or wiring a capability control in
 *  the canvas / HTML slots (so the prompt should carry descriptor state and
 *  the copyable attribute-driven CSS pattern). */
export function capabilityAuthoringRelevant(
  instruction?: string | null,
): boolean {
  return !!instruction && CAPABILITY_AUTHORING_RE.test(instruction);
}

/** Exact descriptor state plus the copyable CSS pattern for authored
 *  [data-capability] buttons. The host owns the state; the button only
 *  renders data-capability-active / aria-pressed written by the host. */
export function capabilityStateLines(state: {
  transcriptHidden: boolean;
  page?: "canvas" | "chat";
  canvasHidden?: boolean;
  dockMode?: "windows" | "library";
}): string[] {
  const shown = !state.transcriptHidden;
  const page = state.page ?? "canvas";
  const canvasHidden = state.canvasHidden ?? false;
  const dockMode = state.dockMode ?? "windows";
  return [
    `CURRENT DESCRIPTOR STATE (host truth from descriptor.current(), never assume a local on/off variable). Exact semantics: transcript.toggle active=true means transcript shown/ON; false means hidden/OFF. Current: active=${shown}, chat.transcriptHidden=${state.transcriptHidden}. transcript.show sets it shown/ON; transcript.hide sets it hidden/OFF; transcript.toggle flips it.`,
    `PAIRED DESCRIPTOR SEMANTICS (active=true only when that descriptor's own target state is true): transcript.show active=${shown} (transcript shown); transcript.hide active=${!shown} (transcript hidden); chat.show active=${page === "chat"} (chat page open); chat.hide active=${page !== "chat"} (canvas page active); canvas.show active=${!canvasHidden} (canvas visible); canvas.hide active=${canvasHidden} (canvas hidden); menu.open active=menu open; menu.close active=menu closed; inputbar.show active=input bar visible; inputbar.hide active=input bar hidden. Current page=${page}; canvasHidden=${canvasHidden}.`,
    `BATCH-TWO DESCRIPTOR SEMANTICS (same rule): preview.terminal.open active=terminal preview open; preview.terminal.close active=terminal preview closed; preview.chat.open active=chat preview open; preview.chat.close active=chat preview closed; preview.camera.open active=camera preview open; preview.camera.close active=camera preview closed; basket.tray.show active=basket tray visible; basket.tray.hide active=basket tray hidden; dock.open active=dock open; dock.close active=dock closed; dock.library active=dock open on the tool library list; dock.windows active=dock open on the saved windows list. Current dock list mode=${dockMode} (the dock's open/closed state is session state the host writes onto the buttons). dock.library/dock.windows are user-surface only (not in the orb subset, refused for canvas callers).`,
    `BATCH-THREE DESCRIPTOR SEMANTICS (same rule): terminal.show active=terminal window open; terminal.putAway active=terminal window put away (the window's open/closed state is session state the host writes onto the buttons). Only this view pair is descriptor-backed: terminal keystrokes, session openers, and every library op stay off the descriptor surface, and terminal-service kill/shutdown/restart/sleep are supervisor-owned, approval-gated host operations — never canvas capabilities.`,
    userOnlyStagePlacementGuide(),
    "COPYABLE CSS PATTERN for an authored button — derive the ON/OFF label and animation ONLY from the host-written data-capability-active / aria-pressed attributes (never local guessed state):",
    "```css",
    '.cap-btn[data-capability-active="true"], .cap-btn[aria-pressed="true"] { border-color: #3dff73; }',
    '.cap-btn[data-capability-active="false"], .cap-btn[aria-pressed="false"] { border-color: #1e2b20; }',
    '.cap-btn .cap-label::after { content: " OFF"; color: #8a9a8e; }',
    '.cap-btn[data-capability-active="true"] .cap-label::after, .cap-btn[aria-pressed="true"] .cap-label::after { content: " ON"; color: #3dff73; }',
    '.cap-btn .cap-dot { display: inline-block; width: 10px; height: 10px; border-radius: 999px; background: #8a9a8e; transform: translateX(0); animation: none; opacity: 0.45; }',
    '.cap-btn[data-capability-active="true"] .cap-dot, .cap-btn[aria-pressed="true"] .cap-dot { background: #3dff73; transform: translateX(18px); opacity: 1; animation: cap-glow 1.2s ease-in-out infinite; }',
    '.cap-btn[data-capability-active="false"] .cap-dot, .cap-btn[aria-pressed="false"] .cap-dot { animation: none; }',
    '@keyframes cap-glow { 0%, 100% { box-shadow: 0 0 0 0 transparent; } 50% { box-shadow: 0 0 0 6px rgba(255,255,255,0.25); } }',
    "```",
    'HTML example: `<button class="cap-btn" data-capability="transcript.toggle"><span class="cap-label">Transcript</span><span class="cap-dot"></span></button>`. The host writes data-capability-active and aria-pressed on initial render, tap, agent invoke, and reload, and fires interface-robot:capability-state; CSS/JS must read those attributes or that event, never a local `let isOn = true` guess.',
  ];
}

/** Menu guide is relevant when the ask is about the menu/shell order
 *  (shared predicate with the client's command router). */
export function menuRelevant(instruction?: string | null): boolean {
  return isMenuRearrangeRequest(instruction);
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
