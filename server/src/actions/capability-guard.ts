// Deterministic stage-routing guard for user-only capabilities.
//
// A descriptor with `permission.avatarSubset === false` (USER_ONLY_PERMISSION)
// is refused by the bridge for canvas, agent, and observer callers: only the
// user tapping a host stage placement (capabilityPlacements surface: "stage")
// may invoke it. The Robot is told that rule in its prompt, and this module
// is the lock: canvas slot HTML/JS and overlay widget HTML/JS may never
// present a user-only descriptor as a working control, and user-only
// placement orders are normalized to the stage surface.

import {
  BUILTIN_USER_ONLY_CAPABILITY_IDS,
  isUserOnlyCapabilityId,
} from "../../../client/src/capability-catalog";
import { userOnlyCapabilityIdsInCode } from "../../../client/src/capability-authoring";
import {
  HOST_SLOT_COLOR_HEX,
  hostSlotAccentFor,
  hostSlotSize,
} from "../../../client/src/host-slot";

export const USER_ONLY_CAPABILITY_IDS: readonly string[] =
  BUILTIN_USER_ONLY_CAPABILITY_IDS;

/** Unique ids in catalog order. */
function uniqueCatalogOrder(ids: Iterable<string>): string[] {
  const found = new Set(ids);
  return USER_ONLY_CAPABILITY_IDS.filter((id) => found.has(id));
}

function addFromCode(found: Set<string>, code: string | undefined) {
  for (const id of userOnlyCapabilityIdsInCode(code ?? "")) found.add(id);
}

/** Scan a single slot (html/js) for authored user-only references. */
export function userOnlyCapabilityIdsInSlots(slots: {
  html?: string;
  js?: string;
}): string[] {
  const found = new Set<string>();
  addFromCode(found, slots.html);
  addFromCode(found, slots.js);
  return uniqueCatalogOrder(found);
}

/** Scan slot edits (replace/patch code) for authored user-only references. */
export function userOnlyCapabilityIdsInSlotEdits(edits: {
  html?: { mode?: string; code?: string };
  js?: { mode?: string; code?: string };
}): string[] {
  const found = new Set<string>();
  if (edits.html && edits.html.mode !== "keep") {
    addFromCode(found, edits.html.code);
  }
  if (edits.js && edits.js.mode !== "keep") {
    addFromCode(found, edits.js.code);
  }
  return uniqueCatalogOrder(found);
}

type WidgetOpLike = {
  capabilityId?: string | null;
  slotsJson?: string | null;
  slots?: {
    html?: { mode?: string; code?: string };
    js?: { mode?: string; code?: string };
  };
};

/** Scan Robot overlay widget ops for user-only authored references: a
 *  user-only `capabilityId`, user-only markup/JS in whole slotsJson, or
 *  user-only code in a granular slot edit. */
export function userOnlyCapabilityIdsInWidgetOps(
  ops: readonly WidgetOpLike[] | null | undefined,
): string[] {
  if (!ops || ops.length === 0) return [];
  const found = new Set<string>();
  for (const op of ops) {
    if (op.capabilityId && isUserOnlyCapabilityId(op.capabilityId)) {
      found.add(op.capabilityId.trim());
    }
    if (op.slotsJson) {
      try {
        const parsed = JSON.parse(op.slotsJson) as {
          html?: unknown;
          js?: unknown;
        } | null;
        if (parsed && typeof parsed === "object") {
          if (typeof parsed.html === "string") addFromCode(found, parsed.html);
          if (typeof parsed.js === "string") addFromCode(found, parsed.js);
        }
      } catch {
        // Malformed JSON is refused by the widget validator itself.
      }
    }
    if (op.slots) {
      for (const id of userOnlyCapabilityIdsInSlotEdits(op.slots)) {
        found.add(id);
      }
    }
  }
  return uniqueCatalogOrder(found);
}

type PlacementOpLike = {
  capabilityId: string;
  surface?: "canvas" | "stage";
  size?: number;
  color?: string;
};

/** Normalize user-only placement orders to the stage surface and token-
 *  constrained styling: omitting surface (default canvas) or asking for canvas
 *  is repaired to stage, size maps to the 44/56 host steps, and color maps to
 *  the semantic host palette hex. Non-user-only ops pass through unchanged. */
export function forceUserOnlyStagePlacements<T extends PlacementOpLike>(
  ops: readonly T[] | null | undefined,
): T[] | null {
  if (!ops) return null;
  return ops.map((op) => {
    if (!isUserOnlyCapabilityId(op.capabilityId)) return op;
    const next = { ...op, surface: "stage" as const };
    if (op.size !== undefined) next.size = hostSlotSize(op.size);
    if (op.color !== undefined) {
      next.color =
        HOST_SLOT_COLOR_HEX[hostSlotAccentFor(op.capabilityId, op.color)];
    }
    return next;
  });
}

/** User-only ids that have an actual stage placement (place/update) in a
 *  normalized placement order. `remove` does not count as placing a control. */
export function userOnlyStagePlacementIds(
  ops: readonly (PlacementOpLike & { op?: string })[] | null | undefined,
): string[] {
  if (!ops || ops.length === 0) return [];
  const found = new Set<string>();
  for (const op of ops) {
    if (
      isUserOnlyCapabilityId(op.capabilityId) &&
      op.surface === "stage" &&
      op.op !== "remove"
    ) {
      found.add(op.capabilityId.trim());
    }
  }
  return uniqueCatalogOrder(found);
}

/** The prompt-side stage-routing guide shared by every pass that tells the
 *  Robot about capability controls. */
export function userOnlyStagePlacementGuide(): string {
  const ids = USER_ONLY_CAPABILITY_IDS.join(", ");
  return `USER-ONLY DESCRIPTORS (${ids}): these are refused for canvas, agent, and observer callers. NEVER build them as canvas slot HTML/JS buttons (<button data-capability="…"> or api.invokeCapability), put them in a menu/panel mock, or put them in overlay widget HTML/JS or a widget's capabilityId — the server blocks such authored controls and they cannot work. When the user asks to place, show, add, or build a control for one of these descriptors, return capabilityPlacements with surface:'stage' (for example { op:'place', capabilityId:'avatar.muteOn', surface:'stage', x:20, y:40, label:'Mute avatar' }) and do NOT write the control into the HTML/CSS/JS slots or an overlay widget. Only the user tapping the host stage placement invokes them; canvas/agent/observer callers stay refused.`;
}
