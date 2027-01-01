// P3 proof (capability roadmap): the UI Manager's arrangement
// core, UNWIRED (no storage actions, no client consumption yet).
// The arrangement document is the editable JSON layer
// registry.ts was seeded for: every control's surface, order,
// and visibility as data — movable by editing the document, with
// the registry's protected three (camera-power, chat-chip,
// menu-button) enforced at validation: they can never be hidden,
// moved off their home surface, or dropped. The seed arrangement
// is generated mechanically from CONTROL_REGISTRY so the default
// document reproduces today's layout exactly; controls the
// document predates keep their registry defaults on apply, so
// new controls appear instead of vanishing.
import { z } from "zod";
import { CONTROL_REGISTRY, type ControlDef } from "../../client/src/registry";

export const ARRANGEMENT_SURFACES = [
  "controls",
  "camera",
  "windows",
  "settings",
  "stage",
] as const;
export type ArrangementSurface = (typeof ARRANGEMENT_SURFACES)[number];

export const arrangementPlacementSchema = z.object({
  controlId: z.string().trim().min(1).max(64),
  surface: z.enum(ARRANGEMENT_SURFACES),
  order: z.number().int().min(0).max(100000),
  hidden: z.boolean().default(false),
});
export type ArrangementPlacement = z.infer<
  typeof arrangementPlacementSchema
>;

export const PROTECTED_CONTROL_IDS: string[] = CONTROL_REGISTRY.filter(
  (c) => c.protected,
).map((c) => c.id);

const registryById = new Map(CONTROL_REGISTRY.map((c) => [c.id, c]));

export const arrangementDocSchema = z
  .object({
    version: z.number().int().min(1).max(99).default(1),
    placements: z.array(arrangementPlacementSchema).max(400),
  })
  .superRefine((doc, ctx) => {
    const seen = new Set<string>();
    for (const p of doc.placements) {
      if (seen.has(p.controlId)) {
        ctx.addIssue({
          code: "custom",
          message: `Duplicate placement for control "${p.controlId}".`,
        });
      }
      seen.add(p.controlId);
      const def = registryById.get(p.controlId);
      if (!def) {
        ctx.addIssue({
          code: "custom",
          message: `Placement for unknown control "${p.controlId}".`,
        });
        continue;
      }
      if (def.protected) {
        if (p.hidden) {
          ctx.addIssue({
            code: "custom",
            message: `Protected control "${p.controlId}" can never be hidden.`,
          });
        }
        if (p.surface !== def.tab) {
          ctx.addIssue({
            code: "custom",
            message: `Protected control "${p.controlId}" can never move off its home surface "${def.tab}".`,
          });
        }
      }
    }
    for (const id of PROTECTED_CONTROL_IDS) {
      if (!seen.has(id)) {
        ctx.addIssue({
          code: "custom",
          message: `Protected control "${id}" is missing from the arrangement.`,
        });
      }
    }
  });
export type ArrangementDoc = z.infer<typeof arrangementDocSchema>;

/** The default arrangement: today's registry layout, exactly. */
export function buildSeedArrangement(): ArrangementDoc {
  const perSurface = new Map<string, number>();
  const placements = CONTROL_REGISTRY.map((c) => {
    const order = perSurface.get(c.tab) ?? 0;
    perSurface.set(c.tab, order + 1);
    return {
      controlId: c.id,
      surface: c.tab as ArrangementSurface,
      order,
      hidden: false,
    };
  });
  return arrangementDocSchema.parse({ version: 1, placements });
}

export function validateArrangement(
  input: unknown,
): { ok: true; doc: ArrangementDoc } | { ok: false; issues: string[] } {
  const parsed = arrangementDocSchema.safeParse(input);
  if (parsed.success) return { ok: true, doc: parsed.data };
  return {
    ok: false,
    issues: parsed.error.issues.map(
      (i) => `${i.path.join(".")}: ${i.message}`,
    ),
  };
}

export interface EffectiveControl extends ControlDef {
  surface: ArrangementSurface;
  order: number;
  hidden: boolean;
}

/** The UI Manager's view: registry controls with the document's
 *  placements applied, sorted per surface by order. Controls the
 *  document does not mention keep their registry surface/default
 *  order/hidden=false (forward compatibility). */
export function applyArrangement(
  doc: ArrangementDoc,
  registry: ControlDef[] = CONTROL_REGISTRY,
): EffectiveControl[] {
  const byId = new Map(doc.placements.map((p) => [p.controlId, p]));
  const perSurface = new Map<string, number>();
  const effective: EffectiveControl[] = registry.map((def) => {
    const p = byId.get(def.id);
    const defaultOrder = perSurface.get(def.tab) ?? 0;
    perSurface.set(def.tab, defaultOrder + 1);
    return {
      ...def,
      surface: (p?.surface ?? def.tab) as ArrangementSurface,
      order: p?.order ?? defaultOrder,
      hidden: p?.hidden ?? false,
    };
  });
  return effective.sort((a, b) =>
    a.surface === b.surface
      ? a.order - b.order
      : ARRANGEMENT_SURFACES.indexOf(a.surface) -
        ARRANGEMENT_SURFACES.indexOf(b.surface),
  );
}
