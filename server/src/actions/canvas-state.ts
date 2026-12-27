// Canvas persistence: the overlay's saved slots + build log,
// the open-window tab strip, and the repair sweep over
// already-saved scripts.
// Split out of the original single actions.ts; ../actions.ts is
// the entry that registers every action.

import { defineAction, z, type Ctx } from "../sdk-shim";
import { desc, eq, lt } from "drizzle-orm";
import * as schema from "../schema";
import { SLOT_CAPS, overlaySlots } from "./shared";
import { cleanSlotEdits, jsSlotSyntaxError, repairJsSlot } from "./slots";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { writeCartridgeViaSidecar } from "../cartridge-client";
import { emitCanvasChanged, type CanvasCardEvent } from "../canvas-events";
import { summarizeCard } from "../card-summary";
import { join, resolve, sep } from "node:path";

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

const DELEGATION_TASK_ID = /^[A-Za-z0-9_-]{1,60}$/;

/**
 * A real delegation folder the watcher/finder may import. Backup
 * snapshots (`backup-<ts>`, written by the importer itself before
 * an overwrite) are NEVER delegations: treating one as a task
 * re-imports it, which writes another backup, which is imported
 * in turn — an unbounded backup loop that filled delegations/
 * with thousands of folders and exhausted inotify watches
 * (2026-12-26 incident). Every enumeration of delegations
 * (server poll, fs.watch, terminal-exec finder, the importer
 * itself) must go through this predicate.
 */
export function isDelegationTaskDir(name: string): boolean {
  return DELEGATION_TASK_ID.test(name) && !name.startsWith("backup-");
}

/**
 * Strip layout-breaking declarations from #ov-root rules: the
 * root is positioned/sized by the app, so a delegated sheet that
 * sets position/inset/width/height/top/right/bottom/left there
 * breaks the whole interface layout. Other selectors untouched.
 */
function stripOvRootBannedCss(css: string): string {
  return css.replace(
    /(#ov-root[^{]*\{)([^}]*)(\})/g,
    (_m, open: string, body: string, close: string) => {
      const kept = body
        .split(";")
        .map((d) => d.trim())
        .filter(
          (d) =>
            d &&
            !/^(position|inset|width|height|top|right|bottom|left)\s*:/i.test(d),
        );
      return open + kept.join(";") + (kept.length ? ";" : "") + close;
    },
  );
}

/**
 * Import a delegated slot build: the OpenCode coding agent (the
 * external agent the robot delegates to, see the interface-slots
 * skill) writes slots.html/css/js under delegations/<taskId>/ and
 * touches DONE when finished. This reads those files, validates
 * them against the same caps/syntax gates as model-authored
 * slots, and persists them as the canvas memory — the exact save
 * path saveCanvasMemory uses. Honors the dock link the same way
 * (kept unless the canvas ends up empty).
 */
const previewBackupByTask = new Map<string, string | null>();

export async function importDelegationSlots(
  ctx: Ctx,
  taskId: string,
  opts?: { preview?: boolean },
): Promise<{
  taskId: string;
  slots: { html: string; css: string; js: string };
  backupTaskId: string | null;
  /** The cartridge folder this import also landed on the sidecar
   *  shelf (the same id as the task), or null when skipped. */
  cartridgeId: string | null;
}> {
  if (!isDelegationTaskDir(taskId)) {
    throw new Error(`Invalid delegation task id "${taskId}".`);
  }
  const root = resolve(process.cwd(), "delegations");
  const dir = resolve(root, taskId);
  if (!dir.startsWith(root + sep)) {
    throw new Error(`Invalid delegation task id "${taskId}".`);
  }
  const readSlot = async (name: string, required: boolean) => {
    try {
      return await readFile(join(dir, name), "utf8");
    } catch {
      if (required) {
        throw new Error(
          `Delegation ${taskId} is missing ${name} — the agent may not have finished writing it.`,
        );
      }
      return "";
    }
  };
  const html = await readSlot("slots.html", true);
  const css = await readSlot("slots.css", false);
  let js = await readSlot("slots.js", false);
  let slots: z.infer<typeof overlaySlots>;
  try {
    slots = overlaySlots.parse({ html, css, js });
  } catch (err) {
    // Discoverable rejection: leave a per-slot verdict in the
    // delegation folder before rethrowing, so the building agent
    // (and the robot reading over its shoulder) can see exactly
    // which slot was over cap instead of a silent no-op import.
    try {
      const over = [
        { slot: "HTML", len: html.length, cap: SLOT_CAPS.html },
        { slot: "CSS", len: css.length, cap: SLOT_CAPS.css },
        { slot: "JS", len: js.length, cap: SLOT_CAPS.js },
      ]
        .map(
          (s) =>
            `| ${s.slot} | ${s.len.toLocaleString()} | ${s.cap.toLocaleString()} | ${s.len > s.cap ? "**OVER CAP — rejected**" : "within cap"} |`,
        )
        .join("\n");
      await writeFile(
        join(dir, "IMPORT-RESULT.md"),
        [
          `# Import result — ${taskId}`,
          ``,
          `Attempted: ${new Date().toISOString()} (${opts?.preview ? "preview" : "final"})`,
          ``,
          `**IMPORT REJECTED — nothing landed.** A slot over its cap fails validation for the whole import (this is the empty-JS trap: an over-cap JS slot once reached the canvas empty and every button died). Trim the flagged slot under its cap and touch DONE again.`,
          ``,
          `| Slot | Yours (chars) | Cap | Result |`,
          `|---|---|---|---|`,
          over,
          ``,
        ].join("\n"),
        "utf8",
      );
    } catch {}
    throw err;
  }
  const syntaxError = jsSlotSyntaxError(slots.js);
  if (syntaxError) {
    const repaired = repairJsSlot(slots.js);
    if (repaired && !jsSlotSyntaxError(repaired)) {
      slots.js = repaired;
    }
    // Unrepairable JS is auto-fixed downstream: cleanSlotEdits'
    // guard drops the JS edit (keep) rather than breaking the
    // canvas — the HTML/CSS still land.
  }
  // Backup before overwrite: the current canvas slots are saved
  // as a snapshot folder (delegations/backup-<ts>/slots.* + DONE)
  // kept for inspection/manual restore only — backup-* folders
  // are never imported as delegations (isDelegationTaskDir), so a
  // backup can never recursively trigger another backup. Best-
  // effort: a backup failure never blocks the import itself.
  const previousSlots = (await loadCanvasMemory(ctx)).slots ?? {
    html: "",
    css: "",
    js: "",
  };
  let backupTaskId: string | null = null;
  try {
    const previous = previousSlots;
    if (previewBackupByTask.has(taskId)) {
      // A preview import already backed up the pre-delegation
      // canvas for this task — that first backup stays the
      // restore point; later previews/final must not replace it
      // with mid-authoring states.
      backupTaskId = previewBackupByTask.get(taskId) ?? null;
    } else if (previous && (previous.html || previous.css || previous.js)) {
      backupTaskId = `backup-${Date.now().toString(36)}`;
      const backupDir = join(root, backupTaskId);
      await mkdir(backupDir, { recursive: true });
      await writeFile(join(backupDir, "slots.html"), previous.html, "utf8");
      await writeFile(join(backupDir, "slots.css"), previous.css, "utf8");
      await writeFile(join(backupDir, "slots.js"), previous.js, "utf8");
      await writeFile(join(backupDir, "DONE"), "", "utf8");
      if (opts?.preview) previewBackupByTask.set(taskId, backupTaskId);
    } else if (opts?.preview) {
      previewBackupByTask.set(taskId, null);
    }
  } catch {
    backupTaskId = previewBackupByTask.get(taskId) ?? null;
  }
  // Same sanitizers model-authored slots get: HTML sanitized, JS
  // brace-guarded/repaired (unrepairable JS drops to keep instead
  // of breaking the canvas), banned #ov-root layout stripped.
  slots.css = stripOvRootBannedCss(slots.css);
  const cleanedAll = cleanSlotEdits(previousSlots, {
    html: { mode: "replace", code: slots.html, find: "" },
    css: { mode: "replace", code: slots.css, find: "" },
    js: { mode: "replace", code: slots.js, find: "" },
  });
  const cleaned = cleanedAll.edits;
  // A dropped edit (over cap / unparseable JS) keeps the PREVIOUS
  // slot — "keep" must never read as "empty the slot" here.
  slots.html = cleaned.html.mode === "keep" ? previousSlots.html : cleaned.html.code;
  slots.css = cleaned.css.mode === "keep" ? previousSlots.css : cleaned.css.code;
  slots.js = cleaned.js.mode === "keep" ? previousSlots.js : cleaned.js.code;
  // Discoverable outcome for the building agent: a per-slot verdict
  // in the delegation folder (accepted / sanitized / dropped),
  // instead of a silent keep when a slot edit is refused.
  try {
    const verdict = (raw: string, landed: string, cap: number) =>
      raw.length > cap
        ? `DROPPED — over the ${cap.toLocaleString()} cap; previous canvas kept. Trim under the cap and re-touch DONE.`
        : landed === raw
          ? "accepted"
          : "accepted (sanitized/repaired)";
    await writeFile(
      join(dir, "IMPORT-RESULT.md"),
      [
        `# Import result — ${taskId}`,
        ``,
        `Imported: ${new Date().toISOString()} (${opts?.preview ? "preview" : "final"})`,
        `Backup of previous canvas: ${backupTaskId ?? "(none — canvas was empty)"}`,
        ``,
        `| Slot | Yours (chars) | Cap | Result |`,
        `|---|---|---|---|`,
        `| HTML | ${html.length.toLocaleString()} | ${SLOT_CAPS.html.toLocaleString()} | ${verdict(html, slots.html, SLOT_CAPS.html)} |`,
        `| CSS | ${css.length.toLocaleString()} | ${SLOT_CAPS.css.toLocaleString()} | ${verdict(css, slots.css, SLOT_CAPS.css)} |`,
        `| JS | ${js.length.toLocaleString()} | ${SLOT_CAPS.js.toLocaleString()} | ${verdict(js, slots.js, SLOT_CAPS.js)}${syntaxError ? ` (syntax error: ${syntaxError})` : ""} |`,
        ``,
        ...(cleanedAll.notes.length > 0
          ? [`Slot notes: ${cleanedAll.notes.join(" ")}`, ``]
          : []),
      ].join("\n"),
      "utf8",
    );
  } catch {}
  const db = ctx.db<typeof schema>();
  const now = new Date();
  const slotsEmpty = !slots.html && !slots.css && !slots.js;
  let dockWindowId: number | null = null;
  if (!slotsEmpty) {
    const cur = await db
      .select({ dockWindowId: schema.canvasState.dockWindowId })
      .from(schema.canvasState)
      .where(eq(schema.canvasState.id, 1))
      .limit(1);
    dockWindowId = cur[0]?.dockWindowId ?? null;
    if (dockWindowId != null) {
      const rows = await db
        .select({ id: schema.dockWindows.id })
        .from(schema.dockWindows)
        .where(eq(schema.dockWindows.id, dockWindowId))
        .limit(1);
      if (rows.length === 0) dockWindowId = null;
    }
  }
  await db
    .insert(schema.canvasState)
    .values({
      id: 1,
      html: slots.html,
      css: slots.css,
      js: slots.js,
      dockWindowId,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: schema.canvasState.id,
      set: {
        html: slots.html,
        css: slots.css,
        js: slots.js,
        dockWindowId,
        updatedAt: now,
      },
    });
  if (!opts?.preview) {
    await db
      .insert(schema.canvasCreations)
      .values({ summary: `Delegated build imported (${taskId})` });
  }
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
  ctx.invalidateQueries();
  emitCanvasChanged(opts?.preview ? "delegated-preview" : "delegated-import");
  // A finished delegated build is also a cartridge: OpenCode authored
  // it, and the sidecar hugs it as a pinned folder on the shelf (the
  // dock shows pinned cartridges) under the SAME id as the task, so
  // re-importing a task updates its cartridge instead of piling up
  // copies. Its own state.json survives those updates. Best-effort:
  // the canvas import already landed, so a shelf failure is a line in
  // IMPORT-RESULT.md, never a thrown error. Preview imports skip it.
  let cartridgeId: string | null = null;
  if (!opts?.preview && !slotsEmpty) {
    try {
      let title = taskId;
      try {
        const spec = await readFile(join(dir, "spec.md"), "utf8");
        const heading = spec.split("\n").find((l) => l.startsWith("# "));
        if (heading) title = heading.slice(2).trim().slice(0, 80) || taskId;
      } catch {}
      cartridgeId = await writeCartridgeViaSidecar({
        id: taskId,
        title,
        kind: "game",
        slots,
        pinned: true,
        createdBy: "opencode",
      });
    } catch (e) {
      cartridgeId = null;
      try {
        await appendFile(
          join(dir, "IMPORT-RESULT.md"),
          `\nCartridge copy: **not saved** (${e instanceof Error ? e.message : "unknown error"}). The canvas import above is unaffected.\n`,
          "utf8",
        );
      } catch {}
    }
  }
  return { taskId, slots, backupTaskId, cartridgeId };
}

export const canvasStateActions = {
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
      // What the card looked like before this save, for the avatar's
      // observation: added / removed / updated, with a short title and text.
      const beforeRows = await db
        .select({ html: schema.canvasState.html })
        .from(schema.canvasState)
        .where(eq(schema.canvasState.id, 1))
        .limit(1);
      const beforeHtml = beforeRows[0]?.html ?? "";
      const afterHtml = args.slots.html;
      const hadCard = beforeHtml.trim().length > 0;
      const hasCard = afterHtml.trim().length > 0;
      let card: CanvasCardEvent | undefined;
      if (hadCard !== hasCard || (hadCard && beforeHtml !== afterHtml)) {
        const { title, summary } = summarizeCard(
          hasCard ? afterHtml : beforeHtml,
        );
        card = {
          op: !hadCard && hasCard ? "added" : hadCard && !hasCard ? "removed" : "updated",
          title,
          summary,
        };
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
      emitCanvasChanged("save", card);
      return loadCanvasMemory(ctx);
    },
  }),

  importDelegationSlots: defineAction({
    description:
      "Imports a delegated slot build: reads delegations/<taskId>/slots.html|css|js written by the external coding agent (see the interface-slots skill), validates the slot caps and JS syntax, and saves them as the canvas memory exactly like saveCanvasMemory — returning the refreshed memory. This is the landing path for delegate-to-OpenCode builds; the terminal exec loop also imports automatically when a delegation's DONE marker lands during a terminal round.",
    request: z.object({
      taskId: z
        .string()
        .trim()
        .regex(/^[A-Za-z0-9_-]{1,60}$/),
    }),
    response: canvasMemoryResponse.extend({
      // The previous canvas, saved as a delegations/<backupTaskId>/
      // snapshot before the overwrite (null when there was nothing
      // to save). Snapshot only: backup-* folders are never
      // imported as delegations.
      backupTaskId: z.string().nullable(),
      // The cartridge folder the same build landed as on the
      // sidecar shelf (same id as the task), pinned into the dock.
      cartridgeId: z.string().nullable(),
    }),
    async handler(ctx, args) {
      const imported = await importDelegationSlots(ctx, args.taskId);
      const memory = await loadCanvasMemory(ctx);
      return {
        ...memory,
        backupTaskId: imported.backupTaskId,
        cartridgeId: imported.cartridgeId,
      };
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
