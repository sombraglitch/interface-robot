// The stage chips' arrangement (the UI Manager's second document).
//
// Positions were localStorage-only (`interface-robot.chip-spots.v1`); the
// basket was session memory. Both now live in one stored JSON document the
// client reads on open and writes on drag-drop / wrangler moves, with the
// localStorage spots kept as an instant-paint cache.
//
// Protected rule: the chat chip is the way back to chat. It may be dragged
// anywhere, but it can never be basketed (hidden): normalization always
// strips "chat" from the basket, whatever document a caller sends. On the
// chat page the basket tray is covered by the page itself, so a basketed
// chat chip there would strand the user with no visible way back.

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

/** The chip that must always stay reachable. */
export const PROTECTED_CHIP: ChipId = "chat";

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
    })
    .optional(),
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
  }),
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
    (id): id is ChipId =>
      (CHIP_IDS as readonly string[]).includes(id) && id !== PROTECTED_CHIP,
  );
  const previewTerminal = parsed.success
    ? cleanSpot(parsed.data.preview?.terminal)
    : null;
  const previewChat = parsed.success
    ? cleanSpot(parsed.data.preview?.chat)
    : null;
  return {
    version: 1,
    spots,
    basket,
    preview: { terminal: previewTerminal, chat: previewChat },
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
      "Returns the stage chips' stored arrangement: per chip (dock, camera, chat, terminal, canvas, avatar) its spot - the chip's center as percents of the stage, or null for its fixed home - plus the basket (the chips put away in the tray) and the preview cards' spots (terminal and chat; each left/top as percents of the viewport, or null for its default anchor beside the orb). `stored` is false while nothing has been saved yet, so the client keeps its local spots. The chat chip is protected: it is never in the basket, so the way back to chat can never be hidden away.",
    request: z.object({}),
    response: chipArrangementResponse,
    async handler(ctx): Promise<ChipArrangementDoc & { stored: boolean }> {
      return loadChipArrangement(ctx);
    },
  }),

  saveChipArrangement: defineAction({
    description:
      "Persists the stage chips' arrangement: a partial document - `spots` names chips whose center moves (an explicit null sends that chip home; unmentioned chips keep their spot), `basket` replaces the put-away list, and `preview.terminal`/`preview.chat` name the preview cards' spots (left/top percents; explicit null returns a card to its anchor; unmentioned keeps its spot). Unknown chip ids are dropped, coordinates clamp to 0-100, and the chat chip is protected: it is always stripped from the basket, so the way back to chat can never be hidden. Returns the normalized document that was stored.",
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
      const next: ChipArrangementDoc = {
        version: 1,
        spots,
        basket:
          parsed.success && parsed.data.basket !== undefined
            ? normalizeChipArrangement({ basket: parsed.data.basket }).basket
            : current.basket,
        preview: { terminal: previewTerminal, chat: previewChat },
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
