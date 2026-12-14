// The customizable wallpapers: the intro backdrop and the
// blank-canvas backdrop, their stored config, and the actions
// that read and set them.
// Split out of the original single actions.ts; ../actions.ts is
// the entry that registers every action.

import { defineAction, z, type Ctx } from "../sdk-shim";
import { eq } from "drizzle-orm";
import * as schema from "../schema";
import { drawColor } from "./shared";

// ---- The wallpapers: intro + blank canvas ----
// Two surfaces wear a wallpaper: the boot-up intro's backdrop
// and the blank canvas (the stage with no feed picture and no
// window up). Each has a DEFAULT set out of the box — raining
// ones and zeros on the intro, a wireframe 3D space on the
// blank canvas — and the defaults play until the USER asks
// for a change. The agent restyles a surface only on that
// ask, through the `wallpaper` order an instructed pass
// returns (see WALLPAPER_GUIDE): the same JSON shape as the
// avatar's idle field — what plays, how much of it, in what
// color, and how fast it moves. The client persists the order
// through setWallpaper (wallpaper_state), so a restyle
// survives the app closing; a surface with nothing stored is
// on its default, and "default" in an order clears a surface
// back to it. Nothing restyles a wallpaper automatically —
// not a mood, not a build's theme, not an automatic pass.
export const wallpaperSpec = z.object({
  // "binary-rain" columns of falling ones and zeros (the
  // intro default); "wireframe" a wireframe 3D space —
  // perspective grid planes and floating wireframe shapes
  // receding to a vanishing point (the blank-canvas default);
  // "starfield" drifting stars; "grid" a flat perspective
  // floor grid under a horizon glow; "motes" soft glowing
  // dots drifting up; "waves" layered flowing lines; "none"
  // no wallpaper at all — the plain dark stage.
  style: z.enum([
    "wireframe",
    "binary-rain",
    "starfield",
    "grid",
    "motes",
    "waves",
    "none",
  ]),
  // How much of it plays — the density knob each style reads
  // its own way (rain columns, grid density and floating
  // shapes, stars, motes, wave lines). 0 = the barest form
  // of the style; the defaults sit mid-range.
  count: z.number().int().min(0).max(48),
  // The wallpaper's coloration; null = the app's neon green.
  color: drawColor.nullable(),
  // How fast it moves: "still" (a frozen frame), "slow",
  // "steady" (the defaults' pace), "fast".
  speed: z.enum(["still", "slow", "steady", "fast"]),
});

// One surface's order inside a pass's `wallpaper` field: a
// full new config, "default" to clear the surface back to
// its default, or null to leave it exactly as it stands.
export const wallpaperSurfaceOrder = z
  .union([wallpaperSpec, z.literal("default")])
  .nullable();

export const wallpaperOrder = z.object({
  intro: wallpaperSurfaceOrder,
  canvas: wallpaperSurfaceOrder,
});

// The stored wallpapers as getWallpaper / setWallpaper return
// them: each surface's saved config, or null while that
// surface is on its default.
export const wallpaperStateResponse = z.object({
  intro: wallpaperSpec.nullable(),
  canvas: wallpaperSpec.nullable(),
});

// The defaults, named for the prompt lines below (the client
// holds the same defaults as renderable configs).
export const WALLPAPER_DEFAULTS =
  "the intro's default is raining ones and zeros (binary-rain, count 30, green, steady); the blank canvas's default is a wireframe 3D space (wireframe, count 18, green, slow)";

/** Read the persisted wallpapers (null per surface = default). */
export async function loadWallpaper(
  ctx: Ctx,
): Promise<z.infer<typeof wallpaperStateResponse>> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.wallpaperState)
    .where(eq(schema.wallpaperState.id, 1))
    .limit(1);
  const row = rows[0];
  const parse = (json: string | null | undefined) => {
    if (!json) return null;
    try {
      const checked = wallpaperSpec.safeParse(JSON.parse(json));
      return checked.success ? checked.data : null;
    } catch {
      return null;
    }
  };
  return { intro: parse(row?.introJson), canvas: parse(row?.canvasJson) };
}

/** Prompt lines naming the wallpapers as they stand, so a
 *  tweak the user asks for ("make it blue", "slow it down")
 *  keeps the parts they didn't name. */
export function wallpaperLines(
  state: z.infer<typeof wallpaperStateResponse>,
): string[] {
  const name = (
    surface: string,
    spec: z.infer<typeof wallpaperSpec> | null,
  ) =>
    spec
      ? `${surface}: ${spec.style}, count ${spec.count}, color ${spec.color ?? "green (default)"}, speed ${spec.speed}`
      : `${surface}: on its default`;
  return [
    `THE WALLPAPERS AS THEY STAND — ${name("intro", state.intro)}; ${name("blank canvas", state.canvas)} (${WALLPAPER_DEFAULTS}).`,
  ];
}

export const wallpaperActions = {
  getWallpaper: defineAction({
    description:
      "Returns the customizable wallpapers as they stand: the boot-up intro's and the blank canvas's saved config (style, count, color, speed), each null while that surface is on its default — raining ones and zeros on the intro, a wireframe 3D space on the blank canvas. The defaults play until the user asks the agent to restyle a surface.",
    request: z.object({}),
    response: wallpaperStateResponse,
    async handler(ctx): Promise<z.infer<typeof wallpaperStateResponse>> {
      return loadWallpaper(ctx);
    },
  }),

  setWallpaper: defineAction({
    description:
      "Persists a wallpaper restyle the user asked for: each surface (intro, canvas) takes a full config { style, count, color, speed }, the string 'default' to clear that surface back to its default (raining ones and zeros on the intro, a wireframe 3D space on the blank canvas), or null to leave it exactly as it stands. The client calls this to carry out a pass's `wallpaper` order; the saved look then survives the app closing and reopening, until the user asks for another change.",
    request: wallpaperOrder,
    response: wallpaperStateResponse,
    async handler(
      ctx,
      args,
    ): Promise<z.infer<typeof wallpaperStateResponse>> {
      const db = ctx.db<typeof schema>();
      const cur = await loadWallpaper(ctx);
      const next = {
        intro:
          args.intro === null
            ? cur.intro
            : args.intro === "default"
              ? null
              : args.intro,
        canvas:
          args.canvas === null
            ? cur.canvas
            : args.canvas === "default"
              ? null
              : args.canvas,
      };
      const now = new Date();
      await db
        .insert(schema.wallpaperState)
        .values({
          id: 1,
          introJson: next.intro ? JSON.stringify(next.intro) : null,
          canvasJson: next.canvas ? JSON.stringify(next.canvas) : null,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: schema.wallpaperState.id,
          set: {
            introJson: next.intro ? JSON.stringify(next.intro) : null,
            canvasJson: next.canvas ? JSON.stringify(next.canvas) : null,
            updatedAt: now,
          },
        });
      ctx.invalidateQueries();
      return next;
    },
  }),
};
