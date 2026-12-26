// The wiring map as the robot's instruction ledger: the map
// document's schema and storage, the guide defaults/wiring it
// reconciles against, loading a pass's guides from it, and the
// map actions chat mode edits it through.
// Split out of the original single actions.ts; ../actions.ts is
// the entry that registers every action.

import { defineAction, z, type Ctx } from "../sdk-shim";
import { and, eq } from "drizzle-orm";
import * as schema from "../schema";
import { buildSeedMap, SEED_EDGES, SEED_NODES } from "../robotMapSeed";
import { LIBRARY_CATALOG } from "./dock";
import {
  AVATAR_GUIDE,
  BALANCE_GUIDE,
  CAMERA_CHARTER,
  CARTRIDGE_DOCK_SENTENCE,
  CARTRIDGE_EXPLAINER,
  CHAT_GUIDE,
  DELEGATION_PARAGRAPH,
  DOCK_GUIDE,
  LIBRARY_GUIDE,
  LOOK_GUIDE,
  NEXT_STEP_GUIDE,
  QUICK_INTRO_GUIDE,
  SENSE_GUIDE,
  SHOW_GUIDE,
  SLOT_GUIDE,
  TARGETING_GUIDE,
  TERMINAL_FULL_GUIDE,
  TERMINAL_GUIDE,
  TEMPLATE_GUIDE,
  TRACKER_GUIDE,
  TRACKING_GUIDE,
  VIDEO_GUIDE,
  VISUAL_ANSWER_GUIDE,
  WALLPAPER_GUIDE,
  MENU_GUIDE,
} from "./guides";

// ---- The wiring map (in chat mode) ----
// One JSON document — { version, nodes, edges } — stored in the
// single map_doc row. The diagram in chat and the raw JSON editor
// both read and write that same document, so the JSON really is
// the source of truth behind the picture; chatReply reads it too.
export const robotMapNodeSchema = z.object({
  id: z.string().trim().min(1).max(64),
  label: z.string().trim().min(1).max(80),
  kind: z.enum(["instruction", "pass", "tool", "sense", "foundation", "storage"]),
  detail: z.string().max(1200).default(""),
  // The piece's ACTUAL instruction text, for instruction sets
  // and library tools: the map document is where the robot's
  // guides live now, and every pass reads them from here.
  // Missing = the built-in default text; empty = switched off.
  text: z.string().max(20000).optional(),
  x: z.number().min(-4000).max(8000),
  y: z.number().min(-4000).max(8000),
});

export const robotMapEdgeSchema = z.object({
  from: z.string().trim().min(1).max(64),
  to: z.string().trim().min(1).max(64),
  label: z.string().max(60).optional(),
});

export const robotMapSchema = z
  .object({
    version: z.number().int().min(1).max(99).default(1),
    nodes: z.array(robotMapNodeSchema).max(400),
    edges: z.array(robotMapEdgeSchema).max(900),
  })
  .superRefine((map, ctx) => {
    const ids = new Set<string>();
    for (const node of map.nodes) {
      if (ids.has(node.id)) {
        ctx.addIssue({ code: "custom", message: `Duplicate node id "${node.id}".` });
      }
      ids.add(node.id);
    }
    for (const edge of map.edges) {
      if (!ids.has(edge.from)) {
        ctx.addIssue({ code: "custom", message: `Edge starts at unknown node "${edge.from}".` });
      }
      if (!ids.has(edge.to)) {
        ctx.addIssue({ code: "custom", message: `Edge ends at unknown node "${edge.to}".` });
      }
    }
  });

export type RobotMapDoc = z.infer<typeof robotMapSchema>;

export const robotMapResponse = z.object({
  map: robotMapSchema.nullable(),
  version: z.number(),
  updatedAt: z.string().nullable(),
});

export type RobotMapResponse = z.infer<typeof robotMapResponse>;

export async function readRobotMap(ctx: Ctx): Promise<RobotMapResponse> {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.mapDoc).where(eq(schema.mapDoc.id, 1));
  const row = rows[0];
  if (!row) return { map: null, version: 0, updatedAt: null };
  let parsed: ReturnType<typeof robotMapSchema.safeParse> | null = null;
  try {
    parsed = robotMapSchema.safeParse(JSON.parse(row.json));
  } catch {
    parsed = null;
  }
  return {
    map: parsed?.success ? hydrateMapTexts(upgradeMapDoc(parsed.data)) : null,
    version: row.version,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Persist the map doc, bumping its version. With `baseVersion`
 *  (the version the caller loaded), the write is a compare-and-swap:
 *  a stale base throws instead of silently overwriting edits another
 *  tab/device saved first — whole-document saves are otherwise
 *  last-writer-wins. Omitted baseVersion keeps the old unconditional
 *  write (seed/reset paths and any non-guarding caller). */
export async function writeRobotMap(
  ctx: Ctx,
  map: RobotMapDoc,
  baseVersion?: number,
): Promise<RobotMapResponse> {
  const db = ctx.db<typeof schema>();
  const existing = await db
    .select()
    .from(schema.mapDoc)
    .where(eq(schema.mapDoc.id, 1));
  const currentVersion = existing[0]?.version ?? 0;
  const changedError = () =>
    new Error(
      `The wiring map changed since you loaded it (now version ${currentVersion}, you loaded version ${baseVersion}). Reload the map and re-apply your edits — nothing was overwritten.`,
    );
  if (baseVersion !== undefined && baseVersion !== currentVersion) {
    throw changedError();
  }
  const version = currentVersion + 1;
  const now = new Date();
  const json = JSON.stringify(map);
  if (existing[0]) {
    const updated = await db
      .update(schema.mapDoc)
      .set({ json, version, updatedAt: now })
      .where(
        baseVersion !== undefined
          ? and(eq(schema.mapDoc.id, 1), eq(schema.mapDoc.version, baseVersion))
          : eq(schema.mapDoc.id, 1),
      )
      .returning({ version: schema.mapDoc.version });
    if (baseVersion !== undefined && updated.length === 0) {
      // Lost a genuine race between the check above and this update.
      throw changedError();
    }
  } else {
    try {
      await db.insert(schema.mapDoc).values({ id: 1, json, version, updatedAt: now });
    } catch (err) {
      // A concurrent seed/save inserted first. For a baseVersion-0
      // caller (seedMap) that copy is exactly what it wanted to read
      // back; for anyone else it is the changed-since-loaded race.
      if (baseVersion === 0) return readRobotMap(ctx);
      throw changedError();
    }
  }
  ctx.invalidateQueries();
  return {
    map: hydrateMapTexts(upgradeMapDoc(map)),
    version,
    updatedAt: now.toISOString(),
  };
}

/** The map document chatReply answers from: the user's stored
 *  document when there is one (his edits are the truth), else
 *  the extracted seed in memory — answering never seeds or
 *  writes anything by itself. */
export async function robotMapForChat(ctx: Ctx): Promise<RobotMapDoc> {
  const stored = await readRobotMap(ctx);
  return stored.map ?? robotMapSchema.parse(buildSeedMap());
}

/** Prompt lines handing chatReply the wiring map it can light
 *  up: every piece with its id, and every wire, compactly — so
 *  an answer about how the robot works names real pieces and
 *  real connections, and mapFocus ids are copied, never made up. */
export function robotMapLines(map: RobotMapDoc): string[] {
  return [
    `YOUR WIRING MAP — the diagram of yourself that lives in this chat page, docked over the conversation. It has ${map.nodes.length} pieces and ${map.edges.length} wires, in six kinds: instruction sets (the actual guides you are handed — their full text lives in this document, and the wires from an instruction set into a brain pass decide which passes receive it), brain passes (the server actions that run inference), senses (the client engines that feed you), tools (the library apps), foundation (the deterministic machinery), and storage (your tables). The pieces, as id | label | kind | what it does:`,
    ...map.nodes.map(
      (n) => `${n.id} | ${n.label} | ${n.kind} | ${n.detail}`,
    ),
    "The wires (from -> to, with the wire's label when it has one) — how the pieces actually connect:",
    ...map.edges.map(
      (e) => `${e.from} -> ${e.to}${e.label ? ` (${e.label})` : ""}`,
    ),
    "LIGHTING THE MAP: set showMap true and mapFocus to the ids of the pieces your answer is about (1 to 6, the most central first, ids copied exactly from the list above) whenever the user asks how you work, what you can do, what a piece is, how two pieces connect, or asks to see the map / diagram / wiring — the app opens the diagram in chat and lights those pieces and their wires while you explain. A broad 'how do you work' lights a handful of landmarks across the kinds, not everything. When the message is not about your workings (small talk, a general question, the platform), set showMap false and mapFocus empty — do not pop the diagram open uninvited. Never mention ids, showMap, or mapFocus in the reply text itself; talk about the pieces by their labels, and when you light the map, say so naturally ('Watch the pieces light up — ...'). The user can also open the map themselves with the Map button in the chat header, tap any piece to read what it does and what it connects to, ask you about a piece from there, and edit the diagram or its JSON right in chat; Editing the map edits YOU for real: changing an instruction set's text, rewiring it into a different pass, or deleting it changes what the robot actually runs on the next pass — say so plainly when it comes up. You cannot edit the map yourself from here — if asked to change it, point them at the map's Edit and JSON buttons (tap an instruction piece in Edit mode to rewrite its text; Reset in the JSON panel restores the extracted originals).",
  ];
}

// ---- Chat-mode map payload relevance ----
// Ordinary chat does not need all 72 node details and 115 edges; it gets a
// compact index (ids, labels, kinds) so mapFocus ids stay real. Full details
// and wires load only when the question is about how the app works or names a
// piece/category.

const MAP_WORKINGS_RE =
  /\b(how (?:do|does|did) (?:you|this|the app|interface robot|it) work|how .{0,40} works?|what can (?:you|this app|interface robot) do|what (?:do|does) (?:you|this app|interface robot) do|what is (?:this app|interface robot|the app)|architecture|under the hood|internals?|wiring|diagram|map|capabilities|built from|made of|how are you built|show(?: me)? (?:the |your )?map)\b/i;

const MAP_CATEGORY_RE =
  /\b(instruction sets?|instructions?|guides?|brain passes?|pass|passes|senses?|tools?|tool library|foundation|storage|tables?|database|schema|registry|wiring|map|diagram|pieces?|nodes?|edges?|wires?|actions?|endpoints?|modules?|components?|terminal|camera|tracker|tracking|targeting|avatar|dock|library|menu|templates?|wallpapers?|preview|input bar|chips?|chat|voice|speak|captures?|canvas)\b/i;

const MAP_SYSTEM_CONTEXT_RE =
  /\b(piece|node|part|component|module|registry|map|diagram|wiring|instruction|guide|pass|sense|foundation|storage|table|database|schema|action|endpoint|interface robot|the app|this app|robot)\b/i;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Whether a chat question should receive the FULL wiring map (node details
 *  + edges + lighting instructions) or only the compact index. Full is for
 *  questions about how the app works, the map/wiring itself, a category, or
 *  a specific piece. Ordinary chat stays compact. */
export function robotMapDetailsRelevant(
  message: string,
  map: RobotMapDoc,
): boolean {
  const text = message.toLowerCase();
  if (MAP_WORKINGS_RE.test(text) || MAP_CATEGORY_RE.test(text)) return true;
  const systemContext = MAP_SYSTEM_CONTEXT_RE.test(text);
  for (const node of map.nodes) {
    if (text.includes(node.id.toLowerCase())) return true;
    const label = node.label.toLowerCase();
    if (label.length < 3) continue;
    const mentionsLabel = new RegExp(
      `\\b${escapeRegExp(label)}\\b`,
      "i",
    ).test(text);
    if (
      mentionsLabel &&
      (systemContext ||
        label.includes(" ") ||
        label.includes("-") ||
        label.includes("("))
    ) {
      return true;
    }
  }
  return false;
}

/** Compact wiring-map index for ordinary chat: ids, labels, and kinds only.
 *  No piece details, no edge list, no write access to the map. */
export function robotMapCompactLines(map: RobotMapDoc): string[] {
  return [
    `YOUR WIRING MAP — compact index only (this question is not about how you work, so piece details and wires are omitted). It has ${map.nodes.length} pieces and ${map.edges.length} wires, in six kinds: instruction sets, brain passes, senses, tools, foundation, storage. Pieces, as id | label | kind:`,
    ...map.nodes.map((n) => `${n.id} | ${n.label} | ${n.kind}`),
    "LIGHTING THE MAP: keep showMap false and mapFocus empty for this ordinary message. If the user asks how you work, about a piece, or how pieces connect, full details and wires load on that turn and the diagram lights the pieces your answer is about.",
  ];
}

/** Chat-mode map payload: full details only when the question is about the
 *  robot's workings or names a piece/category; otherwise the compact index. */
export function robotMapLinesForMessage(
  map: RobotMapDoc,
  message: string,
): string[] {
  return robotMapDetailsRelevant(message, map)
    ? robotMapLines(map)
    : robotMapCompactLines(map);
}

// ---- The instruction sets live in the map ----
// The wiring map is not a picture of the robot; it IS the
// robot's instruction ledger. Every instruction piece — and
// every library tool, whose full instructions are an
// instruction set of their own — carries its actual guide
// text in the stored map document (`text` on the node), and
// the wires from an instruction set into a brain pass decide
// which passes receive it. Each pass loads its guides through
// loadGuides() below, so editing the map in chat — rewriting
// a piece's text, rewiring it into another pass, clearing its
// text, deleting the piece — changes what the robot actually
// runs on the very next pass. The *_GUIDE constants in this
// file are the built-in defaults: a piece whose text was
// never written into the document runs its default, and Reset
// in the map's JSON panel restores the extracted originals.
export const GUIDE_DEFAULTS: Record<string, string> = {
  "ins-slot": SLOT_GUIDE,
  "ins-sense": SENSE_GUIDE,
  "ins-charter": CAMERA_CHARTER,
  "ins-look": LOOK_GUIDE,
  "ins-tracking": TRACKING_GUIDE,
  "ins-tracker": TRACKER_GUIDE,
  "ins-targeting": TARGETING_GUIDE,
  "ins-next-step": NEXT_STEP_GUIDE,
  "ins-avatar": AVATAR_GUIDE,
  "ins-balance": BALANCE_GUIDE,
  "ins-show": SHOW_GUIDE,
  "ins-quick-intro": QUICK_INTRO_GUIDE,
  "ins-visual-answer": VISUAL_ANSWER_GUIDE,
  "ins-video": VIDEO_GUIDE,
  "ins-wallpaper": WALLPAPER_GUIDE,
  "ins-menu": MENU_GUIDE,
  "ins-dock": DOCK_GUIDE,
  "ins-library": LIBRARY_GUIDE,
  "ins-templates": TEMPLATE_GUIDE,
  "ins-terminal": TERMINAL_GUIDE,
  "tool-terminal": TERMINAL_FULL_GUIDE,
  "ins-chat": CHAT_GUIDE,
  ...Object.fromEntries(
    LIBRARY_CATALOG.map((a) => [`tool-${a.id}`, a.instructions]),
  ),
};

/** The wiring as the code composes it: which passes each
 *  instruction set is handed to (some only under a condition —
 *  the look guide on a look pass, the charter when the camera
 *  state rides along — but the wire is what lets it in at
 *  all). This is the extracted truth the seed map carries and
 *  the v1→v2 upgrade reconciles stored documents to; after
 *  that, the document's wires are the user's to change. */
export const GUIDE_WIRING: Record<string, string[]> = {
  "ins-slot": ["pass-place", "pass-draw"],
  "ins-sense": ["pass-place", "pass-draw"],
  "ins-charter": ["pass-place", "pass-draw", "pass-analyze-frame", "pass-analyze-section"],
  "ins-look": ["pass-place"],
  "ins-tracking": ["pass-place", "pass-draw", "pass-analyze-frame", "pass-analyze-section"],
  "ins-tracker": ["pass-place", "pass-draw", "pass-analyze-frame", "pass-analyze-section"],
  "ins-targeting": ["pass-place", "pass-draw", "pass-analyze-frame", "pass-analyze-section"],
  "ins-next-step": ["pass-draw", "pass-analyze-frame", "pass-analyze-section"],
  "ins-avatar": ["pass-place", "pass-draw", "pass-quick"],
  "ins-balance": ["pass-place"],
  "ins-show": ["pass-place"],
  "ins-quick-intro": ["pass-quick"],
  "ins-visual-answer": ["pass-place"],
  "ins-video": ["pass-place", "pass-draw"],
  "ins-wallpaper": ["pass-place", "pass-draw"],
  "ins-menu": ["pass-place", "pass-draw"],
  "ins-dock": ["pass-place", "pass-draw"],
  "ins-library": ["pass-place", "pass-draw"],
  "ins-templates": ["pass-place", "pass-draw"],
  "ins-terminal": ["pass-place", "pass-draw"],
  "ins-chat": ["pass-chat"],
};

export const GUIDE_WIRE_LABELS: Record<string, string> = {
  "ins-look->pass-place": "look pass",
  "ins-tracker->pass-place": "tracking lines",
};

/** Map documents saved before the map went live (version 1)
 *  drew some instruction wires where the code never composed
 *  the guide, and missed others where it did. Reconcile those
 *  wires to the true composition once, in memory, so making
 *  the wires real changes nothing about how the robot runs —
 *  the corrected document is what chat shows, and the user's
 *  next save persists it. Custom pieces are untouched. */
/** Pieces removed 2026-12-14 (the user's calls): the parked
 *  marker grid (if 3D object-holding returns it gets built in
 *  isolation on a new baseline, then merged), and the stale
 *  identifyItem / webSearch passes (nothing called them; live
 *  web lookup runs through placeOverlay and the ask passes).
 *  Stored documents still carry them; strip them — and every
 *  wire touching them — on read so the diagram, chat answers,
 *  and guide loading all agree they are gone. Persisted on
 *  the user's next save, like the v1 reconciliation below. */
const REMOVED_PIECES = new Set([
  "ins-grid",
  "sense-markers",
  "found-grid",
  "store-interfaces",
  "pass-identify",
  "pass-search",
]);

function stripRemovedPieces(map: RobotMapDoc): RobotMapDoc {
  return {
    ...map,
    version: 4,
    nodes: map.nodes
      .filter((n) => !REMOVED_PIECES.has(n.id))
      .map((n) =>
        n.id === "found-chatbar" && n.detail.includes("webSearch")
          ? { ...n, detail: n.detail.replace(", webSearch", "") }
          : n,
      ),
    edges: map.edges.filter(
      (e) => !REMOVED_PIECES.has(e.from) && !REMOVED_PIECES.has(e.to),
    ),
  };
}

/** Pieces added 2026-12-14 (the structured-templates first
 *  slice): the template catalog guide and the template library
 *  foundation. Stored documents predate them; add the pieces and
 *  their wires once, on read, so the catalog reaches the passes
 *  and the user can cut its wire in the diagram. Version 5 marks
 *  the addition done — deleting a piece after that sticks, like
 *  every other piece. Persisted on the user's next save. */
const TEMPLATE_PIECES = ["ins-templates", "found-templates"];

function addTemplatePieces(map: RobotMapDoc): RobotMapDoc {
  const nodes = [...map.nodes];
  const ids = new Set(nodes.map((n) => n.id));
  for (const id of TEMPLATE_PIECES) {
    if (ids.has(id)) continue;
    const seed = SEED_NODES.find((n) => n.id === id);
    if (!seed) continue;
    const sameKind = nodes.filter((n) => n.kind === seed.kind);
    nodes.push({
      ...seed,
      x: sameKind[0]?.x ?? 0,
      y: sameKind.reduce((max, n) => Math.max(max, n.y), -72) + 72,
    });
    ids.add(id);
  }
  const edges = [...map.edges];
  const have = new Set(edges.map((e) => `${e.from}->${e.to}`));
  for (const e of SEED_EDGES) {
    if (!TEMPLATE_PIECES.includes(e.from) && !TEMPLATE_PIECES.includes(e.to)) continue;
    if (!ids.has(e.from) || !ids.has(e.to)) continue;
    if (have.has(`${e.from}->${e.to}`)) continue;
    edges.push(e);
  }
  return { ...map, version: 5, nodes, edges };
}

/** Pieces added 2026-12-15 (the terminal capability wiring):
 *  the terminal instruction set + its full-instructions tool
 *  piece, the terminal-window foundation piece, and its
 *  registry table. Same once-per-document addition as the
 *  templates; version 6 marks it done. */
const TERMINAL_PIECES = [
  "ins-terminal",
  "tool-terminal",
  "found-terminal",
  "store-terminal",
];

function addTerminalPieces(map: RobotMapDoc): RobotMapDoc {
  const nodes = [...map.nodes];
  const ids = new Set(nodes.map((n) => n.id));
  for (const id of TERMINAL_PIECES) {
    if (ids.has(id)) continue;
    const seed = SEED_NODES.find((n) => n.id === id);
    if (!seed) continue;
    const sameKind = nodes.filter((n) => n.kind === seed.kind);
    nodes.push({
      ...seed,
      x: sameKind[0]?.x ?? 0,
      y: sameKind.reduce((max, n) => Math.max(max, n.y), -72) + 72,
    });
    ids.add(id);
  }
  const edges = [...map.edges];
  const have = new Set(edges.map((e) => `${e.from}->${e.to}`));
  for (const e of SEED_EDGES) {
    if (!TERMINAL_PIECES.includes(e.from) && !TERMINAL_PIECES.includes(e.to))
      continue;
    if (!ids.has(e.from) || !ids.has(e.to)) continue;
    if (have.has(`${e.from}->${e.to}`)) continue;
    edges.push(e);
  }
  return { ...map, version: 6, nodes, edges };
}

/** Audit fix (pre-open-source): the seed's pass set listed speakReply
 *  (TTS, no inference) and omitted saveCapture (vision inference), and
 *  storage omitted the approval_gate_state table. Version 7 replaces
 *  pass-speak with pass-save and adds store-approvals on read, once. */
const CAPTURE_PASS_PIECES = ["pass-save", "store-approvals"];

function addCapturePassAndApprovals(map: RobotMapDoc): RobotMapDoc {
  const withoutSpeakNode = map.nodes.filter((n) => n.id !== "pass-speak");
  const withoutSpeakEdges = map.edges.filter(
    (e) => e.from !== "pass-speak" && e.to !== "pass-speak",
  );
  const nodes = [...withoutSpeakNode];
  const ids = new Set(nodes.map((n) => n.id));
  for (const id of CAPTURE_PASS_PIECES) {
    if (ids.has(id)) continue;
    const seed = SEED_NODES.find((n) => n.id === id);
    if (!seed) continue;
    const sameKind = nodes.filter((n) => n.kind === seed.kind);
    nodes.push({
      ...seed,
      x: sameKind[0]?.x ?? 0,
      y: sameKind.reduce((max, n) => Math.max(max, n.y), -72) + 72,
    });
    ids.add(id);
  }
  const edges = [...withoutSpeakEdges];
  const have = new Set(edges.map((e) => `${e.from}->${e.to}`));
  for (const e of SEED_EDGES) {
    if (!CAPTURE_PASS_PIECES.includes(e.from) && !CAPTURE_PASS_PIECES.includes(e.to))
      continue;
    if (!ids.has(e.from) || !ids.has(e.to)) continue;
    if (have.has(`${e.from}->${e.to}`)) continue;
    edges.push(e);
  }
  return { ...map, version: 7, nodes, edges };
}

/** Cartridge explainer addition (2026-12-19, roadmap Phase 2 tidy):
 *  append the short CARTRIDGES paragraph to the ins-chat text when
 *  a stored document carries an older written text, so existing
 *  maps learn cartridges without clobbering edits. Pieces whose
 *  text was never written pick the paragraph up from the CHAT_GUIDE
 *  default instead; a deliberately cleared text stays cleared.
 *  Version 8 marks the addition done. */
function addCartridgeExplainer(map: RobotMapDoc): RobotMapDoc {
  return {
    ...map,
    version: 8,
    nodes: map.nodes.map((n) =>
      n.id === "ins-chat" &&
      typeof n.text === "string" &&
      n.text.trim() &&
      !n.text.includes("CARTRIDGES:")
        ? { ...n, text: `${n.text.trimEnd()}\n\n${CARTRIDGE_EXPLAINER}` }
        : n,
    ),
  };
}

/** Dock + OpenCode delegation update (2026-12-19, the dock proving
 *  slice): the cartridge explainer gained a dock sentence (pinned
 *  cartridges ride the orb dock; delegated builds land as them) and
 *  the terminal's delegation paragraph now hands OpenCode the
 *  `/build-cartridge` slash command. Targeted swaps only: a text
 *  keeps every user edit except the exact outdated sentence or
 *  paragraph, which is replaced with the current wording. Version 9
 *  marks it done. */
const OLD_CARTRIDGE_SHELF_SENTENCE =
  "Cartridges sit on their own shelf for now: they are not the dock yet (the dock still holds saved canvas windows and the library), and a cartridge has no backend process of its own yet.";
const OLD_DELEGATION_PARAGRAPH =
  "DELEGATED OVERLAY BUILDS: for a big or complex build ask (a full game, a multi-part tool, anything whose slots would be long), prefer delegating the authoring to the OpenCode agent over writing the slots yourself: open/write into its tab a task that gives a task id (e.g. build-3), the user's ask verbatim, and the instruction to read delegations/<task-id>/spec.md first if present, author slots.html / slots.css / slots.js under delegations/<task-id>/ following the interface-slots skill (which strictly confines it to that folder — it must not change app source, config, or anything outside delegations/<task-id>/), and touch DONE when finished. The server imports that delegation automatically when DONE lands during your terminal rounds and lands it as the slot edits — you only narrate. Small builds stay direct: author them yourself in the response as usual.";

function addDockAndDelegationTexts(map: RobotMapDoc): RobotMapDoc {
  const swap = (
    text: string | undefined,
    from: string,
    to: string,
  ): string | undefined =>
    typeof text === "string" && text.includes(from)
      ? text.replace(from, to)
      : text;
  return {
    ...map,
    version: 9,
    nodes: map.nodes.map((n) => {
      if (n.id === "ins-chat") {
        return {
          ...n,
          text: swap(n.text, OLD_CARTRIDGE_SHELF_SENTENCE, CARTRIDGE_DOCK_SENTENCE),
        };
      }
      if (n.id === "tool-terminal") {
        return {
          ...n,
          text: swap(n.text, OLD_DELEGATION_PARAGRAPH, DELEGATION_PARAGRAPH),
        };
      }
      return n;
    }),
  };
}

/** Menu-arrangement addition (2026-12-23, the UI Manager's first proof):
 *  the menu instruction set. Stored documents predate it; add the piece and
 *  its wires once on read, like the templates. Version 10 marks it done. */
const MENU_PIECES = ["ins-menu"];

function addMenuPieces(map: RobotMapDoc): RobotMapDoc {
  const nodes = [...map.nodes];
  const ids = new Set(nodes.map((n) => n.id));
  for (const id of MENU_PIECES) {
    if (ids.has(id)) continue;
    const seed = SEED_NODES.find((n) => n.id === id);
    if (!seed) continue;
    const sameKind = nodes.filter((n) => n.kind === seed.kind);
    nodes.push({
      ...seed,
      x: sameKind[0]?.x ?? 0,
      y: sameKind.reduce((max, n) => Math.max(max, n.y), -72) + 72,
    });
    ids.add(id);
  }
  const edges = [...map.edges];
  const have = new Set(edges.map((e) => `${e.from}->${e.to}`));
  for (const e of SEED_EDGES) {
    if (!MENU_PIECES.includes(e.from) && !MENU_PIECES.includes(e.to)) continue;
    if (!ids.has(e.from) || !ids.has(e.to)) continue;
    if (have.has(`${e.from}->${e.to}`)) continue;
    edges.push(e);
  }
  return { ...map, version: 10, nodes, edges };
}

/** UI Manager addition (2026-12-25, chip shell/registry audit): the menu/
 *  chip/shell arrangement tables plus the preview-shell and input-bar
 *  foundation pieces. Stored documents predate them; add the pieces and their
 *  wires once on read, like templates/terminal/menu. Version 11 marks it done. */
const UI_MANAGER_PIECES = [
  "store-menu",
  "store-chips",
  "store-shell",
  "found-preview",
  "found-inputbar",
];

function addUiManagerPieces(map: RobotMapDoc): RobotMapDoc {
  const nodes = [...map.nodes];
  const ids = new Set(nodes.map((n) => n.id));
  for (const id of UI_MANAGER_PIECES) {
    if (ids.has(id)) continue;
    const seed = SEED_NODES.find((n) => n.id === id);
    if (!seed) continue;
    const sameKind = nodes.filter((n) => n.kind === seed.kind);
    nodes.push({
      ...seed,
      x: sameKind[0]?.x ?? 0,
      y: sameKind.reduce((max, n) => Math.max(max, n.y), -72) + 72,
    });
    ids.add(id);
  }
  const edges = [...map.edges];
  const have = new Set(edges.map((e) => `${e.from}->${e.to}`));
  for (const e of SEED_EDGES) {
    if (!UI_MANAGER_PIECES.includes(e.from) && !UI_MANAGER_PIECES.includes(e.to))
      continue;
    // Only add the UI pieces' own wires when the other end already exists in
    // a stored document that predates the new pieces.
    if (!ids.has(e.from) || !ids.has(e.to)) continue;
    if (have.has(`${e.from}->${e.to}`)) continue;
    edges.push(e);
    have.add(`${e.from}->${e.to}`);
  }
  return { ...map, version: 11, nodes, edges };
}

/** Old built-in Menu guide sentence (v10 seed, before the natural-phrase and
 *  complete-tab-order contract) vs the current one. Stored maps carry their
 *  own text copy, so an upgrade must replace the outdated default without
 *  discarding user edits around it. Version 12 marks it done. */
export const LEGACY_MENU_ORDER_SENTENCE =
  "When the user asks to reorder, group, or tidy the menu ('move the tracker to the top', 'put transcript first'), return the `menu` order: { tabs: { <group>: [controlId, ...] } } naming only the groups you change, ids in the order they asked for; ids you leave out keep their place after the named ones.";
export const CURRENT_MENU_ORDER_SENTENCE =
  "The sheet's groups are its four tabs — controls, camera, windows, settings — and people call the controls 'toggles', 'buttons', 'switches', 'items', or 'rows': a phrase like 'move the toggles up/down in each category' means reorder the registry control ids inside each named tab (e.g. tabs: { controls: [...], camera: [...] }). When the user asks to reorder, group, or tidy the menu ('move the tracker to the top', 'put transcript first', 'move the toggles up/down in each category'), return the `menu` order: { tabs: { <group>: [controlId, ...] } }. For EVERY group you touch, return that group's COMPLETE list of control ids in the final order — copy the current stored order, move the requested ids, and include every id in that tab; never return a partial list or only the moved ids. (The server places named ids first and leaves any ids you leave out in their current stored relative order, so a partial list moves only the named toggle, not the whole category.) Leave groups you did not touch out entirely — unnamed groups keep their stored order.";

function refreshMenuGuideText(map: RobotMapDoc): RobotMapDoc {
  return {
    ...map,
    version: 12,
    nodes: map.nodes.map((n) =>
      n.id === "ins-menu" &&
      typeof n.text === "string" &&
      n.text.includes(LEGACY_MENU_ORDER_SENTENCE)
        ? {
            ...n,
            text: n.text.replace(
              LEGACY_MENU_ORDER_SENTENCE,
              CURRENT_MENU_ORDER_SENTENCE,
            ),
          }
        : n,
    ),
  };
}

export function upgradeMapDoc(map: RobotMapDoc): RobotMapDoc {
  if (map.version >= 12) return map;
  return refreshMenuGuideText(
    map.version >= 11 ? map : addUiManagerPieces(addMenuPieces(upgradeToV9(map))),
  );
}

/** The pre-v10 chain, unchanged: reconciles any stored document to
 *  version 9. */
function upgradeToV9(map: RobotMapDoc): RobotMapDoc {
  if (map.version >= 9) return map;
  return addDockAndDelegationTexts(upgradeToV8(map));
}

/** The pre-v9 chain, unchanged: reconciles any stored document to
 *  version 8. upgradeMapDoc runs the v9 text update on its result. */
function upgradeToV8(map: RobotMapDoc): RobotMapDoc {
  if (map.version >= 8) return map;
  if (map.version >= 7) return addCartridgeExplainer(map);
  if (map.version >= 6)
    return addCartridgeExplainer(addCapturePassAndApprovals(map));
  if (map.version >= 5)
    return addCartridgeExplainer(
      addCapturePassAndApprovals(addTerminalPieces(map)),
    );
  if (map.version >= 4)
    return addCartridgeExplainer(
      addCapturePassAndApprovals(
        addTerminalPieces(addTemplatePieces(map)),
      ),
    );
  if (map.version >= 2)
    return addCartridgeExplainer(
      addCapturePassAndApprovals(
        addTerminalPieces(addTemplatePieces(stripRemovedPieces(map))),
      ),
    );
  const passIds = new Set(
    map.nodes.filter((n) => n.kind === "pass").map((n) => n.id),
  );
  const kept = map.edges.filter(
    (e) => !(e.from in GUIDE_WIRING && passIds.has(e.to)),
  );
  const nodeIds = new Set(map.nodes.map((n) => n.id));
  const edges = [...kept];
  for (const [guideId, passes] of Object.entries(GUIDE_WIRING)) {
    if (!nodeIds.has(guideId)) continue;
    for (const passId of passes) {
      if (!nodeIds.has(passId)) continue;
      const label = GUIDE_WIRE_LABELS[`${guideId}->${passId}`];
      edges.push(
        label ? { from: guideId, to: passId, label } : { from: guideId, to: passId },
      );
    }
  }
  return addCartridgeExplainer(
    addCapturePassAndApprovals(
      addTerminalPieces(
        addTemplatePieces(stripRemovedPieces({ ...map, version: 2, edges })),
      ),
    ),
  );
}

/** Fill in the built-in default text on pieces whose text was
 *  never written into the document, so the map editor (and the
 *  JSON underneath) shows the actual instruction set the robot
 *  runs — editing it there is editing the real thing. A piece
 *  whose text was deliberately cleared stays cleared. */
export function hydrateMapTexts(map: RobotMapDoc): RobotMapDoc {
  return {
    ...map,
    nodes: map.nodes.map((n) => {
      if (n.text !== undefined) return n;
      const fallback = GUIDE_DEFAULTS[n.id];
      return fallback ? { ...n, text: fallback } : n;
    }),
  };
}

/** One pass's view of the instruction ledger, read from the
 *  stored map document. */
export interface GuideSet {
  /** A piece's effective instruction text: the document's
   *  text when written, the built-in default when never
   *  written, null when the piece is gone or its text was
   *  cleared (switched off). */
  text(nodeId: string): string | null;
  /** Whether the map wires this instruction set into this pass. */
  wired(passId: string, guideId: string): boolean;
  /** The guide as prompt lines for a pass that composes it in
   *  code: present only while the wire exists and the text is
   *  not cleared — cutting the wire takes the guide out of
   *  the pass. */
  line(passId: string, guideId: string): string[];
  /** Instruction pieces wired into this pass that the code
   *  does not compose there — a guide rewired somewhere new,
   *  or a brand-new instruction piece the user added — appended
   *  to the pass's prompt. `composedIds` names the guides the
   *  pass already handles (conditionally or not), so they are
   *  never doubled. */
  extras(passId: string, composedIds: string[]): string[];
}

export function guideSetFromMap(
  map: RobotMapDoc,
  runtime?: Ctx["runtime"],
): GuideSet {
  const byId = new Map(map.nodes.map((n) => [n.id, n]));
  const wires = new Set(map.edges.map((e) => `${e.from}->${e.to}`));
  const text = (nodeId: string): string | null => {
    const node = byId.get(nodeId);
    if (!node) return null;
    const raw =
      node.text !== undefined
        ? node.text.trim()
          ? node.text
          : null
        : (GUIDE_DEFAULTS[nodeId] ?? null);
    if (!raw || nodeId !== "ins-chat" || !runtime) return raw;
    // Harness-aware wording (see `server/src/seam.ts`): standalone
    // gets the standalone-server platform paragraph and the
    // configured TTS voice; with no runtime description (a Space
    // ctx) the guide's own Space wording stands, so the prompt
    // stays one-to-one across harnesses.
    return raw
      .replace(/^WHAT THE PLATFORM IS:.*$/m, runtime.platformParagraph)
      .replace("your own default voice", runtime.voice);
  };
  const wired = (passId: string, guideId: string) =>
    wires.has(`${guideId}->${passId}`);
  return {
    text,
    wired,
    line: (passId, guideId) => {
      if (!wired(passId, guideId)) return [];
      const t = text(guideId);
      return t ? [t] : [];
    },
    extras: (passId, composedIds) => {
      const composed = new Set(composedIds);
      const out: string[] = [];
      for (const node of map.nodes) {
        if (node.kind !== "instruction" || composed.has(node.id)) continue;
        if (!wired(passId, node.id)) continue;
        const t = text(node.id);
        if (t) out.push(t);
      }
      return out;
    },
  };
}

/** Load the instruction ledger for a pass: the user's stored map
 *  document when there is one (his edits are what runs), else
 *  the extracted seed in memory — running a pass never seeds
 *  or writes anything by itself. */
export async function loadGuides(ctx: Ctx): Promise<GuideSet> {
  const stored = await readRobotMap(ctx);
  return guideSetFromMap(
    stored.map ?? upgradeMapDoc(robotMapSchema.parse(buildSeedMap())),
    ctx.runtime,
  );
}

export const mapActions = {
  getMap: defineAction({
    description:
      "Returns the wiring-map document stored for chat mode (nodes, edges, positions, and each instruction piece's actual guide text) with its save version and last-updated time, or null when no map has been loaded into the app yet.",
    request: z.object({}),
    response: robotMapResponse,
    async handler(ctx): Promise<RobotMapResponse> {
      return readRobotMap(ctx);
    },
  }),

  seedMap: defineAction({
    description:
      "Loads the extracted Interface Robot wiring map (instruction sets, brain passes, senses, tools, foundation, storage, and their connections) into chat mode — only when no map is stored yet; never overwrites edits.",
    request: z.object({}),
    response: robotMapResponse,
    async handler(ctx): Promise<RobotMapResponse> {
      const current = await readRobotMap(ctx);
      if (current.map) return current;
      return writeRobotMap(ctx, robotMapSchema.parse(buildSeedMap()), 0);
    },
  }),

  saveMap: defineAction({
    description:
      "Saves an edited wiring-map document from chat mode after validating it: unique node ids, every edge endpoint exists, size caps. Diagram edits and raw JSON edits both land through here — and they are LIVE: instruction pieces carry the robot's actual guide text and their wires decide which brain passes receive them, so saving an edit changes what the robot runs on the next pass. Pass baseVersion (the version getMap returned when the document was loaded) to guard against overwriting edits another tab or device saved first: a stale baseVersion is rejected with nothing written.",
    request: z.object({
      map: robotMapSchema,
      baseVersion: z.number().int().min(0).optional(),
    }),
    response: robotMapResponse,
    async handler(ctx, args): Promise<RobotMapResponse> {
      return writeRobotMap(ctx, args.map, args.baseVersion);
    },
  }),

  resetMap: defineAction({
    description:
      "Replaces the stored wiring map with the originally extracted Interface Robot map — original instruction texts and wiring included — discarding edits. Only on the user's explicit reset in chat mode.",
    request: z.object({}),
    response: robotMapResponse,
    async handler(ctx): Promise<RobotMapResponse> {
      return writeRobotMap(ctx, robotMapSchema.parse(buildSeedMap()));
    },
  }),
};
