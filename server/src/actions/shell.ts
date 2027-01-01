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
  HOST_SLOT_ACCENTS,
  HOST_SLOT_SIZES,
  HOST_SLOT_ZONES,
  normalizeHostSlotDeclaration,
  type HostSlotDeclaration,
} from "../../../client/src/host-slot";
import {
  DEFAULT_PREVIEW_SHELL_DECLARATIONS,
  PREVIEW_PIECE_KINDS,
  PREVIEW_PIECE_ZONES,
  normalizePreviewShellDeclaration,
  type PreviewShellDeclaration,
} from "../../../client/src/preview-piece";
import {
  CHROME_PIECE_ACCENTS,
  CHROME_PIECE_KINDS,
  CHROME_PIECE_SIZES,
  CHROME_PIECE_SURFACES,
  CHROME_PIECE_ZONES,
  DEFAULT_CHROME_PIECE_DECLARATIONS,
  normalizeChromePieceDeclarations,
  validChromePieceDeclarations,
  type ChromePieceDeclaration,
} from "../../../client/src/chrome-piece";

const section = <S extends z.ZodTypeAny>(schema: S) => schema.optional();

/** Formal UI Manager declaration for a host-slot piece: only capabilityId,
 *  surface:"stage", semantic accent/size/zone. The host resolves the label
 *  from the descriptor, reads live descriptor state, and persists state in
 *  the descriptor's existing ledger (avatar.muted for the avatar mute pair). */
export const hostSlotDeclarationSchema = z.object({
  capabilityId: z.string().trim().min(1).max(80),
  surface: z.literal("stage"),
  accent: z.enum(HOST_SLOT_ACCENTS),
  size: z.enum(HOST_SLOT_SIZES),
  zone: z.enum(HOST_SLOT_ZONES),
});

/** Formal UI Manager declaration for a preview-shell host primitive:
 *  kind + surface stage + semantic accent/size/zone only. */
export const previewShellDeclarationSchema = z.object({
  kind: z.enum(PREVIEW_PIECE_KINDS),
  surface: z.literal("stage"),
  accent: z.enum(HOST_SLOT_ACCENTS),
  size: z.enum(HOST_SLOT_SIZES),
  zone: z.enum(PREVIEW_PIECE_ZONES),
});

/** Formal UI Manager declaration for host-rendered shell chrome. Slice 1:
 *  kind must be "transcript", surface "shell", accent/size/zone semantic
 *  tokens only — never label/text/html/css/hex. */
export const chromePieceDeclarationSchema = z.object({
  kind: z.enum(CHROME_PIECE_KINDS),
  surface: z.enum(CHROME_PIECE_SURFACES),
  accent: z.enum(CHROME_PIECE_ACCENTS),
  size: z.enum(CHROME_PIECE_SIZES),
  zone: z.enum(CHROME_PIECE_ZONES),
});

/** One generic placed capability control on the freeform canvas/stage.
 *  Coordinates are percents (0-100); size is px; color is hex; label
 *  overrides the descriptor label when non-empty. */
export const genericCapabilityPlacementSchema = z.object({
  capabilityId: z.string().trim().min(1).max(80),
  surface: z.enum(["canvas", "stage"]).default("canvas"),
  x: z.number().finite(),
  y: z.number().finite(),
  size: z.number().finite(),
  color: z.string().max(32).default("#3dff73"),
  label: z.string().max(80).default(""),
});

/** A stored placement is either a formal host-slot declaration (user-only)
 *  or a generic canvas/stage placement. */
export const capabilityPlacementSchema = z.union([
  hostSlotDeclarationSchema,
  genericCapabilityPlacementSchema,
]);

/** Loose request shape: normalization decides which entries are valid and
 *  rejects forbidden keys/values explicitly instead of stripping them first. */
const capabilityPlacementInputSchema = z.unknown();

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
      placements: z.array(capabilityPlacementInputSchema).max(30).optional(),
      previewShells: z.array(z.unknown()).max(6).optional(),
      chromePieces: z.array(z.unknown()).max(2).optional(),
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
    previewShells: z.array(previewShellDeclarationSchema),
    chromePieces: z.array(chromePieceDeclarationSchema),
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
  // Robot arrangement channel for host-rendered shell chrome. Automatic
  // passes and intro-only/failed steps drop the whole layout order.
  chromePieces: z.array(z.unknown()).max(2).optional(),
});

export type LayoutOrder = Omit<
  z.infer<typeof layoutOrder>,
  "chromePieces"
> & {
  chromePieces?: ChromePieceDeclaration[];
};

/** Clean a pass's layout order: re-parse against the muted-free schema,
 *  normalize any robot-declared chrome pieces through the strict chrome
 *  normalizer, and drop empty sections, so what reaches the client can never
 *  carry a mute flip, arbitrary chrome markup, or an empty shell.
Null in, null out. */
export function cleanLayoutOrder(raw: unknown): LayoutOrder | null {
  if (!raw) return null;
  const rawChrome =
    typeof raw === "object" && !Array.isArray(raw)
      ? (raw as { chromePieces?: unknown }).chromePieces
      : undefined;
  const parsed = layoutOrder.safeParse(raw);
  if (!parsed.success) return null;
  const o = parsed.data;
  const out: LayoutOrder = {};
  if (o.chat && Object.keys(o.chat).length > 0) out.chat = o.chat;
  if (o.canvas && Object.keys(o.canvas).length > 0) out.canvas = o.canvas;
  if (o.terminal && Object.keys(o.terminal).length > 0) out.terminal = o.terminal;
  if (o.dock && Object.keys(o.dock).length > 0) out.dock = o.dock;
  if (o.avatar && Object.keys(o.avatar).length > 0) out.avatar = o.avatar;
  if (rawChrome !== undefined) {
    // Robot order channel: keep only valid entries.
    // Empty/invalid-only order
    // is omitted so it changes nothing (the stored declaration stays).
    const validChrome = validChromePieceDeclarations(rawChrome);
    if (validChrome.length > 0) out.chromePieces = validChrome;
  }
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
  capabilities: {
    placements: [...DEFAULT_CAPABILITY_PLACEMENTS],
    previewShells: [...DEFAULT_PREVIEW_SHELL_DECLARATIONS],
    chromePieces: [...DEFAULT_CHROME_PIECE_DECLARATIONS],
  },
};

function clampFontSize(n: number): number {
  return Math.min(20, Math.max(10, Math.round(n)));
}

const PLACEMENT_COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;

function cleanPlacement(
  raw: unknown,
): HostSlotDeclaration | z.infer<typeof genericCapabilityPlacementSchema> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const p = raw as Record<string, unknown>;
  if ("html" in p || "css" in p || "js" in p || "style" in p) return null;
  if (typeof p.capabilityId !== "string") return null;
  const capabilityId = p.capabilityId.trim().slice(0, 80);
  if (!capabilityId) return null;

  if (isUserOnlyCapabilityId(capabilityId)) {
    // Formal host-slot declaration: exactly capabilityId + surface stage +
    // semantic accent/size/zone. Extra keys, hex/CSS values, or unknown
    // tokens reject the entry.
    return normalizeHostSlotDeclaration({ ...p, capabilityId });
  }

  // A declaration-shaped object for an unknown/non-user-only id is rejected.
  if ("accent" in p || "zone" in p || typeof p.size === "string") return null;

  const x = typeof p.x === "number" && Number.isFinite(p.x) ? p.x : null;
  const y = typeof p.y === "number" && Number.isFinite(p.y) ? p.y : null;
  const size =
    typeof p.size === "number" && Number.isFinite(p.size) ? p.size : null;
  if (x === null || y === null || size === null) return null;
  const clamp = (n: number) => Math.min(100, Math.max(0, n));
  return {
    capabilityId,
    surface: p.surface === "stage" ? ("stage" as const) : ("canvas" as const),
    x: Math.round(clamp(x) * 10) / 10,
    y: Math.round(clamp(y) * 10) / 10,
    size: Math.min(80, Math.max(24, Math.round(size))),
    color:
      typeof p.color === "string" && PLACEMENT_COLOR_RE.test(p.color)
        ? p.color.toLowerCase()
        : "#3dff73",
    label: typeof p.label === "string" ? p.label.trim().slice(0, 80) : "",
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
      placements: (() => {
        const rawPlacements =
          src.capabilities?.placements ?? d.capabilities.placements;
        const cleaned: Array<
          HostSlotDeclaration | z.infer<typeof genericCapabilityPlacementSchema>
        > = [];
        const seenHostIds = new Set<string>();
        for (const item of rawPlacements) {
          const clean = cleanPlacement(item);
          if (!clean) continue;
          if (isUserOnlyCapabilityId(clean.capabilityId)) {
            if (seenHostIds.has(clean.capabilityId)) continue;
            seenHostIds.add(clean.capabilityId);
          }
          cleaned.push(clean);
          if (cleaned.length >= 30) break;
        }
        return cleaned;
      })(),
      previewShells: (() => {
        const rawShells =
          src.capabilities?.previewShells ??
          d.capabilities.previewShells;
        const cleaned: PreviewShellDeclaration[] = [];
        const seenKinds = new Set<string>();
        for (const item of rawShells) {
          const clean = normalizePreviewShellDeclaration(item);
          if (!clean) continue;
          if (seenKinds.has(clean.kind)) continue;
          seenKinds.add(clean.kind);
          cleaned.push(clean);
          if (cleaned.length >= PREVIEW_PIECE_KINDS.length) break;
        }
        return cleaned;
      })(),
      chromePieces: (() => {
        const rawPieces =
          src.capabilities?.chromePieces ??
          d.capabilities.chromePieces;
        return normalizeChromePieceDeclarations(rawPieces);
      })(),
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
      const merged = {
        version: 1 as const,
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
