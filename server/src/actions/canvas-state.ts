// Canvas persistence: the overlay's saved slots + build log,
// the open-window tab strip, saved interfaces, and the repair
// sweep over already-saved scripts.
// Split out of the original single actions.ts; ../actions.ts is
// the entry that registers every action.

import { defineAction, z, type Ctx } from "../sdk-shim";
import { desc, eq, lt } from "drizzle-orm";
import * as schema from "../schema";
import { okResponse, overlaySlots } from "./shared";
import { jsSlotSyntaxError, repairJsSlot } from "./slots";

// The agent's canvas memory: the overlay slots as it last left
// them (null when nothing was ever saved) plus its build log —
// one short entry per thing it created or changed on the canvas,
// newest first. dockWindowId is the canvas window's dock link:
// the orb dock row the window on the canvas was restored from
// (and which its edits keep updating), or null when the window
// was never saved to the dock. It rides along with the slots so
// the link survives the app closing and reopening, exactly like
// the slots themselves do.
export const canvasMemoryResponse = z.object({
  slots: z
    .object({
      html: z.string(),
      css: z.string(),
      js: z.string(),
    })
    .nullable(),
  dockWindowId: z.number().nullable(),
  creations: z.array(
    z.object({
      id: z.number(),
      summary: z.string(),
      createdAt: z.string(),
    }),
  ),
});

// The result of a saved-script repair sweep: whether the live
// canvas's saved script was repaired, and the names of any dock
// windows whose saved script was repaired.
export const repairSavedScriptsResponse = z.object({
  ok: z.literal(true),
  repairedCanvas: z.boolean(),
  repairedWindows: z.array(z.string()),
});

/** Read the persisted canvas memory (saved slots + build log). */
export async function loadCanvasMemory(
  ctx: Ctx,
): Promise<z.infer<typeof canvasMemoryResponse>> {
  const db = ctx.db<typeof schema>();
  const stateRows = await db
    .select()
    .from(schema.canvasState)
    .where(eq(schema.canvasState.id, 1))
    .limit(1);
  const st = stateRows[0];
  const rows = await db
    .select()
    .from(schema.canvasCreations)
    .orderBy(desc(schema.canvasCreations.id))
    .limit(30);
  return {
    slots: st ? { html: st.html, css: st.css, js: st.js } : null,
    dockWindowId: st?.dockWindowId ?? null,
    creations: rows.map((r) => ({
      id: r.id,
      summary: r.summary,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

// One open tab on the tab strip: a window the user has open —
// its own three overlay code slots, the dock row it was
// restored from (its edits keep updating that row while it is
// the active tab), and the library app it is (when the tab is
// a library app opened from the tool library).
export const canvasTab = z.object({
  id: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(80),
  slots: overlaySlots,
  dockWindowId: z.number().int().positive().nullable(),
  libraryId: z.string().min(1).max(64).nullable(),
});

export const canvasTabsResponse = z.object({
  tabs: z.array(canvasTab),
  activeTabId: z.string().nullable(),
});

/** Read the persisted tab strip: every open tab (with its
 *  window's slots) and which tab is active. Tabs whose dock
 *  link names a dock row that no longer exists come back with
 *  the link dropped — the window simply becomes an unsaved one
 *  again, exactly as a stale canvas-memory link is dropped. */
export async function loadCanvasTabs(
  ctx: Ctx,
): Promise<z.infer<typeof canvasTabsResponse>> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.canvasTabs)
    .where(eq(schema.canvasTabs.id, 1))
    .limit(1);
  const row = rows[0];
  if (!row) return { tabs: [], activeTabId: null };
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.tabsJson);
  } catch {
    return { tabs: [], activeTabId: null };
  }
  const checked = z.array(canvasTab).safeParse(parsed);
  if (!checked.success) return { tabs: [], activeTabId: null };
  const tabs = checked.data;
  if (tabs.some((t) => t.dockWindowId != null)) {
    const wins = await db
      .select({ id: schema.dockWindows.id })
      .from(schema.dockWindows);
    const alive = new Set(wins.map((w) => w.id));
    for (const t of tabs) {
      if (t.dockWindowId != null && !alive.has(t.dockWindowId)) {
        t.dockWindowId = null;
      }
    }
  }
  const activeTabId =
    row.activeTabId != null &&
    tabs.some((t) => t.id === row.activeTabId)
      ? row.activeTabId
      : (tabs[tabs.length - 1]?.id ?? null);
  return { tabs, activeTabId };
}

/** Prompt lines handing the agent its build log — its memory of
 *  what it created on the canvas in earlier passes and sessions. */
export function memoryLines(memory: string[]): string[] {
  if (memory.length === 0) return [];
  return [
    "YOUR MEMORY — your build log: what you have created or changed on this canvas in earlier passes, most recent first. It is kept for you across passes and across the app being closed and reopened, so you never start from nothing. The slot code above is what is on screen right now; this log is what you made and why — including pieces that may have been cleared since. Build on it: keep and improve what you already made instead of starting over or building a duplicate, and when the user refers to something you built earlier ('the robot', 'that timer'), this log is how you remember it:",
    ...memory.map((m) => `- ${m}`),
  ];
}

export const canvasStateActions = {
  saveInterface: defineAction({
    description:
      "Saves a named interface for the 3D grid desktop: the current set of HTML overlay pieces, stored as their JSON array. An icon on the grid links to it, and tapping the icon regenerates the pieces from this JSON.",
    request: z.object({
      name: z.string().trim().min(1).max(60),
      // The overlay element list, serialized by the client. Must
      // parse as a JSON array; the elements' own shape is the
      // client's contract (the same objects placeOverlay returns).
      elementsJson: z.string().min(2).max(200_000),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(args.elementsJson);
      } catch {
        throw new Error("That interface's data isn't valid JSON — nothing was saved.");
      }
      if (!Array.isArray(parsed) || parsed.length === 0) {
        throw new Error("Put something on the screen first — an empty screen has nothing to save.");
      }
      if (parsed.length > 24) {
        throw new Error("That interface has too many pieces to save (24 max).");
      }
      const db = ctx.db<typeof schema>();
      const inserted = await db
        .insert(schema.savedInterfaces)
        .values({ name: args.name, elementsJson: args.elementsJson })
        .returning({ id: schema.savedInterfaces.id });
      const row = inserted[0];
      if (!row) {
        throw new Error("Could not save that interface. Try again.");
      }
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  listInterfaces: defineAction({
    description: "Lists the interfaces saved for the 3D grid desktop, newest first, with their overlay-piece JSON.",
    request: z.object({
      limit: z.number().int().positive().max(100).default(60),
    }),
    response: z.object({
      entries: z.array(
        z.object({
          id: z.number(),
          name: z.string(),
          elementsJson: z.string(),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.savedInterfaces)
        .orderBy(desc(schema.savedInterfaces.id))
        .limit(args.limit);
      return {
        entries: rows.map((row) => ({
          id: row.id,
          name: row.name,
          elementsJson: row.elementsJson,
          createdAt: row.createdAt.toISOString(),
        })),
      };
    },
  }),

  deleteInterface: defineAction({
    description: "Deletes one saved grid-desktop interface.",
    request: z.object({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.savedInterfaces)
        .where(eq(schema.savedInterfaces.id, args.id));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  getCanvasMemory: defineAction({
    description:
      "Returns the agent's canvas memory: the overlay's three code slots (HTML, CSS, JS) exactly as the agent last left them — so the canvas it built comes back when the app reopens — plus the canvas window's dock link (the orb dock row it was restored from, or null), plus its build log, one entry per thing it created or changed on the canvas, newest first.",
    request: z.object({}),
    response: canvasMemoryResponse,
    async handler(ctx): Promise<z.infer<typeof canvasMemoryResponse>> {
      return loadCanvasMemory(ctx);
    },
  }),

  saveCanvasMemory: defineAction({
    description:
      "Saves the agent's canvas memory: stores the overlay's current three code slots as the agent last left them, and — when a summary is given — appends one entry to its build log recording what it just created or changed. The save also carries the canvas window's dock link (the orb dock row the window was restored from, whose saved copy its edits keep updating): the client reports the link it currently holds, the server stores it with the slots only while it names a dock row that still exists, and an empty canvas never carries a link. Returns the refreshed memory (saved slots + build log).",
    request: z.object({
      // The overlay's current code — the three slots.
      slots: overlaySlots,
      // What the agent just created or changed, in one short
      // sentence (its pass narration). Omitted for silent saves
      // (the user's own code edits, a cleared canvas).
      summary: z.string().trim().min(1).max(400).optional(),
      // The dock row the canvas window is linked to, as the
      // client currently holds it — omitted leaves the stored
      // link untouched; null clears it.
      dockWindowId: z.number().int().positive().nullable().optional(),
    }),
    response: canvasMemoryResponse,
    async handler(ctx, args): Promise<z.infer<typeof canvasMemoryResponse>> {
      const db = ctx.db<typeof schema>();
      const now = new Date();
      // Resolve the dock link to store: an empty canvas has no
      // window, so it never carries a link; a named link is
      // stored only while its dock row still exists (a row
      // erased behind the client's back must not leave a link
      // pointing at nothing); an omitted link keeps the stored
      // one, subject to the same checks.
      const slotsEmpty =
        !args.slots.html && !args.slots.css && !args.slots.js;
      let dockWindowId: number | null;
      if (slotsEmpty) {
        dockWindowId = null;
      } else if (args.dockWindowId === undefined) {
        const cur = await db
          .select({ dockWindowId: schema.canvasState.dockWindowId })
          .from(schema.canvasState)
          .where(eq(schema.canvasState.id, 1))
          .limit(1);
        dockWindowId = cur[0]?.dockWindowId ?? null;
      } else {
        dockWindowId = args.dockWindowId;
      }
      if (dockWindowId != null) {
        const rows = await db
          .select({ id: schema.dockWindows.id })
          .from(schema.dockWindows)
          .where(eq(schema.dockWindows.id, dockWindowId))
          .limit(1);
        if (rows.length === 0) dockWindowId = null;
      }
      await db
        .insert(schema.canvasState)
        .values({
          id: 1,
          html: args.slots.html,
          css: args.slots.css,
          js: args.slots.js,
          dockWindowId,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: schema.canvasState.id,
          set: {
            html: args.slots.html,
            css: args.slots.css,
            js: args.slots.js,
            dockWindowId,
            updatedAt: now,
          },
        });
      if (args.summary) {
        await db
          .insert(schema.canvasCreations)
          .values({ summary: args.summary });
        // Keep the build log bounded: the newest 40 entries.
        const keep = await db
          .select({ id: schema.canvasCreations.id })
          .from(schema.canvasCreations)
          .orderBy(desc(schema.canvasCreations.id))
          .limit(40);
        const oldestKept = keep[keep.length - 1];
        if (oldestKept && keep.length >= 40) {
          await db
            .delete(schema.canvasCreations)
            .where(lt(schema.canvasCreations.id, oldestKept.id));
        }
      }
      ctx.invalidateQueries();
      return loadCanvasMemory(ctx);
    },
  }),

  clearCanvasMemory: defineAction({
    description:
      "Forgets the agent's canvas memory entirely: wipes the saved overlay slots and the whole build log, so the agent starts with a blank canvas and no record of what it built.",
    request: z.object({}),
    response: canvasMemoryResponse,
    async handler(ctx): Promise<z.infer<typeof canvasMemoryResponse>> {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.canvasState);
      await db.delete(schema.canvasCreations);
      // The tab strip forgets with the canvas: every open tab
      // was a window on this canvas, so a wiped memory leaves
      // no tabs behind either.
      await db.delete(schema.canvasTabs);
      ctx.invalidateQueries();
      return loadCanvasMemory(ctx);
    },
  }),

  getCanvasTabs: defineAction({
    description:
      "Returns the tab strip's memory: every window the user currently has open as a tab — each tab's id, name, three overlay code slots, dock link (the orb dock row it was restored from, or null), and library app id — plus which tab is active, so the strip and the window the user was looking at come back when the app reopens.",
    request: z.object({}),
    response: canvasTabsResponse,
    async handler(ctx): Promise<z.infer<typeof canvasTabsResponse>> {
      return loadCanvasTabs(ctx);
    },
  }),

  saveCanvasTabs: defineAction({
    description:
      "Saves the tab strip's memory: the full list of open tabs (each with its window's three overlay code slots, its dock link, and its library app id) and which tab is active. The client calls this whenever tabs open, close, switch, or the active window's code changes, so the strip survives the app closing and reopening. A tab's dock link is stored only while it names a dock row that still exists. Returns the refreshed tab list.",
    request: z.object({
      tabs: z.array(canvasTab).max(12),
      activeTabId: z.string().min(1).max(64).nullable(),
    }),
    response: canvasTabsResponse,
    async handler(ctx, args): Promise<z.infer<typeof canvasTabsResponse>> {
      const db = ctx.db<typeof schema>();
      // A dock link is stored only while its row still exists —
      // the same rule the canvas memory applies to its link.
      const linked = args.tabs.filter((t) => t.dockWindowId != null);
      if (linked.length > 0) {
        const wins = await db
          .select({ id: schema.dockWindows.id })
          .from(schema.dockWindows);
        const alive = new Set(wins.map((w) => w.id));
        for (const t of args.tabs) {
          if (t.dockWindowId != null && !alive.has(t.dockWindowId)) {
            t.dockWindowId = null;
          }
        }
      }
      const activeTabId =
        args.activeTabId != null &&
        args.tabs.some((t) => t.id === args.activeTabId)
          ? args.activeTabId
          : (args.tabs[args.tabs.length - 1]?.id ?? null);
      await db
        .insert(schema.canvasTabs)
        .values({
          id: 1,
          tabsJson: JSON.stringify(args.tabs),
          activeTabId,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: schema.canvasTabs.id,
          set: {
            tabsJson: JSON.stringify(args.tabs),
            activeTabId,
            updatedAt: new Date(),
          },
        });
      ctx.invalidateQueries();
      return loadCanvasTabs(ctx);
    },
  }),

  repairSavedScripts: defineAction({
    description:
      "Repairs saved overlay scripts that can no longer run: checks the canvas memory's JS slot and every orb dock window's saved JS, and where a script fails to parse (classically one missing closing brace — which stops the WHOLE script from running, so every button on the piece is dead even though the piece looks fine), restores the provably-missing closing braces and saves the repaired script back. A repair is saved only when the result parses and the script's top-level functions are back at the top level; anything that can't be proven is left exactly as it was. Healthy scripts are untouched, so the sweep is safe to run on every app load. Returns what was repaired.",
    request: z.object({}),
    response: repairSavedScriptsResponse,
    async handler(
      ctx,
    ): Promise<z.infer<typeof repairSavedScriptsResponse>> {
      const db = ctx.db<typeof schema>();
      let repairedCanvas = false;
      const repairedWindows: string[] = [];
      // The live canvas's saved script.
      const stateRows = await db
        .select()
        .from(schema.canvasState)
        .where(eq(schema.canvasState.id, 1))
        .limit(1);
      const st = stateRows[0];
      if (st && jsSlotSyntaxError(st.js)) {
        const repaired = repairJsSlot(st.js);
        if (repaired && repaired !== st.js) {
          await db
            .update(schema.canvasState)
            .set({ js: repaired, updatedAt: new Date() })
            .where(eq(schema.canvasState.id, 1));
          await db.insert(schema.canvasCreations).values({
            summary:
              "Repaired the saved canvas script — a missing closing brace kept the whole script from running, so its buttons (like the game's START) did nothing; the brace is restored and the script runs again.",
          });
          repairedCanvas = true;
        }
      }
      // Every dock window's saved script.
      const windows = await db.select().from(schema.dockWindows);
      for (const w of windows) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(w.slotsJson);
        } catch {
          continue;
        }
        if (!parsed || typeof parsed !== "object") continue;
        const slots = parsed as Record<string, unknown>;
        const js = typeof slots.js === "string" ? slots.js : "";
        if (!js || !jsSlotSyntaxError(js)) continue;
        const repaired = repairJsSlot(js);
        if (repaired && repaired !== js) {
          slots.js = repaired;
          await db
            .update(schema.dockWindows)
            .set({ slotsJson: JSON.stringify(slots) })
            .where(eq(schema.dockWindows.id, w.id));
          repairedWindows.push(w.name);
        }
      }
      if (repairedCanvas || repairedWindows.length > 0) {
        ctx.invalidateQueries();
      }
      return { ok: true as const, repairedCanvas, repairedWindows };
    },
  }),
};
