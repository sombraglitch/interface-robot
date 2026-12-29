// The persistent overlay-widget ledger (foundation slice 1): a small
// table of floating widgets that live above the canvas creation and the
// captures/history modals, separate from canvas_state / canvas_tabs so
// they survive canvas replacement, a hidden canvas, open modals, and a
// reload until explicitly hidden or removed. This slice is server-side
// only (no UI rendering, no avatar index yet).

import { defineAction, z, type Ctx } from "../sdk-shim";
import { asc, eq } from "drizzle-orm";
import * as schema from "../schema";
import { SLOT_CAPS, okResponse } from "./shared";
import {
  isOverlayWidgetCapabilityId,
  OVERLAY_WIDGET_CAPABILITY_IDS,
} from "../../../client/src/overlay-widget-registry";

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
  capabilityId: z.string(),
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
    throw new Error("That overlay widget is too big — its slots exceed the slot caps.");
  }
  if (!slots.html && !slots.css && !slots.js) {
    throw new Error("An overlay widget needs at least one non-empty slot.");
  }
}

/** Server-side validation against the deterministic registry: the
 *  capability id must be a registered descriptor id or a non-stage menu
 *  control id (client/src/overlay-widget-registry.ts). Throws the
 *  honest error the caller sees when it isn't. */
export function assertOverlayWidgetCapabilityId(capabilityId: string): void {
  if (!isOverlayWidgetCapabilityId(capabilityId)) {
    throw new Error(
      `Unknown capability "${capabilityId}" for an overlay widget — it must be a registered capability id (${OVERLAY_WIDGET_CAPABILITY_IDS.length} registered ids, e.g. panels.show, captures.open, terminal.show).`,
    );
  }
}

type WidgetRow = typeof schema.overlayWidgets.$inferSelect;

function toWidget(row: WidgetRow) {
  return {
    id: row.id,
    name: row.name,
    capabilityId: row.capabilityId,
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

async function requireWidget(
  ctx: Ctx,
  id: number,
): Promise<WidgetRow> {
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

export const widgetActions = {
  listOverlayWidgets: defineAction({
    description:
      "Lists every overlay widget in the persistent overlay-widget ledger, oldest first: id, name, the deterministic target capability id, the authored slots JSON ({html,css,js}), viewport placement (x/y percents 0-100, size 24-80 px, hex color, label), hidden flag, and timestamps. Read-only. Widgets live in the separate overlay_widgets table, not in canvas creation storage, so they survive canvas replacement, a hidden canvas, open captures/history modals, and reload until explicitly hidden or removed.",
    request: z.object({}),
    response: overlayWidgetsResponse,
    async handler(ctx): Promise<z.infer<typeof overlayWidgetsResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.overlayWidgets)
        .orderBy(asc(schema.overlayWidgets.id));
      return { widgets: rows.map(toWidget) };
    },
  }),

  saveOverlayWidget: defineAction({
    description:
      "Creates or updates one overlay widget in the persistent overlay-widget ledger (separate from canvas creation storage): its name (1-80), the registered capability id it presents, its authored slots JSON ({html, css, js} under SLOT_CAPS), and optional placement (x/y percents 0-100, size 24-80 px, hex color, label). Omit id to create (capped at 30 widgets); pass id to update an existing row, preserving hidden state and any omitted placement fields. The capability id is validated server-side against the deterministic registry (registered descriptor ids plus non-stage menu control ids). A widget survives canvas replacement, hidden canvas, open modals, and reload until explicitly hidden or removed.",
    request: z.object({
      id: z.number().int().positive().optional(),
      name: z.string().trim().min(1).max(80),
      capabilityId: z.string().trim().min(1).max(80),
      slotsJson: z.string().min(2).max(OVERLAY_WIDGET_SLOTS_JSON_MAX),
      x: z.number().finite().optional(),
      y: z.number().finite().optional(),
      size: z.number().finite().optional(),
      color: z.string().max(32).optional(),
      label: z.string().max(80).optional(),
    }),
    response: overlayWidgetSchema,
    async handler(ctx, args): Promise<z.infer<typeof overlayWidgetSchema>> {
      assertOverlayWidgetCapabilityId(args.capabilityId);
      assertOverlayWidgetSlots(args.slotsJson);
      const db = ctx.db<typeof schema>();
      const now = new Date();

      if (args.id !== undefined) {
        const existing = await requireWidget(ctx, args.id);
        await db
          .update(schema.overlayWidgets)
          .set({
            name: args.name,
            capabilityId: args.capabilityId,
            slotsJson: args.slotsJson,
            x: args.x !== undefined ? clampPercent(args.x) : existing.x,
            y: args.y !== undefined ? clampPercent(args.y) : existing.y,
            size:
              args.size !== undefined ? clampSize(args.size) : existing.size,
            color:
              args.color !== undefined
                ? cleanColor(args.color)
                : existing.color,
            label:
              args.label !== undefined
                ? args.label.trim().slice(0, 80)
                : existing.label,
            updatedAt: now,
          })
          .where(eq(schema.overlayWidgets.id, args.id));
        const updated = await requireWidget(ctx, args.id);
        ctx.invalidateQueries();
        return toWidget(updated);
      }

      const rows = await db
        .select({ id: schema.overlayWidgets.id })
        .from(schema.overlayWidgets);
      if (rows.length >= MAX_OVERLAY_WIDGETS) {
        throw new Error(
          `Overlay widget limit reached (${MAX_OVERLAY_WIDGETS}) — remove or reuse a widget before adding another.`,
        );
      }
      const inserted = await db
        .insert(schema.overlayWidgets)
        .values({
          name: args.name,
          capabilityId: args.capabilityId,
          slotsJson: args.slotsJson,
          x: args.x !== undefined ? clampPercent(args.x) : 20,
          y: args.y !== undefined ? clampPercent(args.y) : 40,
          size: args.size !== undefined ? clampSize(args.size) : 44,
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
      const saved = await requireWidget(ctx, row.id);
      ctx.invalidateQueries();
      return toWidget(saved);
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
      await requireWidget(ctx, args.id);
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.overlayWidgets)
        .set({ hidden: args.hidden, updatedAt: new Date() })
        .where(eq(schema.overlayWidgets.id, args.id));
      const updated = await requireWidget(ctx, args.id);
      ctx.invalidateQueries();
      return toWidget(updated);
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
