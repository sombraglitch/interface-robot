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

/** One placed capability control on the freeform canvas or the host stage.
 *  Generic placements live in `shell_layout.capabilities.placements` with
 *  x/y/size/color/label; user-only entries are canonical host-slot
 *  declarations with only capabilityId, surface:"stage", accent, size token,
 *  and zone (see client/src/host-slot.ts). */
export interface CapabilityPlacement {
  capabilityId: string;
  /** "canvas" (default) belongs to the freeform canvas layer and hides/shows
   *  with canvasHidden; "stage" renders on the stage/host layer. */
  surface?: "canvas" | "stage";
  x?: number;
  y?: number;
  /** Generic placements use px; host slots use the semantic "md" | "lg". */
  size?: number | "md" | "lg";
  color?: string;
  label?: string;
  /** Host-slot semantic tokens (user-only declarations only). */
  accent?: "accent" | "pin" | "danger" | "neutral";
  zone?: string;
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
      const curX = typeof cur.x === "number" ? cur.x : 20;
      const curY = typeof cur.y === "number" ? cur.y : 40;
      const curSize = typeof cur.size === "number" ? cur.size : 44;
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
            : curX,
        y:
          typeof op.y === "number" && Number.isFinite(op.y)
            ? Math.round(clampPlacementNumber(op.y, 0, 100) * 10) / 10
            : curY,
        size:
          typeof op.size === "number" && Number.isFinite(op.size)
            ? Math.min(80, Math.max(24, Math.round(op.size)))
            : curSize,
        color:
          op.color !== undefined
            ? cleanPlacementColor(op.color, "#3dff73")
            : (cur.color ?? "#3dff73"),
        label:
          typeof op.label === "string"
            ? op.label.trim()
              ? op.label.trim().slice(0, 80)
              : (resolvedLabel ?? cur.label ?? "")
            : (cur.label ?? resolvedLabel ?? ""),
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

export const CAPABILITY_ERROR_CODES: readonly CapabilityErrorCode[] = [
  "invalid-params",
  "forbidden",
  "busy",
  "not-found",
  "no-handler",
  "save-failed",
  "failed",
];

export interface CapabilityStateSemantics {
  activeMeans: string;
  inactiveMeans: string;
}

export interface CapabilityAckContract {
  includesState: boolean;
  includesChanged: boolean;
  errorCodes: readonly CapabilityErrorCode[];
}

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
  /** Plain-language meaning of current().active true and false. */
  stateSemantics: CapabilityStateSemantics;
  /** Which ledger owns this descriptor's state and whether it persists. */
  persistence: CapabilityLedger;
  /** What a successful ack and an error result guarantee. */
  ack: CapabilityAckContract;
  /** Read-only current state for the host context / menu row / placement. */
  current: () => CapabilityState;
  /** Runs the existing host handler and resolves with its truthful result. */
  invoke: (params: Record<string, unknown>) => Promise<CapabilityResult>;
}

/** The descriptor checklist every registered capability must satisfy. */
export const CAPABILITY_DESCRIPTOR_CHECKLIST = [
  "id",
  "label",
  "params",
  "permission.explicitAsk",
  "permission.observer",
  "permission.avatarSubset",
  "permission.robotPasses",
  "stateSemantics.activeMeans",
  "stateSemantics.inactiveMeans",
  "persistence.table",
  "persistence.persisted",
  "ack.includesState",
  "ack.includesChanged",
  "ack.errorCodes",
  "current",
  "invoke",
] as const;

/** Create and validate one capability descriptor. Rejects a descriptor missing
 *  any checklist item instead of silently registering a half-wired control. */
export function defineCapability(
  spec: CapabilityDescriptor,
): CapabilityDescriptor {
  if (typeof spec.id !== "string" || !spec.id.trim()) {
    throw new Error("Capability descriptor needs a non-empty id.");
  }
  if (typeof spec.label !== "string" || !spec.label.trim()) {
    throw new Error(`Capability ${spec.id} needs a non-empty label.`);
  }
  if (spec.params == null || typeof spec.params !== "object") {
    throw new Error(`Capability ${spec.id} needs a params object.`);
  }
  for (const flag of ["explicitAsk", "observer", "avatarSubset"] as const) {
    if (typeof spec.permission?.[flag] !== "boolean") {
      throw new Error(`Capability ${spec.id} needs permission.${flag} boolean.`);
    }
  }
  if (!Array.isArray(spec.permission.robotPasses)) {
    throw new Error(`Capability ${spec.id} needs permission.robotPasses array.`);
  }
  if (
    typeof spec.stateSemantics?.activeMeans !== "string" ||
    !spec.stateSemantics.activeMeans.trim() ||
    typeof spec.stateSemantics?.inactiveMeans !== "string" ||
    !spec.stateSemantics.inactiveMeans.trim()
  ) {
    throw new Error(
      `Capability ${spec.id} needs non-empty stateSemantics.activeMeans and stateSemantics.inactiveMeans.`,
    );
  }
  if (
    !spec.persistence ||
    typeof spec.persistence.table !== "string" ||
    !spec.persistence.table.trim() ||
    typeof spec.persistence.persisted !== "boolean"
  ) {
    throw new Error(
      `Capability ${spec.id} needs persistence.table and persistence.persisted.`,
    );
  }
  if (
    !spec.ack ||
    spec.ack.includesState !== true ||
    spec.ack.includesChanged !== true ||
    !Array.isArray(spec.ack.errorCodes) ||
    spec.ack.errorCodes.length === 0 ||
    spec.ack.errorCodes.some(
      (code) => !CAPABILITY_ERROR_CODES.includes(code),
    )
  ) {
    throw new Error(
      `Capability ${spec.id} needs ack.includesState/includesChanged true and valid ack.errorCodes.`,
    );
  }
  if (typeof spec.current !== "function") {
    throw new Error(`Capability ${spec.id} needs a current() function.`);
  }
  if (typeof spec.invoke !== "function") {
    throw new Error(`Capability ${spec.id} needs an invoke() function.`);
  }
  return { ...spec };
}

const registry = new Map<string, CapabilityDescriptor>();

export function registerCapability(descriptor: CapabilityDescriptor): void {
  const existing = registry.get(descriptor.id);
  if (existing && existing !== descriptor) {
    throw new Error(`Capability "${descriptor.id}" is already registered.`);
  }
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
