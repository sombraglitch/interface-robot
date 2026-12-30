// The shell layout: one stored document over the surfaces' composition
// state — which page the app opens on, transcript/canvas visibility, the
// terminal window's mode/font/cwd, the dock's list mode, and the avatar's
// skin/scale/mute. Menu and chip arrangements keep their own documents;
// this one carries what was session-only or per-device localStorage, with
// the client's local values as the instant-paint cache (migrated up on
// first read, like the chip spots).
//
// Protection lives in normalization: enums are closed (page, dock mode,
// skin), numbers clamp (font size, orb scale — the orb's own clamp), and
// anything malformed falls back to the section default. Conversation
// content is never layout: nothing here stores messages or work.

import { defineAction, z, type Ctx } from "../sdk-shim";
import { eq } from "drizzle-orm";
import * as schema from "../schema";
import {
  clampOrbScale,
  SKIN_IDS,
  type SkinId,
} from "../../../upgrades/avatar/action-library";
import { isUserOnlyCapabilityId } from "../../../client/src/capability-catalog";
import {
  HOST_SLOT_COLOR_HEX,
  hostSlotAccentFor,
  hostSlotSize,
} from "../../../client/src/host-slot";

const section = <S extends z.ZodTypeAny>(schema: S) => schema.optional();

/** One placed capability control on the freeform canvas. The renderer is
 *  generic: it looks the descriptor up by capabilityId, reads current state
 *  through it, and invokes the same capability id. Coordinates are percents
 *  of the freeform stage (0-100); size is the control height in px; color is
 *  a hex accent; label overrides the descriptor label when non-empty. */
export const capabilityPlacementSchema = z.object({
  capabilityId: z.string().trim().min(1).max(80),
  // "canvas" placements belong to the freeform canvas layer (they hide/show
  // with canvasHidden); "stage" is reserved for future always-on stage UI.
  // Existing placements default to canvas.
  surface: z.enum(["canvas", "stage"]).default("canvas"),
  x: z.number().finite(),
  y: z.number().finite(),
  size: z.number().finite(),
  color: z.string().max(32).default("#3dff73"),
  label: z.string().max(80).default(""),
});

export const DEFAULT_CAPABILITY_PLACEMENTS = [
  {
    capabilityId: "transcript.toggle",
    surface: "canvas",
    x: 6,
    y: 18,
    size: 44,
    color: "#3dff73",
    label: "Transcript",
  },
] as const;

/** A pass's order to place or remove capability controls on the freeform
 *  canvas. Only instructed passes may carry one; automatic passes drop it
 *  (like menu/layout/wallpaper orders). */
export const capabilityPlacementOp = z.object({
  op: z.enum(["place", "update", "remove"]),
  capabilityId: z.string().trim().min(1).max(80),
  surface: z.enum(["canvas", "stage"]).optional(),
  x: z.number().finite().optional(),
  y: z.number().finite().optional(),
  size: z.number().finite().optional(),
  color: z.string().max(32).optional(),
  label: z.string().max(80).optional(),
});
export const capabilityPlacementOrder = z.array(capabilityPlacementOp).max(10);

export const shellLayoutRequest = z.object({
  version: z.literal(1).optional(),
  chat: section(
    z.object({
      page: z.enum(["canvas", "chat"]).optional(),
      transcriptHidden: z.boolean().optional(),
    }),
  ).optional(),
  canvas: section(
    z.object({ hidden: z.boolean().optional() }),
  ).optional(),
  terminal: section(
    z.object({
      fullscreen: z.boolean().optional(),
      termux: z.boolean().optional(),
      fontSize: z.number().finite().optional(),
      cwd: z.string().max(500).optional(),
    }),
  ).optional(),
  // The detached terminal page (terminal.html) owns these two keys; the
  // main app's in-window terminal keys above are separate from them.
  terminalPage: section(
    z.object({
      mode: z.enum(["small", "termux"]).optional(),
      chipPos: z
        .object({
          x: z.number().finite(),
          y: z.number().finite(),
        })
        .nullable()
        .optional(),
    }),
  ).optional(),
  // The detached canvas page (canvas.html) owns these two keys; the
  // main stage's canvas.hidden above is separate from them.
  canvasPage: section(
    z.object({
      mode: z.enum(["solid", "overlay"]).optional(),
      chipPos: z
        .object({
          x: z.number().finite(),
          y: z.number().finite(),
        })
        .nullable()
        .optional(),
    }),
  ).optional(),
  dock: section(
    z.object({ mode: z.enum(["windows", "library"]).optional() }),
  ).optional(),
  avatar: section(
    z.object({
      skin: z.enum(SKIN_IDS).optional(),
      scale: z.number().finite().optional(),
      muted: z.boolean().optional(),
    }),
  ).optional(),
  capabilities: section(
    z.object({
      placements: z.array(capabilityPlacementSchema).max(30).optional(),
    }),
  ).optional(),
});

export const shellLayoutDoc = z.object({
  version: z.literal(1),
  chat: z.object({
    page: z.enum(["canvas", "chat"]),
    transcriptHidden: z.boolean(),
  }),
  canvas: z.object({ hidden: z.boolean() }),
  terminal: z.object({
    fullscreen: z.boolean(),
    termux: z.boolean(),
    fontSize: z.number(),
    cwd: z.string(),
  }),
  terminalPage: z.object({
    mode: z.enum(["small", "termux"]),
    chipPos: z.object({ x: z.number(), y: z.number() }).nullable(),
  }),
  canvasPage: z.object({
    mode: z.enum(["solid", "overlay"]),
    chipPos: z.object({ x: z.number(), y: z.number() }).nullable(),
  }),
  dock: z.object({ mode: z.enum(["windows", "library"]) }),
  avatar: z.object({
    skin: z.enum(SKIN_IDS),
    scale: z.number(),
    muted: z.boolean(),
  }),
  capabilities: z.object({
    placements: z.array(capabilityPlacementSchema),
  }),
});

export type ShellLayoutDoc = z.infer<typeof shellLayoutDoc>;

/** The robot pass's layout order: the same partial shape as a save, MINUS
 *  avatar.muted — the mute is the user's switch alone (chip, poke, menu
 *  row, scoped voice phrase), so no pass order can ever flip it. The
 *  schema omits the field (zod strips it if sent) and cleanLayoutOrder
 *  strips it again defensively at the handler. */
export const layoutOrder = z.object({
  chat: z
    .object({
      page: z.enum(["canvas", "chat"]).optional(),
      transcriptHidden: z.boolean().optional(),
    })
    .optional(),
  canvas: z.object({ hidden: z.boolean().optional() }).optional(),
  terminal: z
    .object({
      fullscreen: z.boolean().optional(),
      termux: z.boolean().optional(),
      fontSize: z.number().finite().optional(),
      cwd: z.string().max(500).optional(),
    })
    .optional(),
  dock: z.object({ mode: z.enum(["windows", "library"]).optional() }).optional(),
  avatar: z
    .object({
      skin: z.enum(SKIN_IDS).optional(),
      scale: z.number().finite().optional(),
    })
    .optional(),
});

export type LayoutOrder = z.infer<typeof layoutOrder>;

/** Clean a pass's layout order: re-parse against the muted-free schema and
 *  drop empty sections, so what reaches the client can never carry a mute
 *  flip (or an empty shell). Null in, null out. */
export function cleanLayoutOrder(
  raw: LayoutOrder | null | undefined,
): LayoutOrder | null {
  if (!raw) return null;
  const parsed = layoutOrder.safeParse(raw);
  if (!parsed.success) return null;
  const o = parsed.data;
  const out: LayoutOrder = {};
  if (o.chat && Object.keys(o.chat).length > 0) out.chat = o.chat;
  if (o.canvas && Object.keys(o.canvas).length > 0) out.canvas = o.canvas;
  if (o.terminal && Object.keys(o.terminal).length > 0) out.terminal = o.terminal;
  if (o.dock && Object.keys(o.dock).length > 0) out.dock = o.dock;
  if (o.avatar && Object.keys(o.avatar).length > 0) out.avatar = o.avatar;
  return Object.keys(out).length > 0 ? out : null;
}

export const SHELL_LAYOUT_DEFAULTS: ShellLayoutDoc = {
  version: 1,
  chat: { page: "canvas", transcriptHidden: true },
  canvas: { hidden: false },
  terminal: { fullscreen: false, termux: false, fontSize: 13, cwd: "" },
  terminalPage: { mode: "small", chipPos: null },
  canvasPage: { mode: "solid", chipPos: null },
  dock: { mode: "windows" },
  avatar: { skin: "orb", scale: 1, muted: false },
  capabilities: { placements: [...DEFAULT_CAPABILITY_PLACEMENTS] },
};

function clampFontSize(n: number): number {
  return Math.min(20, Math.max(10, Math.round(n)));
}

const PLACEMENT_COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;

function cleanPlacement(p: {
  capabilityId: string;
  surface?: string;
  x: number;
  y: number;
  size: number;
  color?: string;
  label?: string;
}) {
  const clamp = (n: number) => Math.min(100, Math.max(0, n));
  const capabilityId = p.capabilityId.trim().slice(0, 80);
  const userOnly = isUserOnlyCapabilityId(capabilityId);
  return {
    capabilityId,
    // User-only descriptors invoke only from a host stage placement, so any
    // stored/requested canvas surface for one normalizes to stage.
    surface: userOnly
      ? ("stage" as const)
      : p.surface === "stage"
        ? ("stage" as const)
        : ("canvas" as const),
    x: Math.round(clamp(p.x) * 10) / 10,
    y: Math.round(clamp(p.y) * 10) / 10,
    // User-only host slots are token-constrained: host size steps (44px
    // minimum touch target) and the host palette hex for that semantic token.
    size: userOnly
      ? hostSlotSize(p.size)
      : Math.min(80, Math.max(24, Math.round(p.size))),
    color: userOnly
      ? HOST_SLOT_COLOR_HEX[hostSlotAccentFor(capabilityId, p.color)]
      : typeof p.color === "string" && PLACEMENT_COLOR_RE.test(p.color)
        ? p.color.toLowerCase()
        : "#3dff73",
    label: (p.label ?? "").trim().slice(0, 80),
  };
}

/** Normalize any stored or requested layout against the defaults. */
export function normalizeShellLayout(raw: unknown): ShellLayoutDoc {
  const parsed = shellLayoutRequest.safeParse(raw);
  const src = parsed.success ? parsed.data : {};
  const d = SHELL_LAYOUT_DEFAULTS;
  const skin: SkinId =
    src.avatar?.skin && (SKIN_IDS as readonly string[]).includes(src.avatar.skin)
      ? src.avatar.skin
      : d.avatar.skin;
  return {
    version: 1,
    chat: {
      page: src.chat?.page ?? d.chat.page,
      transcriptHidden: src.chat?.transcriptHidden ?? d.chat.transcriptHidden,
    },
    canvas: { hidden: src.canvas?.hidden ?? d.canvas.hidden },
    terminal: {
      fullscreen: src.terminal?.fullscreen ?? d.terminal.fullscreen,
      termux: src.terminal?.termux ?? d.terminal.termux,
      fontSize:
        src.terminal?.fontSize !== undefined
          ? clampFontSize(src.terminal.fontSize)
          : d.terminal.fontSize,
      cwd: src.terminal?.cwd ?? d.terminal.cwd,
    },
    terminalPage: {
      mode: src.terminalPage?.mode ?? d.terminalPage.mode,
      chipPos:
        src.terminalPage?.chipPos != null
          ? {
              x: Math.max(0, Math.round(src.terminalPage.chipPos.x)),
              y: Math.max(0, Math.round(src.terminalPage.chipPos.y)),
            }
          : null,
    },
    canvasPage: {
      mode: src.canvasPage?.mode ?? d.canvasPage.mode,
      chipPos:
        src.canvasPage?.chipPos != null
          ? {
              x: Math.max(0, Math.round(src.canvasPage.chipPos.x)),
              y: Math.max(0, Math.round(src.canvasPage.chipPos.y)),
            }
          : null,
    },
    dock: { mode: src.dock?.mode ?? d.dock.mode },
    avatar: {
      skin,
      scale:
        src.avatar?.scale !== undefined
          ? clampOrbScale(src.avatar.scale)
          : d.avatar.scale,
      muted: src.avatar?.muted ?? d.avatar.muted,
    },
    capabilities: {
      placements: (
        src.capabilities?.placements ??
        d.capabilities.placements
      ).map(cleanPlacement),
    },
  };
}

/** Read the stored layout (defaults when none is stored). */
export async function loadShellLayout(
  ctx: Ctx,
): Promise<ShellLayoutDoc & { stored: boolean }> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.shellLayout)
    .where(eq(schema.shellLayout.id, 1))
    .limit(1);
  const json = rows[0]?.layoutJson;
  if (!json) return { ...normalizeShellLayout(null), stored: false };
  try {
    return { ...normalizeShellLayout(JSON.parse(json)), stored: true };
  } catch {
    return { ...normalizeShellLayout(null), stored: true };
  }
}

export const shellActions = {
  getShellLayout: defineAction({
    description:
      "Returns the shell layout document: which page the app opens on, transcript and canvas visibility, the terminal window's mode/font/folder, the detached terminal page's mode/return-chip spot (terminalPage), the detached canvas page's mode/chip spot (canvasPage), the dock's list mode, and the avatar's skin/scale/mute. Menu order and chip spots live in their own documents (getMenuArrangement, getChipArrangement). `stored` is false while nothing has been saved yet, so the client keeps its local values (and migrates them up).",
    request: z.object({}),
    response: shellLayoutDoc.extend({ stored: z.boolean() }),
    async handler(ctx): Promise<ShellLayoutDoc & { stored: boolean }> {
      return loadShellLayout(ctx);
    },
  }),

  saveShellLayout: defineAction({
    description:
      "Persists the shell layout: a partial document - name only the sections/fields being changed (chat.page chat|canvas, chat.transcriptHidden, canvas.hidden, terminal.fullscreen/termux/fontSize/cwd, terminalPage.mode small|termux, terminalPage.chipPos {x,y}|null, canvasPage.mode solid|overlay, canvasPage.chipPos {x,y}|null, dock.mode windows|library, avatar.skin orb|retro|3d, avatar.scale, avatar.muted); unmentioned fields keep their stored values and invalid ones keep the section default. Font size clamps to 10-20 and orb scale to the orb's own limits. Returns the normalized document that was stored.",
    request: shellLayoutRequest,
    response: shellLayoutDoc.extend({ stored: z.boolean() }),
    async handler(
      ctx,
      args,
    ): Promise<ShellLayoutDoc & { stored: boolean }> {
      const db = ctx.db<typeof schema>();
      const current = await loadShellLayout(ctx);
      const parsed = shellLayoutRequest.safeParse(args);
      const src = parsed.success ? parsed.data : {};
      const merged: ShellLayoutDoc = {
        version: 1,
        chat: { ...current.chat, ...(src.chat ?? {}) },
        canvas: { ...current.canvas, ...(src.canvas ?? {}) },
        terminal: { ...current.terminal, ...(src.terminal ?? {}) },
        terminalPage: { ...current.terminalPage, ...(src.terminalPage ?? {}) },
        canvasPage: { ...current.canvasPage, ...(src.canvasPage ?? {}) },
        dock: { ...current.dock, ...(src.dock ?? {}) },
        avatar: { ...current.avatar, ...(src.avatar ?? {}) },
        capabilities: {
          ...current.capabilities,
          ...(src.capabilities ?? {}),
        },
      };
      const next = normalizeShellLayout(merged);
      const now = new Date();
      await db
        .insert(schema.shellLayout)
        .values({ id: 1, layoutJson: JSON.stringify(next), updatedAt: now })
        .onConflictDoUpdate({
          target: schema.shellLayout.id,
          set: { layoutJson: JSON.stringify(next), updatedAt: now },
        });
      ctx.invalidateQueries();
      return { ...next, stored: true };
    },
  }),
};
