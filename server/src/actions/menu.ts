// The UI Manager's first document: the menu arrangement.
//
// The control registry (client/src/registry.ts) is the interface's default
// arrangement, plain data. This module stores a reordering of it as JSON and
// serves it to the client, which renders the menu from it. The registry is
// imported (never copied), so the server and the client cannot disagree about
// which controls exist.
//
// Protected controls (the chat chip, the menu button, camera off) can never be
// hidden or moved away: normalization always keeps them at their registry
// position, so no stored document can remove the way back to chat, the menu,
// or turning the camera off. Everything else may be reordered; unknown ids are
// dropped.
// Saves are partial like the chip/shell documents: a save names only the groups
// it changes and every unnamed group keeps its stored order. Inside a named
// group, named ids lead and omitted ids keep their current stored relative
// order after them (registry order only applies when nothing was stored or a
// new registry control appears).

import { defineAction, z, type Ctx } from "../sdk-shim";
import { eq } from "drizzle-orm";
import * as schema from "../schema";
import { CONTROL_GROUPS, CONTROL_REGISTRY } from "../../../client/src/registry";
import { userOnlyStagePlacementGuide } from "./capability-guard";

const idList = z.array(z.string().min(1).max(60)).max(200);

/** Partial on purpose: a caller names the groups it wants ordered and unnamed
 *  groups keep their stored order. Within a named group, omitted ids keep
 *  their stored relative order after the named ones (registry order when
 *  nothing is stored). Unknown groups are ignored. */
export const menuArrangementRequest = z.object({
  version: z.literal(1).optional(),
  tabs: z.record(z.string(), idList).optional(),
});

/** The normalized document, always complete: every group, every control. */
export const menuArrangementDoc = z.object({
  version: z.literal(1),
  tabs: z.record(z.enum(CONTROL_GROUPS), z.array(z.string())),
});

export type MenuArrangementDoc = z.infer<typeof menuArrangementDoc>;

/** Normalize any stored or requested arrangement against the registry.
 *  `current` (when given, on save) is the stored document: ids omitted from
 *  a named group keep their order from it instead of falling back to registry
 *  order. Unknown ids are dropped and new registry controls append at the end. */
export function normalizeMenuArrangement(
  raw: unknown,
  current?: MenuArrangementDoc | null,
): MenuArrangementDoc {
  const parsed = menuArrangementRequest.safeParse(raw);
  const named = parsed.success ? (parsed.data.tabs ?? {}) : {};
  const tabs: Record<string, string[]> = {};
  for (const group of CONTROL_GROUPS) {
    const defs = CONTROL_REGISTRY.filter((def) => def.tab === group);
    const byId = new Map(defs.map((def) => [def.id, def] as const));
    const wanted: string[] = [];
    const add = (id: string) => {
      if (byId.has(id) && !wanted.includes(id)) wanted.push(id);
    };
    // A named group's ids lead in the order asked for.
    if (Object.hasOwn(named, group)) {
      for (const id of named[group] ?? []) add(id);
    }
    // Omitted ids keep their stored relative order (registry order when
    // nothing is stored yet), so a partial order never scrambles a tab.
    const base =
      current?.tabs[group] ?? defs.map((def) => def.id);
    for (const id of base) add(id);
    // Any new registry control always appears at the end.
    for (const def of defs) add(def.id);
    // Protected controls keep their registry slot; the rest fill the other
    // slots in the arranged order.
    const movable = wanted.filter((id) => !byId.get(id)?.protected);
    let next = 0;
    tabs[group] = defs.map((def) =>
      def.protected ? def.id : (movable[next++] ?? def.id),
    );
  }
  return { version: 1, tabs };
}

/** Read the stored arrangement (the registry's order when none is stored). */
export async function loadMenuArrangement(
  ctx: Ctx,
): Promise<MenuArrangementDoc> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.menuArrangement)
    .where(eq(schema.menuArrangement.id, 1))
    .limit(1);
  const json = rows[0]?.arrangementJson;
  if (!json) return normalizeMenuArrangement(null);
  try {
    return normalizeMenuArrangement(JSON.parse(json));
  } catch {
    return normalizeMenuArrangement(null);
  }
}

const MENU_TAB_GROUPS = ["controls", "camera", "windows", "settings"] as const;

/** Prompt lines handing a pass the current stored menu arrangement: every
 *  visible tab in render order, with each control's id and label. Lets the
 *  agent resolve "move the live AI toggle to the bottom" and return the
 *  COMPLETE affected tab order(s). */
export function menuArrangementLines(
  doc: MenuArrangementDoc,
  placements: readonly {
    capabilityId: string;
    surface?: string;
    label?: string;
    x?: number;
    y?: number;
    size?: number | string;
    color?: string;
    accent?: string;
    zone?: string;
  }[] = [],
): string[] {
  const byId = new Map(CONTROL_REGISTRY.map((def) => [def.id, def] as const));
  return [
    "THE MENU AS IT STANDS RIGHT NOW (the stored menu_arrangement; each tab is one category of the menu sheet, in render order; each entry is id · label):",
    ...MENU_TAB_GROUPS.map((group) => {
      const ids = doc.tabs[group] ?? [];
      return `- ${group}: ${ids
        .map((id) => `${id} · ${byId.get(id)?.label ?? id}`)
        .join(" | ")}`;
    }),
    "To move a toggle/control, return the COMPLETE id list for every tab you change in its final order; tabs you do not name keep their stored order.",
    "MENU CONTROLS ON THE FREE CANVAS: when (and ONLY when) the user asks to put a menu control on the canvas, change one there, or remove one, return `capabilityPlacements` as ops: {op:'place'|'update'|'remove', capabilityId:'<control id from the list above or a current placement>', surface?:'canvas'|'stage', x?:0-100, y?:0-100, size?:24-80, color?:'#rrggbb', label?:'...'}. `surface:'canvas'` (the default) renders inside the canvas layer above the HTML creation, clipped to the canvas bounds, with x/y relative to the canvas, and hides/moves with the canvas; `surface:'stage'` renders on the stage and stays visible when the canvas is hidden. `update` changes only the supplied fields (move, recolor, resize, relabel, or change surface) and preserves every omitted field. Never place or update one unasked; ordinary asks carry no placement order.",
    userOnlyStagePlacementGuide(),
    `CURRENT CAPABILITY PLACEMENTS (capabilityId · label · surface · x,y · size · color): ${placements.length ? placements.map((p) => `${p.capabilityId} · ${p.label || p.capabilityId} · surface=${p.surface ?? "canvas"} · x=${p.x ?? "-"} · y=${p.y ?? "-"} · size=${p.size ?? "-"} · color=${p.color ?? "-"}`).join(" | ") : "(none)"}`,
  ];
}

export const menuActions = {
  getMenuArrangement: defineAction({
    description:
      "Returns the menu's arrangement as stored JSON: per control group (the four menu tabs plus the stage entries), the ordered control ids. The menu renders in this order. Protected controls - the chat chip, the menu button, camera off - are always present at their registry position; a group the arrangement does not name, or an unknown id, falls back to registry order. No stored arrangement means the registry's own order.",
    request: z.object({}),
    response: menuArrangementDoc,
    async handler(ctx): Promise<MenuArrangementDoc> {
      return loadMenuArrangement(ctx);
    },
  }),

  saveMenuArrangement: defineAction({
    description:
      "Persists a reordering of the menu's controls: a partial document naming, per group (controls / camera / windows / settings / stage), the control ids in the order they should render. Unnamed groups keep their stored order; within a named group, named ids lead and omitted ids keep their current stored relative order after them (registry order only when nothing was stored yet). Unknown ids are dropped, and protected controls (chat chip, menu button, camera off) can never be hidden or moved away - they stay at their registry position whatever the document says. Returns the normalized document that was stored.",
    request: menuArrangementRequest,
    response: menuArrangementDoc,
    async handler(
      ctx,
      args,
    ): Promise<MenuArrangementDoc> {
      const db = ctx.db<typeof schema>();
      const current = await loadMenuArrangement(ctx);
      const next = normalizeMenuArrangement(args, current);
      const now = new Date();
      await db
        .insert(schema.menuArrangement)
        .values({
          id: 1,
          arrangementJson: JSON.stringify(next),
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: schema.menuArrangement.id,
          set: { arrangementJson: JSON.stringify(next), updatedAt: now },
        });
      ctx.invalidateQueries();
      return next;
    },
  }),
};
