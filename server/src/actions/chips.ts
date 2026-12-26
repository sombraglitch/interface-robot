// The stage chips' arrangement (the UI Manager's second document).
//
// Positions were localStorage-only (`interface-robot.chip-spots.v1`); the
// basket was session memory. Both now live in one stored JSON document the
// client reads on open and writes on drag-drop / wrangler moves, with the
// localStorage spots kept as an instant-paint cache.
//
// Every stage chip — including the chat chip — may be put in the basket and
// retrieved from the tray (or the menu's Chip basket row). The chat page
// renders above the stage, so the basket tray/restore pill floats above it
// too; a basketed chat chip is still retrievable there.

import { defineAction, z, type Ctx } from "../sdk-shim";
import { eq } from "drizzle-orm";
import * as schema from "../schema";
// The chip ids (mirrors ChipId in client/src/settings.ts; kept local so the
// server program does not pull the client's .tsx modules in).
type ChipId = "dock" | "camera" | "chat" | "terminal" | "canvas" | "avatar";

export const CHIP_IDS: readonly ChipId[] = [
  "dock",
  "camera",
  "chat",
  "terminal",
  "canvas",
  "avatar",
];

/** Input-bar tint names (mirrors CHIP_COLORS in the avatar library;
 *  "default" is stored as null by the client). */
export const INPUT_BAR_COLORS = [
  "default",
  "green",
  "amber",
  "pink",
  "blue",
] as const;
export type InputBarColor = (typeof INPUT_BAR_COLORS)[number];

const spotSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
});

/** Partial on purpose: unmentioned chips keep their stored spot; an
 *  explicit null sends that chip home. */
export const chipArrangementRequest = z.object({
  version: z.literal(1).optional(),
  spots: z.record(z.string(), spotSchema.nullable()).optional(),
  basket: z.array(z.string().min(1).max(60)).max(20).optional(),
  // The preview cards' persisted spots (left/top as percents of the
  // viewport), partial like spots: unmentioned keeps the stored
  // spot, an explicit null returns the card to its anchor.
  preview: z
    .object({
      terminal: spotSchema.nullable().optional(),
      chat: spotSchema.nullable().optional(),
      camera: spotSchema.nullable().optional(),
    })
    .optional(),
  // The input bar piece's persisted spot (center percents) + tint,
  // partial like spots: unmentioned keeps the stored value, an
  // explicit null returns that field to its default.
  inputBar: z
    .object({
      spot: spotSchema.nullable().optional(),
      color: z.enum(INPUT_BAR_COLORS).nullable().optional(),
    })
    .optional(),
  // Whether the floating basket tray is hidden on the stage. The restore
  // pill and the menu's Chip basket row bring it back; the basket contents
  // stay intact while the tray is hidden.
  trayHidden: z.boolean().optional(),
  // The basket tray / restore pill spot (center percents), partial like
  // spots: unmentioned keeps the stored spot, explicit null returns it to
  // its default bottom-left anchor.
  basketTray: spotSchema.nullable().optional(),
  // The basket tray / restore pill tint (same palette as the input bar).
  basketTrayColor: z.enum(INPUT_BAR_COLORS).nullable().optional(),
});

export const chipArrangementDoc = z.object({
  version: z.literal(1),
  spots: z.record(
    z.enum(CHIP_IDS as unknown as [ChipId, ...ChipId[]]),
    spotSchema.nullable(),
  ),
  basket: z.array(z.string()),
  preview: z.object({
    terminal: spotSchema.nullable(),
    chat: spotSchema.nullable(),
    camera: spotSchema.nullable(),
  }),
  inputBar: z.object({
    spot: spotSchema.nullable(),
    color: z.enum(INPUT_BAR_COLORS).nullable(),
  }),
  trayHidden: z.boolean(),
  basketTray: spotSchema.nullable(),
  basketTrayColor: z.enum(INPUT_BAR_COLORS).nullable(),
});

export const chipArrangementResponse = chipArrangementDoc.extend({
  /** False while nothing has been stored yet: the client keeps its
   *  localStorage spots (and migrates them up) instead of adopting the
   *  home defaults. */
  stored: z.boolean(),
});

export type ChipArrangementDoc = z.infer<typeof chipArrangementDoc>;

function emptySpots(): Record<ChipId, { x: number; y: number } | null> {
  return { dock: null, camera: null, chat: null, terminal: null, canvas: null, avatar: null };
}

function cleanSpot(value: unknown): { x: number; y: number } | null {
  if (value === null || typeof value !== "object") return null;
  const { x, y } = value as { x?: unknown; y?: unknown };
  if (typeof x !== "number" || typeof y !== "number") return null;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const clamp = (n: number) => Math.min(100, Math.max(0, n));
  return { x: clamp(x), y: clamp(y) };
}

/** Normalize any stored or requested document against the chip list. */
export function normalizeChipArrangement(raw: unknown): ChipArrangementDoc {
  const parsed = chipArrangementRequest.safeParse(raw);
  const spotsIn = parsed.success ? (parsed.data.spots ?? {}) : {};
  const basketIn = parsed.success ? (parsed.data.basket ?? []) : [];
  const spots = emptySpots();
  for (const id of CHIP_IDS) {
    if (Object.hasOwn(spotsIn, id)) spots[id] = cleanSpot(spotsIn[id]);
  }
  const basket = [...new Set(basketIn)].filter(
    (id): id is ChipId => (CHIP_IDS as readonly string[]).includes(id),
  );
  const previewTerminal = parsed.success
    ? cleanSpot(parsed.data.preview?.terminal)
    : null;
  const previewChat = parsed.success
    ? cleanSpot(parsed.data.preview?.chat)
    : null;
  // Legacy carry-over: docs stored before the camera rename keep
  // their spot under preview.canvas; it migrates to preview.camera
  // on read (saved docs then write only the new key).
  const previewCamera = parsed.success
    ? parsed.data.preview &&
      Object.hasOwn(parsed.data.preview, "camera")
      ? cleanSpot(parsed.data.preview.camera)
      : cleanSpot(
          (
            raw as {
              preview?: { canvas?: unknown };
            } | null
          )?.preview?.canvas,
        )
    : null;
  const inputBarColorRaw = parsed.success
    ? parsed.data.inputBar?.color
    : undefined;
  const inputBarColor: InputBarColor | null =
    inputBarColorRaw &&
    (INPUT_BAR_COLORS as readonly string[]).includes(inputBarColorRaw)
      ? inputBarColorRaw
      : null;
  return {
    version: 1,
    spots,
    basket,
    preview: {
      terminal: previewTerminal,
      chat: previewChat,
      camera: previewCamera,
    },
    inputBar: {
      spot: parsed.success ? cleanSpot(parsed.data.inputBar?.spot) : null,
      color: inputBarColor,
    },
    trayHidden: parsed.success ? (parsed.data.trayHidden ?? false) : false,
    basketTray: parsed.success ? cleanSpot(parsed.data.basketTray) : null,
    basketTrayColor:
      parsed.success &&
      parsed.data.basketTrayColor &&
      (INPUT_BAR_COLORS as readonly string[]).includes(
        parsed.data.basketTrayColor,
      )
        ? parsed.data.basketTrayColor
        : null,
  };
}

/** Read the stored arrangement (home defaults when none is stored). */
export async function loadChipArrangement(
  ctx: Ctx,
): Promise<ChipArrangementDoc & { stored: boolean }> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.chipArrangement)
    .where(eq(schema.chipArrangement.id, 1))
    .limit(1);
  const json = rows[0]?.arrangementJson;
  if (!json) return { ...normalizeChipArrangement(null), stored: false };
  try {
    return { ...normalizeChipArrangement(JSON.parse(json)), stored: true };
  } catch {
    return { ...normalizeChipArrangement(null), stored: true };
  }
}

export const chipActions = {
  getChipArrangement: defineAction({
    description:
      "Returns the stage chips' stored arrangement: per chip (dock, camera, chat, terminal, canvas, avatar) its spot - the chip's center as percents of the stage, or null for its fixed home - plus the basket (the chips put away in the tray), whether the basket tray itself is hidden (`trayHidden`), the basket tray / restore pill's persisted spot (`basketTray`, center percents or null for the default bottom-left anchor) and tint (`basketTrayColor`), the preview cards' spots (terminal, chat, and camera; each left/top as percents of the viewport, or null for its default anchor beside the orb) and the input bar's persisted spot (center percents) plus tint color name. `stored` is false while nothing has been saved yet, so the client keeps its local spots.",
    request: z.object({}),
    response: chipArrangementResponse,
    async handler(ctx): Promise<ChipArrangementDoc & { stored: boolean }> {
      return loadChipArrangement(ctx);
    },
  }),

  saveChipArrangement: defineAction({
    description:
      "Persists the stage chips' arrangement: a partial document - `spots` names chips whose center moves (an explicit null sends that chip home; unmentioned chips keep their spot), `basket` replaces the put-away list, `trayHidden` hides or restores the basket tray without changing the basket contents, `basketTray` names the basket tray / restore pill's center-percent spot (explicit null returns it to the default bottom-left anchor), `basketTrayColor` names its tint (default|green|amber|pink|blue, explicit null restores default), `preview.terminal`/`preview.chat`/`preview.camera` name the preview cards' spots (left/top percents; explicit null returns a card to its anchor; unmentioned keeps its spot), and `inputBar` names the input bar piece's spot and/or tint (explicit null returns that field to its default; unmentioned keeps it). Unknown chip ids are dropped and coordinates clamp to 0-100. Returns the normalized document that was stored.",
    request: chipArrangementRequest,
    response: chipArrangementResponse,
    async handler(
      ctx,
      args,
    ): Promise<ChipArrangementDoc & { stored: boolean }> {
      const db = ctx.db<typeof schema>();
      const current = await loadChipArrangement(ctx);
      const parsed = chipArrangementRequest.safeParse(args);
      const named = parsed.success ? (parsed.data.spots ?? {}) : {};
      const spots = { ...current.spots };
      if (parsed.success) {
        for (const id of CHIP_IDS) {
          if (Object.hasOwn(named, id)) spots[id] = cleanSpot(named[id]);
        }
      }
      const previewTerminal =
        parsed.success &&
        parsed.data.preview &&
        Object.hasOwn(parsed.data.preview, "terminal")
          ? cleanSpot(parsed.data.preview.terminal)
          : current.preview.terminal;
      const previewChat =
        parsed.success &&
        parsed.data.preview &&
        Object.hasOwn(parsed.data.preview, "chat")
          ? cleanSpot(parsed.data.preview.chat)
          : current.preview.chat;
      const previewCamera =
        parsed.success &&
        parsed.data.preview &&
        Object.hasOwn(parsed.data.preview, "camera")
          ? cleanSpot(parsed.data.preview.camera)
          : current.preview.camera;
      const inputBarSpot =
        parsed.success &&
        parsed.data.inputBar &&
        Object.hasOwn(parsed.data.inputBar, "spot")
          ? cleanSpot(parsed.data.inputBar.spot)
          : current.inputBar.spot;
      const inputBarColor =
        parsed.success &&
        parsed.data.inputBar &&
        Object.hasOwn(parsed.data.inputBar, "color")
          ? normalizeChipArrangement({ inputBar: parsed.data.inputBar })
              .inputBar.color
          : current.inputBar.color;
      const next: ChipArrangementDoc = {
        version: 1,
        spots,
        basket:
          parsed.success && parsed.data.basket !== undefined
            ? normalizeChipArrangement({ basket: parsed.data.basket }).basket
            : current.basket,
        preview: {
          terminal: previewTerminal,
          chat: previewChat,
          camera: previewCamera,
        },
        inputBar: { spot: inputBarSpot, color: inputBarColor },
        trayHidden:
          parsed.success && parsed.data.trayHidden !== undefined
            ? parsed.data.trayHidden
            : current.trayHidden,
        basketTray:
          parsed.success && parsed.data.basketTray !== undefined
            ? cleanSpot(parsed.data.basketTray)
            : current.basketTray,
        basketTrayColor:
          parsed.success && parsed.data.basketTrayColor !== undefined
            ? normalizeChipArrangement({
                basketTrayColor: parsed.data.basketTrayColor,
              }).basketTrayColor
            : current.basketTrayColor,
      };
      const now = new Date();
      await db
        .insert(schema.chipArrangement)
        .values({ id: 1, arrangementJson: JSON.stringify(next), updatedAt: now })
        .onConflictDoUpdate({
          target: schema.chipArrangement.id,
          set: { arrangementJson: JSON.stringify(next), updatedAt: now },
        });
      ctx.invalidateQueries();
      return { ...next, stored: true };
    },
  }),
};
