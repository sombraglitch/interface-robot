// The persistent overlay-widget ledger: a small table of floating widgets
// that live above the canvas creation and the captures/history modals,
// separate from canvas_state / canvas_tabs so they survive canvas
// replacement, a hidden canvas, open modals, and a reload until
// explicitly hidden or removed.
//
// Slice 1: table, schema, list/save/hide/remove actions with caps and
// server-side capability-id validation against the deterministic registry.
// Slice 3: deterministic widget index/search for Robot awareness, the
// compact current-widgets prompt lines, and instructed-pass widget ops
// (create/update/hide/remove by existing id) applied server-side.
// There is no avatar index yet.

import { defineAction, z, type Ctx } from "../sdk-shim";
import { asc, eq } from "drizzle-orm";
import * as schema from "../schema";
import { SLOT_CAPS, okResponse, slotEditResult } from "./shared";
import {
  isOverlayWidgetCapabilityId,
  OVERLAY_WIDGET_CAPABILITY_IDS,
} from "../../../client/src/overlay-widget-registry";
import {
  compactOverlayWidgets,
  findNamedOverlayWidget,
} from "../../../client/src/overlay-widget-index";
import { isUserOnlyCapabilityId } from "../../../client/src/capability-catalog";
import {
  userOnlyCapabilityIdsInSlots,
  userOnlyStagePlacementGuide,
} from "./capability-guard";
import { cssHostTargets } from "../../../client/src/css-scope";

/** At most this many overlay widgets may exist at once (mirrors the
 *  30-placement cap the capability placement ledger uses). */
export const MAX_OVERLAY_WIDGETS = 30;

/** Serialized JSON envelope cap for a widget's slots: twice the sum of
 *  SLOT_CAPS so JSON string escaping never rejects a widget whose slots
 *  all fit SLOT_CAPS (same reasoning as DOCK_SLOTS_JSON_MAX). */
export const OVERLAY_WIDGET_SLOTS_JSON_MAX =
  (SLOT_CAPS.html + SLOT_CAPS.css + SLOT_CAPS.js) * 2;

const WIDGET_COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;
const DEFAULT_WIDGET_COLOR = "#3dff73";
const DEFAULT_WIDGET_X = 20;
const DEFAULT_WIDGET_Y = 40;
const DEFAULT_WIDGET_SIZE = 44;

const clampPercent = (n: number): number =>
  Math.round(Math.min(100, Math.max(0, n)) * 10) / 10;

const clampSize = (n: number): number =>
  Math.min(80, Math.max(24, Math.round(n)));

const cleanColor = (value: string | undefined): string =>
  typeof value === "string" && WIDGET_COLOR_RE.test(value)
    ? value.toLowerCase()
    : DEFAULT_WIDGET_COLOR;

export const overlayWidgetSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  capabilityId: z.string().nullable(),
  slotsJson: z.string(),
  x: z.number(),
  y: z.number(),
  size: z.number().int(),
  color: z.string(),
  label: z.string(),
  hidden: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const overlayWidgetsResponse = z.object({
  widgets: z.array(overlayWidgetSchema),
});

/** Request body for creating/updating one widget (the action, and the
 *  create/update ops below share this shape). */
export const overlayWidgetSaveSchema = z.object({
  id: z.number().int().positive().optional(),
  name: z.string().trim().min(1).max(80),
  // Omitted/null = general-purpose widget (game/timer/notes…); a
  // non-empty id is validated against the deterministic registry.
  capabilityId: z.string().trim().max(80).nullable().optional(),
  slotsJson: z.string().min(2).max(OVERLAY_WIDGET_SLOTS_JSON_MAX),
  x: z.number().finite().optional(),
  y: z.number().finite().optional(),
  size: z.number().finite().optional(),
  color: z.string().max(32).optional(),
  label: z.string().max(80).optional(),
});

/** Granular per-slot edit for an update op: replace one slot only, or patch
 *  an exact snippet inside one slot, preserving the other slots. Same shape
 *  as the canvas slot edits ({ mode: "keep" | "replace" | "patch", code, find }). */
export const overlayWidgetSlotsEditSchema = z.object({
  html: slotEditResult.optional(),
  css: slotEditResult.optional(),
  js: slotEditResult.optional(),
});
export type OverlayWidgetSlotsEdit = z.input<
  typeof overlayWidgetSlotsEditSchema
>;

/** One Robot-returned widget op. `create` needs name/slotsJson (capabilityId
 *  optional: general-purpose widgets have none); `update` needs id (omitted
 *  fields are preserved; `slots` may replace one slot or patch an exact snippet
 *  instead of sending whole `slotsJson`); `hide` needs id (hidden defaults
 *  true); `remove` needs id. */
export const overlayWidgetOpSchema = z.object({
  op: z.enum(["create", "update", "hide", "remove"]),
  id: z.number().int().positive().optional(),
  name: z.string().trim().min(1).max(80).optional(),
  capabilityId: z.string().trim().max(80).nullable().optional(),
  slotsJson: z.string().min(2).max(OVERLAY_WIDGET_SLOTS_JSON_MAX).optional(),
  slots: overlayWidgetSlotsEditSchema.optional(),
  x: z.number().finite().optional(),
  y: z.number().finite().optional(),
  size: z.number().finite().optional(),
  color: z.string().max(32).optional(),
  label: z.string().max(80).optional(),
  hidden: z.boolean().optional(),
});

export type OverlayWidgetOp = z.infer<typeof overlayWidgetOpSchema>;
export const overlayWidgetOrder = z.array(overlayWidgetOpSchema).max(10);

/** What actually happened, per op, reported back in the pass response. */
export const appliedOverlayWidgetOpSchema = z.object({
  op: z.enum(["create", "update", "hide", "remove"]),
  id: z.number().int(),
  ok: z.boolean(),
  error: z.string().optional(),
});
export type AppliedOverlayWidgetOp = z.infer<
  typeof appliedOverlayWidgetOpSchema
>;

/** Validate a widget's slots JSON exactly like a saved dock window:
 *  { html, css, js } all strings under SLOT_CAPS, not all empty. */
export function assertOverlayWidgetSlots(slotsJson: string): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(slotsJson);
  } catch {
    throw new Error(
      "That widget's data isn't valid JSON — nothing was saved.",
    );
  }
  const slots = parsed as
    | { html?: unknown; css?: unknown; js?: unknown }
    | null;
  if (
    !slots ||
    typeof slots !== "object" ||
    typeof slots.html !== "string" ||
    typeof slots.css !== "string" ||
    typeof slots.js !== "string"
  ) {
    throw new Error(
      "That widget's data isn't a { html, css, js } snapshot — nothing was saved.",
    );
  }
  if (
    slots.html.length > SLOT_CAPS.html ||
    slots.css.length > SLOT_CAPS.css ||
    slots.js.length > SLOT_CAPS.js
  ) {
    throw new Error(
      "That overlay widget is too big — its slots exceed the slot caps.",
    );
  }
  if (!slots.html && !slots.css && !slots.js) {
    throw new Error("An overlay widget needs at least one non-empty slot.");
  }
  const userOnlyIds = userOnlyCapabilityIdsInSlots({
    html: slots.html,
    js: slots.js,
  });
  if (userOnlyIds.length > 0) {
    throw new Error(
      `User-only capability control(s) ${userOnlyIds.join(", ")} cannot be placed in overlay widget HTML/JS — use a stage placement (capabilityPlacements surface:'stage') instead; nothing was saved.`,
    );
  }
  const hostCssTargets = cssHostTargets(slots.css);
  if (hostCssTargets.length > 0) {
    throw new Error(
      `Overlay widget CSS may not target host UI or global roots (${hostCssTargets.join(", ")}) — keep selectors scoped to the widget root; nothing was saved.`,
    );
  }
}

/** Server-side validation against the deterministic registry: the
 *  capability id must be a registered descriptor id or a non-stage menu
 *  control id (client/src/overlay-widget-registry.ts). Throws the
 *  honest error the caller sees when it isn't. */
export function assertOverlayWidgetCapabilityId(capabilityId: string): void {
  // A general-purpose widget (game, timer, notes…) has NO capability id;
  // empty/null is honest and allowed. A present id must be registered.
  if (!capabilityId) return;
  if (isUserOnlyCapabilityId(capabilityId)) {
    throw new Error(
      `Capability "${capabilityId}" is user-only and can only be invoked from the host stage placement (capabilityPlacements surface:'stage') — an overlay widget cannot control it.`,
    );
  }
  if (!isOverlayWidgetCapabilityId(capabilityId)) {
    throw new Error(
      `Unknown capability "${capabilityId}" for an overlay widget — it must be a registered capability id (${OVERLAY_WIDGET_CAPABILITY_IDS.length} registered ids, e.g. panels.show, captures.open, terminal.show).`,
    );
  }
}

export type WidgetRow = typeof schema.overlayWidgets.$inferSelect;

function toWidget(row: WidgetRow) {
  return {
    id: row.id,
    name: row.name,
    capabilityId: row.capabilityId ? row.capabilityId : null,
    slotsJson: row.slotsJson,
    x: row.x,
    y: row.y,
    size: row.size,
    color: row.color,
    label: row.label,
    hidden: row.hidden,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function allWidgetRows(ctx: Ctx): Promise<WidgetRow[]> {
  const db = ctx.db<typeof schema>();
  return await db
    .select()
    .from(schema.overlayWidgets)
    .orderBy(asc(schema.overlayWidgets.id));
}

async function requireWidget(ctx: Ctx, id: number): Promise<WidgetRow> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.overlayWidgets)
    .where(eq(schema.overlayWidgets.id, id))
    .limit(1);
  const row = rows[0];
  if (!row) {
    throw new Error(`No overlay widget with id ${id} — nothing was changed.`);
  }
  return row;
}

function assertUniqueWidgetName(
  rows: readonly WidgetRow[],
  name: string,
  exceptId?: number,
): void {
  const lower = name.trim().toLowerCase();
  const clash = rows.find(
    (w) => w.id !== exceptId && w.name.trim().toLowerCase() === lower,
  );
  if (clash) {
    throw new Error(
      `An overlay widget named "${name.trim()}" already exists (id ${clash.id}) — update that widget by id instead of creating a duplicate.`,
    );
  }
}

/** The shared create/update row writer behind both the `saveOverlayWidget`
 *  action and the Robot's `overlayWidgetOps` (so validation, clamps, and
 *  preserved-omitted-field rules cannot drift between the two paths). */
export async function saveOverlayWidgetRow(
  ctx: Ctx,
  args: z.infer<typeof overlayWidgetSaveSchema>,
) {
  const requestedCapability =
    args.capabilityId !== undefined && args.capabilityId !== null
      ? args.capabilityId.trim()
      : undefined;
  if (requestedCapability) {
    assertOverlayWidgetCapabilityId(requestedCapability);
  }
  assertOverlayWidgetSlots(args.slotsJson);
  const db = ctx.db<typeof schema>();
  const rows = await allWidgetRows(ctx);
  const now = new Date();

  if (args.id !== undefined) {
    const existing = rows.find((r) => r.id === args.id);
    if (!existing) {
      throw new Error(
        `No overlay widget with id ${args.id} — nothing was changed.`,
      );
    }
    assertUniqueWidgetName(rows, args.name, args.id);
    await db
      .update(schema.overlayWidgets)
      .set({
        name: args.name,
        capabilityId:
          requestedCapability !== undefined
            ? requestedCapability
            : existing.capabilityId,
        slotsJson: args.slotsJson,
        x: args.x !== undefined ? clampPercent(args.x) : existing.x,
        y: args.y !== undefined ? clampPercent(args.y) : existing.y,
        size: args.size !== undefined ? clampSize(args.size) : existing.size,
        color:
          args.color !== undefined ? cleanColor(args.color) : existing.color,
        label:
          args.label !== undefined
            ? args.label.trim().slice(0, 80)
            : existing.label,
        updatedAt: now,
      })
      .where(eq(schema.overlayWidgets.id, args.id));
    return toWidget(await requireWidget(ctx, args.id));
  }

  assertUniqueWidgetName(rows, args.name);
  if (rows.length >= MAX_OVERLAY_WIDGETS) {
    throw new Error(
      `Overlay widget limit reached (${MAX_OVERLAY_WIDGETS}) — remove or reuse a widget before adding another.`,
    );
  }
  const inserted = await db
    .insert(schema.overlayWidgets)
    .values({
      name: args.name,
      capabilityId: requestedCapability ?? "",
      slotsJson: args.slotsJson,
      x: args.x !== undefined ? clampPercent(args.x) : DEFAULT_WIDGET_X,
      y: args.y !== undefined ? clampPercent(args.y) : DEFAULT_WIDGET_Y,
      size: args.size !== undefined ? clampSize(args.size) : DEFAULT_WIDGET_SIZE,
      color: cleanColor(args.color),
      label: args.label !== undefined ? args.label.trim().slice(0, 80) : "",
      hidden: false,
      createdAt: now,
      updatedAt: now,
    })
    .returning({ id: schema.overlayWidgets.id });
  const row = inserted[0];
  if (!row) {
    throw new Error("Could not save that overlay widget. Try again.");
  }
  return toWidget(await requireWidget(ctx, row.id));
}

export async function hideOverlayWidgetRow(
  ctx: Ctx,
  args: { id: number; hidden: boolean },
) {
  await requireWidget(ctx, args.id);
  const db = ctx.db<typeof schema>();
  await db
    .update(schema.overlayWidgets)
    .set({ hidden: args.hidden, updatedAt: new Date() })
    .where(eq(schema.overlayWidgets.id, args.id));
  return toWidget(await requireWidget(ctx, args.id));
}

/** Every widget row, oldest first (id ascending). */
export async function loadOverlayWidgets(ctx: Ctx): Promise<WidgetRow[]> {
  return await allWidgetRows(ctx);
}

/** Char cap for serialized widget slots injected into Robot passes. Widgets
 *  under the cap get their exact current slotsJson inline (deterministic:
 *  named/relevant widgets first, then id ascending) so the Robot never has
 *  to guess a patch snippet. */
export const OVERLAY_WIDGET_SLOTS_PROMPT_CAP = 12_000;

/** Existing widgets named in an instruction: case-insensitive substring of
 *  the widget's name, label, or capabilityId, or the phrase "widget <id>" /
 *  "widget #<id>". Deterministic, id-ascending. Used to prioritize relevant
 *  slots in the prompt and to guard against canvas duplicates. */
export function widgetsNamedInInstruction(
  instruction: string | null | undefined,
  widgets: readonly WidgetRow[],
): WidgetRow[] {
  if (!instruction) return [];
  const text = instruction.toLowerCase();
  return [...widgets]
    .sort((a, b) => a.id - b.id)
    .filter((w) => {
      const name = w.name.trim().toLowerCase();
      const label = w.label.trim().toLowerCase();
      const cap = (w.capabilityId ?? "").trim().toLowerCase();
      if (name && text.includes(name)) return true;
      if (label && text.includes(label)) return true;
      if (cap && text.includes(cap)) return true;
      if (new RegExp(`\\bwidget\\s*#?\\s*${w.id}\\b`).test(text)) return true;
      return false;
    });
}

/** Note attached to slotNotes when the canvas-duplicate guard drops edits. */
export function canvasDuplicateGuardNote(named: readonly WidgetRow[]): string {
  const names = named.map((w) => `"${w.name}" (id ${w.id})`).join(", ");
  return `Dropped canvas slot edits: the request names existing overlay widget ${names} but the reply carried canvas slot edits with no widget op. Update the widget row by id instead of creating a canvas duplicate.`;
}

/** Make the Robot's narration/voice honest about overlayWidgetOps results:
 *  all ok = unchanged; any failed with none applied = replace the false
 *  success claim with an honest nothing-changed line; partial = qualify the
 *  reply with the failures. Voice is corrected only when the model wrote one
 *  (an empty voice slot stays silent). */
export function reconcileWidgetOpsReply(
  ops: readonly AppliedOverlayWidgetOp[] | null,
  narration: string,
  voice: string,
): { narration: string; voice: string } {
  if (!ops || ops.length === 0 || ops.every((o) => o.ok)) {
    return { narration, voice };
  }
  const failed = ops.filter((o) => !o.ok);
  const succeeded = ops.filter((o) => o.ok);
  const detail = failed
    .map((o) => o.error || `widget op '${o.op}' on id ${o.id} failed`)
    .join("; ")
    .slice(0, 400);
  if (succeeded.length === 0) {
    const honest = `I couldn't change the widget — nothing changed. (${detail})`;
    return { narration: honest, voice: voice ? honest : voice };
  }
  const honest = `Note: some widget changes didn't apply: ${detail}`;
  return {
    narration: `${narration} ${honest}`,
    voice: voice ? `${voice} ${honest}` : voice,
  };
}

/** The Robot's compact awareness line + the canvas-vs-widget guide. */
export const OVERLAY_WIDGET_OPS_GUIDE =
  "OVERLAY WIDGETS vs CANVAS CREATION: the canvas creation (the HTML/CSS/JS slots above, stored in canvas_state/canvas_tabs) and the overlay widgets (rows in the separate overlay_widgets ledger) are different things. Overlay widgets are persistent floating widgets that render above the canvas AND above the Saved captures / Asked-regions history modals until hidden or removed. When the user asks to create a widget — 'create a widget', 'create a game widget', 'make a timer widget' — author freeform HTML/CSS/JS into a NEW overlay_widgets row (op 'create'), NEVER the canvas slots. A general-purpose widget (game, timer, notes, etc.) needs NO capabilityId: omit it or send null; it is plain authored HTML/CSS/JS. Only a capability widget presents a registered capability id, and then capabilityId is validated server-side against the deterministic registry (registered descriptor ids plus non-stage menu control ids). When the user asks to edit, resize, recolor, rewrite the buttons in, hide, or remove an EXISTING overlay widget — naming it by name, id, label, or capability id — return overlayWidgetOps for THAT row using its existing id (update/hide/remove also resolve an exact widget name): op 'update' with only the fields to change (name, capabilityId, slotsJson, slots, x, y, size, color, label); every omitted field is preserved. `color` ONLY sets the widget's chrome/title-bar border and drag-handle accent — it NEVER changes the authored content (the body, buttons, text, colors, a game, layout). Default to changing the BODY/CONTENT: for a loose style ask ('change it blue', 'make it blue', 'change the toggle button blue') return a `slots` patch/replace (or full slotsJson) that changes the authored HTML/CSS/JS, NOT the ledger `color`; use `color` only when the user explicitly names the handle, frame, or chrome. For ANY content/body/button/game/text/layout change, return op 'update' with granular `slots`: { html?: {mode:'keep'|'replace'|'patch', code?, find?}, css?: …, js?: … } — replace one slot only or patch an exact snippet inside one slot, using the exact current slotsJson from CURRENT OVERLAY WIDGET CODE below; never guess a `find` snippet. Other slots and omitted fields are preserved; a stale or ambiguous patch fails the update with an error note and changes nothing (it never silently rewrites the whole widget). That updates the overlay_widgets row by id. NEVER rebuild an existing widget as a canvas creation (do NOT edit the canvas slots for it) and NEVER create a duplicate widget or a duplicate canvas piece for it; canvas slot edits returned for an existing-widget edit without widget ops are dropped. Only use op 'create' when the user asks for a brand-new overlay widget and no existing widget matches (names must be unique). size is the whole widget frame/content scale input: 24-80 with 44 = 1x (bigger number = bigger widget and content; the drag handle stays a fixed usable size). Ops: { op: 'create', name, capabilityId?, slotsJson, x?, y?, size?, color?, label? } | { op: 'update', id, name?, capabilityId?, slotsJson?, slots?, x?, y?, size?, color?, label? } | { op: 'hide', id, hidden? } | { op: 'remove', id }. slotsJson is JSON {\"html\":\"…\",\"css\":\"…\",\"js\":\"…\"} within the slot caps (HTML 36k / CSS 24k / JS 48k). Automatic and intro-only passes cannot change widgets. " +
  userOnlyStagePlacementGuide();

export function overlayWidgetLines(
  widgets: readonly WidgetRow[],
  instruction?: string | null,
): string[] {
  const compact = compactOverlayWidgets(widgets);
  const lines = [
    `CURRENT OVERLAY WIDGETS (persistent floating widgets, separate from the canvas creation) — compact JSON [{id,name,label,capabilityId,x,y,size,hidden}]: ${JSON.stringify(compact)}`,
    OVERLAY_WIDGET_OPS_GUIDE,
  ];
  if (widgets.length === 0) return lines;

  // Exact current slotsJson under a safe prompt cap: named/relevant widgets
  // first, then id ascending; never partial JSON.
  const named = widgetsNamedInInstruction(instruction, widgets);
  const namedIds = new Set(named.map((w) => w.id));
  const ordered = [...widgets].sort(
    (a, b) =>
      Number(!namedIds.has(a.id)) - Number(!namedIds.has(b.id)) || a.id - b.id,
  );
  const details: string[] = [];
  const omitted: number[] = [];
  let used = 0;
  for (const w of ordered) {
    if (used + w.slotsJson.length <= OVERLAY_WIDGET_SLOTS_PROMPT_CAP) {
      used += w.slotsJson.length;
      details.push(
        `- widget id ${w.id} · name "${w.name}" · label "${w.label}" · capabilityId ${w.capabilityId || "null"} · color ${w.color} (chrome/handle accent only) · slotsJson: ${w.slotsJson}`,
      );
    } else {
      omitted.push(w.id);
    }
  }
  lines.push(
    `CURRENT OVERLAY WIDGET CODE (exact current slotsJson under the ${OVERLAY_WIDGET_SLOTS_PROMPT_CAP}-char prompt cap — use these exact snippets for 'slots' patches, never guess a 'find'):`,
  );
  lines.push(...details);
  if (omitted.length > 0) {
    lines.push(
      `- widget id(s) ${omitted.join(", ")} · slotsJson omitted (prompt cap) — do not guess a patch 'find'; avoid granular patches for these widgets.`,
    );
  }
  return lines;
}

/** Apply granular slot edits to a widget's stored slots JSON: keep (no
 *  change), replace one slot only, or patch an exact snippet inside one
 *  slot. Other slots and all widget fields are preserved. A stale patch
 *  (snippet not found) or ambiguous patch (snippet appears more than once)
 *  throws an honest error naming the slot and changes nothing — it never
 *  falls back to a whole rewrite. */
export function applyWidgetSlotEdits(
  slotsJson: string,
  edits: OverlayWidgetSlotsEdit,
): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(slotsJson);
  } catch {
    throw new Error(
      "That widget's stored slots aren't valid JSON — nothing was changed.",
    );
  }
  const stored = parsed as
    | { html?: unknown; css?: unknown; js?: unknown }
    | null;
  if (
    !stored ||
    typeof stored !== "object" ||
    typeof stored.html !== "string" ||
    typeof stored.css !== "string" ||
    typeof stored.js !== "string"
  ) {
    throw new Error(
      "That widget's stored slots aren't a { html, css, js } snapshot — nothing was changed.",
    );
  }
  const next = { html: stored.html, css: stored.css, js: stored.js };
  for (const key of ["html", "css", "js"] as const) {
    const edit = edits[key];
    if (!edit || edit.mode === "keep") continue;
    if (edit.mode === "replace") {
      next[key] = edit.code ?? "";
      continue;
    }
    const find = edit.find ?? "";
    if (!find) {
      throw new Error(
        `overlay widget slot "${key}" patch needs a non-empty find snippet — nothing was changed.`,
      );
    }
    const first = next[key].indexOf(find);
    if (first < 0) {
      throw new Error(
        `overlay widget slot "${key}" patch did not match: snippet not found (stale patch) — nothing was changed.`,
      );
    }
    if (next[key].indexOf(find, first + find.length) >= 0) {
      throw new Error(
        `overlay widget slot "${key}" patch is ambiguous: snippet matches more than once — nothing was changed.`,
      );
    }
    next[key] =
      next[key].slice(0, first) + edit.code + next[key].slice(first + find.length);
  }
  const out = JSON.stringify(next);
  assertOverlayWidgetSlots(out);
  return out;
}

/** Resolve an op's target widget: an explicit id wins; otherwise an exact
 *  name (deterministic index: exact name -> label -> capabilityId, lowest
 *  id on ties). Never creates a new widget. */
async function resolveWidgetOpId(
  ctx: Ctx,
  op: { op: string; id?: number; name?: string },
): Promise<number> {
  if (op.id !== undefined) return op.id;
  if (op.name) {
    const rows = await allWidgetRows(ctx);
    const hit = findNamedOverlayWidget(rows, op.name);
    if (hit) return hit.id;
  }
  throw new Error(
    `overlay widget op '${op.op}' needs an existing id or an exact widget name — nothing was changed.`,
  );
}

/** Apply Robot-returned widget ops server-side, one by one. Every op is
 *  validated (registry id, slot caps, existing id, unique name, the
 *  30-widget cap) and reported in the result; one bad op never aborts
 *  the others and never creates a duplicate or canvas edit. Returns null
 *  when there was nothing to do. */
export async function applyOverlayWidgetOps(
  ctx: Ctx,
  ops: readonly OverlayWidgetOp[] | null | undefined,
): Promise<AppliedOverlayWidgetOp[] | null> {
  if (!ops || ops.length === 0) return null;
  const results: AppliedOverlayWidgetOp[] = [];
  for (const op of ops.slice(0, 10)) {
    try {
      if (op.op === "create") {
        if (!op.name) throw new Error("overlay widget op 'create' needs a name");
        if (!op.slotsJson) {
          throw new Error("overlay widget op 'create' needs a slotsJson");
        }
        const saved = await saveOverlayWidgetRow(ctx, {
          name: op.name,
          // General-purpose widgets (game/timer/notes…) have no
          // capabilityId; a capability widget's id is validated.
          capabilityId: op.capabilityId ?? "",
          slotsJson: op.slotsJson,
          ...(op.x !== undefined ? { x: op.x } : {}),
          ...(op.y !== undefined ? { y: op.y } : {}),
          ...(op.size !== undefined ? { size: op.size } : {}),
          ...(op.color !== undefined ? { color: op.color } : {}),
          ...(op.label !== undefined ? { label: op.label } : {}),
        });
        results.push({ op: "create", id: saved.id, ok: true });
      } else if (op.op === "update") {
        const targetId = await resolveWidgetOpId(ctx, op);
        const existing = await requireWidget(ctx, targetId);
        if (op.slotsJson !== undefined && op.slots !== undefined) {
          throw new Error(
            "overlay widget op 'update' takes either slotsJson (whole) or slots (granular), not both — nothing was changed.",
          );
        }
        const nextSlotsJson =
          op.slots !== undefined
            ? applyWidgetSlotEdits(existing.slotsJson, op.slots)
            : (op.slotsJson ?? existing.slotsJson);
        const saved = await saveOverlayWidgetRow(ctx, {
          id: existing.id,
          name: op.name ?? existing.name,
          capabilityId:
            op.capabilityId !== undefined
              ? (op.capabilityId ?? "")
              : existing.capabilityId,
          slotsJson: nextSlotsJson,
          x: op.x ?? existing.x,
          y: op.y ?? existing.y,
          size: op.size ?? existing.size,
          color: op.color ?? existing.color,
          label: op.label ?? existing.label,
        });
        results.push({ op: "update", id: saved.id, ok: true });
      } else if (op.op === "hide") {
        const targetId = await resolveWidgetOpId(ctx, op);
        const saved = await hideOverlayWidgetRow(ctx, {
          id: targetId,
          hidden: op.hidden ?? true,
        });
        results.push({ op: "hide", id: saved.id, ok: true });
      } else {
        const targetId = await resolveWidgetOpId(ctx, op);
        const existing = await requireWidget(ctx, targetId);
        const db = ctx.db<typeof schema>();
        await db
          .delete(schema.overlayWidgets)
          .where(eq(schema.overlayWidgets.id, existing.id));
        results.push({ op: "remove", id: existing.id, ok: true });
      }
    } catch (err) {
      results.push({
        op: op.op,
        id: op.id ?? 0,
        ok: false,
        error: (err instanceof Error ? err.message : String(err)).slice(0, 200),
      });
    }
  }
  ctx.invalidateQueries();
  return results.length ? results : null;
}

export const widgetActions = {
  listOverlayWidgets: defineAction({
    description:
      "Lists every overlay widget in the persistent overlay-widget ledger, oldest first: id, name, the optional deterministic target capability id (null for general-purpose widgets like games/timers), the authored slots JSON ({html,css,js}), viewport placement (x/y percents 0-100, size 24-80 as whole-widget scale input with 44 = 1x, hex color, label), hidden flag, and timestamps. Read-only. Widgets live in the separate overlay_widgets table, not in canvas creation storage, so they survive canvas replacement, a hidden canvas, open captures/history modals, and reload until explicitly hidden or removed.",
    request: z.object({}),
    response: overlayWidgetsResponse,
    async handler(ctx): Promise<z.infer<typeof overlayWidgetsResponse>> {
      const rows = await loadOverlayWidgets(ctx);
      return { widgets: rows.map(toWidget) };
    },
  }),

  saveOverlayWidget: defineAction({
    description:
      "Creates or updates one overlay widget in the persistent overlay-widget ledger (separate from canvas creation storage): its name (1-80, unique), an OPTIONAL registered capability id (general-purpose widgets like a game or timer have none; a present id is validated server-side against the deterministic registry of registered descriptor ids plus non-stage menu control ids), its authored slots JSON ({html, css, js} under SLOT_CAPS), and optional placement (x/y percents 0-100, size 24-80 as the whole-widget scale input with 44 = 1x, hex color, label). Omit id to create (capped at 30 widgets); pass id to update an existing row, preserving hidden state and any omitted fields. A widget survives canvas replacement, hidden canvas, open modals, and reload until explicitly hidden or removed.",
    request: overlayWidgetSaveSchema,
    response: overlayWidgetSchema,
    async handler(ctx, args): Promise<z.infer<typeof overlayWidgetSchema>> {
      const saved = await saveOverlayWidgetRow(ctx, args);
      ctx.invalidateQueries();
      return saved;
    },
  }),

  hideOverlayWidget: defineAction({
    description:
      "Explicitly hides or shows one overlay widget (id, hidden defaults to true). Hidden widgets stay stored in overlay_widgets — they still survive canvas replacement and reload — but are not rendered; only an explicit call changes the flag. Returns the updated widget record.",
    request: z.object({
      id: z.number().int().positive(),
      hidden: z.boolean().default(true),
    }),
    response: overlayWidgetSchema,
    async handler(ctx, args): Promise<z.infer<typeof overlayWidgetSchema>> {
      const saved = await hideOverlayWidgetRow(ctx, args);
      ctx.invalidateQueries();
      return saved;
    },
  }),

  removeOverlayWidget: defineAction({
    description:
      "Removes one overlay widget permanently from the persistent overlay-widget ledger, deleting its definition (slots), target capability id, and placement. Idempotent: removing an absent id is a no-op.",
    request: z.object({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.overlayWidgets)
        .where(eq(schema.overlayWidgets.id, args.id));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),
};
