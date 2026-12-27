// The built-in capability catalog (Slice A batch one).
//
// One plain-data spec per invokable capability: stable id (the same id the
// existing command table uses), label, params, permission fence, and the
// ledger that owns its state. App registers each spec through defineCapability
// and supplies only current() + invoke() bound to the EXISTING handlers.
import {
  CAPABILITY_ERROR_CODES,
  type CapabilityErrorCode,
  type CapabilityPermission,
  type CapabilityParamSpec,
} from "./capability-bridge";
import { chatCommandMeta } from "./chat-commands";
import { menuCommandMeta } from "./menu-commands";
import { canvasCommandMeta } from "./canvas-commands";
import { inputbarCommandMeta } from "./inputbar-commands";

export type BuiltinCapabilityFamily =
  | "transcript"
  | "chat"
  | "canvas"
  | "menu"
  | "inputbar";

export interface CapabilityStateSemantics {
  activeMeans: string;
  inactiveMeans: string;
}

export interface CapabilityAckContract {
  includesState: boolean;
  includesChanged: boolean;
  errorCodes: readonly CapabilityErrorCode[];
}

export const STANDARD_CAPABILITY_ERROR_CODES: readonly CapabilityErrorCode[] =
  CAPABILITY_ERROR_CODES;

export const STANDARD_CAPABILITY_ACK: CapabilityAckContract = {
  includesState: true,
  includesChanged: true,
  errorCodes: STANDARD_CAPABILITY_ERROR_CODES,
};

/** Direct legacy-handler execution paths allowed outside the central
 *  catalog-driven handler map in App. Everything else must invoke through
 *  the capability bridge. */
export const CAPABILITY_SPECIAL_CASE_ALLOWLIST = [
  'chatCommandHandlers[next ? "chat.show" : "chat.hide"]()',
  'runCanvasCommandRef.current(next ? "canvas.hide" : "canvas.show")',
] as const;

export interface BuiltinCapabilitySpec {
  id: string;
  label: string;
  family: BuiltinCapabilityFamily;
  /** Whether this descriptor's target is the family's normal "on" state
   *  (show/open/visible) or the inverse (hide/close/hidden). `active` in
   *  current() and acks is true only when THIS descriptor's target is true. */
  target: "on" | "off";
  stateSemantics: CapabilityStateSemantics;
  params: Record<string, CapabilityParamSpec>;
  permission: CapabilityPermission;
  ledger: {
    table: string;
    key: string;
    persisted: boolean;
  };
  ack: CapabilityAckContract;
}

export interface BuiltinHostState {
  transcriptHidden: boolean;
  page: "canvas" | "chat";
  canvasHidden: boolean;
  menuOpen: boolean;
  inputBarHidden: boolean;
}

/** The family's normal "on" state. */
function familyOn(spec: BuiltinCapabilitySpec, state: BuiltinHostState): boolean {
  switch (spec.family) {
    case "transcript":
      return !state.transcriptHidden;
    case "chat":
      return state.page === "chat";
    case "canvas":
      return !state.canvasHidden;
    case "menu":
      return state.menuOpen;
    case "inputbar":
      return !state.inputBarHidden;
  }
}

/** Whether this descriptor's target state is currently true.
 *  Paired show/hide/open/close descriptors are active only when their OWN
 *  target is true: e.g. transcript.hide is active only when the transcript is
 *  hidden, and chat.hide only when the canvas page is active. */
export function capabilityActive(
  spec: BuiltinCapabilitySpec,
  state: BuiltinHostState,
): boolean {
  const on = familyOn(spec, state);
  return spec.target === "on" ? on : !on;
}

/** Compact per-id active map for hostContext (keeps every descriptor's own
 *  target semantics explicit to the model). */
export function capabilityHostContext(state: BuiltinHostState) {
  return {
    active: Object.fromEntries(
      BUILTIN_CAPABILITY_SPECS.map((spec) => [
        spec.id,
        capabilityActive(spec, state),
      ]),
    ) as Record<string, boolean>,
    state,
  };
}

const SAFE_UI_PERMISSION: CapabilityPermission = {
  explicitAsk: false,
  observer: false,
  avatarSubset: true,
  robotPasses: [],
};

const labelFor = (id: string): string =>
  chatCommandMeta(id)?.label ??
  menuCommandMeta(id)?.label ??
  canvasCommandMeta(id)?.label ??
  inputbarCommandMeta(id)?.label ??
  id;

export const BUILTIN_CAPABILITY_SPECS: readonly BuiltinCapabilitySpec[] = [
  {
    id: "transcript.show",
    label: labelFor("transcript.show"),
    family: "transcript",
    target: "on",
    stateSemantics: {
      activeMeans: "transcript shown",
      inactiveMeans: "transcript hidden",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: {
      table: "shell_layout",
      key: "chat.transcriptHidden",
      persisted: true,
    },
    ack: STANDARD_CAPABILITY_ACK,
  },
  {
    id: "transcript.hide",
    label: labelFor("transcript.hide"),
    family: "transcript",
    target: "off",
    stateSemantics: {
      activeMeans: "transcript hidden",
      inactiveMeans: "transcript shown",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: {
      table: "shell_layout",
      key: "chat.transcriptHidden",
      persisted: true,
    },
    ack: STANDARD_CAPABILITY_ACK,
  },
  {
    id: "transcript.toggle",
    label: labelFor("transcript.toggle"),
    family: "transcript",
    target: "on",
    stateSemantics: {
      activeMeans: "transcript shown/ON",
      inactiveMeans: "transcript hidden/OFF",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: {
      table: "shell_layout",
      key: "chat.transcriptHidden",
      persisted: true,
    },
    ack: STANDARD_CAPABILITY_ACK,
  },
  {
    id: "chat.show",
    label: labelFor("chat.show"),
    family: "chat",
    target: "on",
    stateSemantics: {
      activeMeans: "chat page open",
      inactiveMeans: "canvas page active",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: { table: "shell_layout", key: "chat.page", persisted: true },
    ack: STANDARD_CAPABILITY_ACK,
  },
  {
    id: "chat.hide",
    label: labelFor("chat.hide"),
    family: "chat",
    target: "off",
    stateSemantics: {
      activeMeans: "canvas page active",
      inactiveMeans: "chat page open",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: { table: "shell_layout", key: "chat.page", persisted: true },
    ack: STANDARD_CAPABILITY_ACK,
  },
  {
    id: "canvas.show",
    label: labelFor("canvas.show"),
    family: "canvas",
    target: "on",
    stateSemantics: {
      activeMeans: "canvas visible",
      inactiveMeans: "canvas hidden",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: { table: "shell_layout", key: "canvas.hidden", persisted: true },
    ack: STANDARD_CAPABILITY_ACK,
  },
  {
    id: "canvas.hide",
    label: labelFor("canvas.hide"),
    family: "canvas",
    target: "off",
    stateSemantics: {
      activeMeans: "canvas hidden",
      inactiveMeans: "canvas visible",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: { table: "shell_layout", key: "canvas.hidden", persisted: true },
    ack: STANDARD_CAPABILITY_ACK,
  },
  {
    id: "menu.open",
    label: labelFor("menu.open"),
    family: "menu",
    target: "on",
    stateSemantics: {
      activeMeans: "menu open",
      inactiveMeans: "menu closed",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: { table: "session", key: "menuOpen", persisted: false },
    ack: STANDARD_CAPABILITY_ACK,
  },
  {
    id: "menu.close",
    label: labelFor("menu.close"),
    family: "menu",
    target: "off",
    stateSemantics: {
      activeMeans: "menu closed",
      inactiveMeans: "menu open",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: { table: "session", key: "menuOpen", persisted: false },
    ack: STANDARD_CAPABILITY_ACK,
  },
  {
    id: "inputbar.hide",
    label: labelFor("inputbar.hide"),
    family: "inputbar",
    target: "off",
    stateSemantics: {
      activeMeans: "input bar hidden",
      inactiveMeans: "input bar visible",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: { table: "session", key: "inputBarHidden", persisted: false },
    ack: STANDARD_CAPABILITY_ACK,
  },
  {
    id: "inputbar.show",
    label: labelFor("inputbar.show"),
    family: "inputbar",
    target: "on",
    stateSemantics: {
      activeMeans: "input bar visible",
      inactiveMeans: "input bar hidden",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: { table: "session", key: "inputBarHidden", persisted: false },
    ack: STANDARD_CAPABILITY_ACK,
  },
];

export const BUILTIN_CAPABILITY_IDS: readonly string[] =
  BUILTIN_CAPABILITY_SPECS.map((spec) => spec.id);
