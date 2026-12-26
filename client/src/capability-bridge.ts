// Generic capability descriptor + host bridge.
//
// A capability is one invokable control with a stable id (the same id a
// command table uses), a label, validated params, a permission record, a
// read-only current-state snapshot, and an invoke function returning a
// truthful result. The bridge is client-side glue: it owns no state and no
// ledger. Descriptors call the existing host handlers (for example the
// CHAT_COMMANDS handler record), which read/write the existing React state and
// UI Manager documents.
//
// This is deliberately not a new process-control layer: no descriptor may
// start, stop, or signal a process, and observer callers can only reach
// descriptors marked observer (the expression-only fence).

export type CapabilityCaller = "user" | "agent" | "canvas" | "observer";

export interface CapabilityParamSpec {
  type: "enum" | "string" | "number" | "boolean";
  values?: readonly string[];
  required?: boolean;
  maxLength?: number;
}

export interface CapabilityPermission {
  /** Must the user's words explicitly ask for this capability? */
  explicitAsk: boolean;
  /** Allowed from an observer comment (true only for self-expression ids). */
  observer: boolean;
  /** Allowed in the orb's direct-talk subset. */
  avatarSubset: boolean;
  /** Brain passes allowed to receive this capability's guide/field. */
  robotPasses: readonly string[];
}

export interface CapabilityLedger {
  table: string;
  key?: string;
  persisted: boolean;
}

/** What a generic placed control needs to know to render. `active` is the
 *  control's on/off state; extra fields stay available for display/debug. */
export interface CapabilityState {
  active: boolean;
  [key: string]: unknown;
}

/** One placed capability control on the freeform canvas. Stored in the
 *  shell_layout document under `capabilities.placements`. */
export interface CapabilityPlacement {
  capabilityId: string;
  /** "canvas" (default) belongs to the freeform canvas layer and hides/shows
   *  with canvasHidden; "stage" is reserved for always-on stage UI. */
  surface?: "canvas" | "stage";
  x: number;
  y: number;
  size: number;
  color: string;
  label: string;
}

/** Placements visible right now: canvas placements hide with the canvas;
 *  stage placements stay. Missing surface defaults to canvas. */
export function visibleCapabilityPlacements(
  placements: readonly CapabilityPlacement[],
  canvasHidden: boolean,
): CapabilityPlacement[] {
  return placements.filter(
    (placement) => placement.surface === "stage" || !canvasHidden,
  );
}

/** One capability placement order returned by a pass. Only instructed passes
 *  may carry these (the server gates the field to the user's ask). */
export interface CapabilityPlacementOp {
  op: "place" | "update" | "remove";
  capabilityId: string;
  surface?: "canvas" | "stage";
  x?: number;
  y?: number;
  size?: number;
  color?: string;
  label?: string;
}

/** The placements belonging to one layer: canvas (default) or stage. */
export function placementsForSurface(
  placements: readonly CapabilityPlacement[],
  surface: "canvas" | "stage",
): CapabilityPlacement[] {
  return placements.filter(
    (placement) => (placement.surface === "stage" ? "stage" : "canvas") === surface,
  );
}

const PLACEMENT_HEX_RE = /^#[0-9a-fA-F]{3,8}$/;

function clampPlacementNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function cleanPlacementColor(value: string | undefined, fallback: string): string {
  return typeof value === "string" && PLACEMENT_HEX_RE.test(value)
    ? value.toLowerCase()
    : fallback;
}

/** Apply Robot placement ops to the placement ledger without losing existing
 *  controls. `update` changes only the supplied fields and keeps the rest;
 *  `place` adds/replaces; `remove` drops. Unknown capability ids (no label
 *  resolver) are ignored for place/update. */
export function applyCapabilityPlacementOrder(
  current: readonly CapabilityPlacement[],
  ops: readonly CapabilityPlacementOp[],
  resolveLabel: (id: string) => string | undefined,
): CapabilityPlacement[] {
  let next = [...current];
  for (const op of ops) {
    if (op.op === "remove") {
      next = next.filter((p) => p.capabilityId !== op.capabilityId);
      continue;
    }
    const resolvedLabel = resolveLabel(op.capabilityId);
    if (op.op === "update") {
      const index = next.findIndex((p) => p.capabilityId === op.capabilityId);
      if (index < 0) continue;
      const cur = next[index]!;
      next[index] = {
        capabilityId: cur.capabilityId,
        surface:
          op.surface === "stage"
            ? "stage"
            : op.surface === "canvas"
              ? "canvas"
              : (cur.surface ?? "canvas"),
        x:
          typeof op.x === "number" && Number.isFinite(op.x)
            ? Math.round(clampPlacementNumber(op.x, 0, 100) * 10) / 10
            : cur.x,
        y:
          typeof op.y === "number" && Number.isFinite(op.y)
            ? Math.round(clampPlacementNumber(op.y, 0, 100) * 10) / 10
            : cur.y,
        size:
          typeof op.size === "number" && Number.isFinite(op.size)
            ? Math.min(80, Math.max(24, Math.round(op.size)))
            : cur.size,
        color:
          op.color !== undefined
            ? cleanPlacementColor(op.color, "#3dff73")
            : cur.color,
        label:
          typeof op.label === "string"
            ? op.label.trim()
              ? op.label.trim().slice(0, 80)
              : (resolvedLabel ?? cur.label)
            : cur.label,
      };
      continue;
    }
    if (resolvedLabel === undefined) continue;
    next = next.filter((p) => p.capabilityId !== op.capabilityId);
    const x = typeof op.x === "number" && Number.isFinite(op.x) ? op.x : 20;
    const y = typeof op.y === "number" && Number.isFinite(op.y) ? op.y : 40;
    const size =
      typeof op.size === "number" && Number.isFinite(op.size) ? op.size : 44;
    const color = cleanPlacementColor(op.color, "#3dff73");
    const label =
      typeof op.label === "string" && op.label.trim()
        ? op.label.trim().slice(0, 80)
        : resolvedLabel.slice(0, 80);
    next.push({
      capabilityId: op.capabilityId,
      surface: op.surface === "stage" ? "stage" : "canvas",
      x: Math.round(clampPlacementNumber(x, 0, 100) * 10) / 10,
      y: Math.round(clampPlacementNumber(y, 0, 100) * 10) / 10,
      size: Math.min(80, Math.max(24, Math.round(size))),
      color,
      label,
    });
  }
  return next.slice(0, 30);
}

export type CapabilityErrorCode =
  | "invalid-params"
  | "forbidden"
  | "busy"
  | "not-found"
  | "no-handler"
  | "save-failed"
  | "failed";

export type CapabilityResult =
  | {
      ok: true;
      changed: boolean;
      state?: unknown;
      ledger?: CapabilityLedger;
    }
  | {
      ok: false;
      error: {
        code: CapabilityErrorCode;
        message: string;
      };
    };

export interface CapabilityDescriptor {
  id: string;
  label: string;
  params: Record<string, CapabilityParamSpec>;
  permission: CapabilityPermission;
  /** Read-only current state for the host context / menu row / placement. */
  current: () => CapabilityState;
  /** Runs the existing host handler and resolves with its truthful result. */
  invoke: (params: Record<string, unknown>) => Promise<CapabilityResult>;
}

const registry = new Map<string, CapabilityDescriptor>();

export function registerCapability(descriptor: CapabilityDescriptor): void {
  registry.set(descriptor.id, descriptor);
}

export function unregisterCapability(descriptor: CapabilityDescriptor): void {
  if (registry.get(descriptor.id) === descriptor) {
    registry.delete(descriptor.id);
  }
}

export function getCapabilityDescriptor(
  id: string,
): CapabilityDescriptor | undefined {
  return registry.get(id);
}

export function isRegisteredCapability(id: string): boolean {
  return registry.has(id);
}

export function listCapabilities(): CapabilityDescriptor[] {
  return [...registry.values()];
}

function validateParams(
  descriptor: CapabilityDescriptor,
  params: Record<string, unknown>,
): string | null {
  for (const key of Object.keys(params)) {
    if (!(key in descriptor.params)) {
      return `Unknown parameter "${key}" for ${descriptor.id}.`;
    }
  }
  for (const [key, spec] of Object.entries(descriptor.params)) {
    const value = params[key];
    if (value === undefined || value === null) {
      if (spec.required) {
        return `Missing required parameter "${key}" for ${descriptor.id}.`;
      }
      continue;
    }
    if (spec.type === "enum") {
      if (typeof value !== "string" || !spec.values?.includes(value)) {
        return `Invalid value for "${key}" on ${descriptor.id}.`;
      }
    } else if (spec.type === "string") {
      if (
        typeof value !== "string" ||
        (spec.maxLength !== undefined && value.length > spec.maxLength)
      ) {
        return `Invalid value for "${key}" on ${descriptor.id}.`;
      }
    } else if (spec.type === "number") {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        return `Invalid value for "${key}" on ${descriptor.id}.`;
      }
    } else if (spec.type === "boolean") {
      if (typeof value !== "boolean") {
        return `Invalid value for "${key}" on ${descriptor.id}.`;
      }
    }
  }
  return null;
}

/** Validate id, caller permission, and params, then run the descriptor. */
export async function invokeCapability(
  id: string,
  params: Record<string, unknown> = {},
  opts?: { caller?: CapabilityCaller; explicitAsk?: boolean },
): Promise<CapabilityResult> {
  const descriptor = registry.get(id);
  if (!descriptor) {
    return {
      ok: false,
      error: { code: "not-found", message: `Unknown capability "${id}".` },
    };
  }
  const caller = opts?.caller ?? "user";
  if (caller === "observer" && !descriptor.permission.observer) {
    return {
      ok: false,
      error: {
        code: "forbidden",
        message: `${descriptor.label} cannot run from an observer comment.`,
      },
    };
  }
  if (caller === "agent" && !descriptor.permission.avatarSubset) {
    return {
      ok: false,
      error: {
        code: "forbidden",
        message: `${descriptor.label} is not in the orb's capability subset.`,
      },
    };
  }
  if (caller === "canvas" && !descriptor.permission.avatarSubset) {
    return {
      ok: false,
      error: {
        code: "forbidden",
        message: `${descriptor.label} is not available to canvas-authored controls.`,
      },
    };
  }
  if (
    caller !== "user" &&
    descriptor.permission.explicitAsk &&
    opts?.explicitAsk !== true
  ) {
    return {
      ok: false,
      error: {
        code: "forbidden",
        message: `${descriptor.label} needs an explicit ask before it can run.`,
      },
    };
  }
  const paramError = validateParams(descriptor, params ?? {});
  if (paramError) {
    return {
      ok: false,
      error: { code: "invalid-params", message: paramError },
    };
  }
  try {
    return await descriptor.invoke(params ?? {});
  } catch (err) {
    return {
      ok: false,
      error: {
        code: "failed",
        message: err instanceof Error ? err.message : String(err),
      },
    };
  }
}
