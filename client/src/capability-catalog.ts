// The built-in capability catalog (Slice A batches one through ten + user-only avatar mute).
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
import { previewCommandMeta } from "./preview-commands";
import { basketCommandMeta } from "./basket-commands";
import { dockCommandMeta } from "./dock-commands";
import { terminalCommandMeta } from "./terminal-commands";
import { cameraCommandMeta } from "./camera-commands";
import { overlayCommandMeta } from "./overlay-commands";
import { voiceCommandMeta } from "./voice-commands";
import { clipboardCommandMeta } from "./clipboard-commands";
import { chatmapCommandMeta } from "./chatmap-commands";
import { feedCommandMeta } from "./feed-commands";
import { avatarMuteCommandMeta } from "./avatar-mute-commands";

export type BuiltinCapabilityFamily =
  | "transcript"
  | "chat"
  | "canvas"
  | "menu"
  | "inputbar"
  | "preview-terminal"
  | "preview-chat"
  | "preview-camera"
  | "basket"
  | "dock"
  | "dock-library"
  | "dock-windows"
  | "terminal-window"
  | "tracking"
  | "camera-flash"
  | "panels"
  | "saved-captures"
  | "history"
  | "hand-occlusion"
  | "auto-label"
  | "voice-canvas"
  | "voice-chat"
  | "canvas-clipboard"
  | "chat-map"
  | "feed"
  | "avatar-mute";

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
  previewTerminalOpen: boolean;
  previewChatOpen: boolean;
  previewCameraOpen: boolean;
  trayHidden: boolean;
  dockOpen: boolean;
  dockMode: "windows" | "library";
  terminalOpen: boolean;
  activeTracker: "off" | "objects" | "hands" | "body";
  torchOn: boolean;
  deckOpen: boolean;
  capturesOpen: boolean;
  historyOpen: boolean;
  handOcclusion: boolean;
  autoLabelOn: boolean;
  voiceOn: boolean;
  chatAudioOn: boolean;
  canvasClipboardOn: boolean;
  chatMapOpen: boolean;
  /** False when source === "none": both feed descriptors are inactive. */
  feedAvailable: boolean;
  feedRunning: boolean;
  avatarMuted: boolean;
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
    case "preview-terminal":
      return state.previewTerminalOpen;
    case "preview-chat":
      return state.previewChatOpen;
    case "preview-camera":
      return state.previewCameraOpen;
    case "basket":
      return !state.trayHidden;
    case "dock":
      return state.dockOpen;
    case "dock-library":
      return state.dockOpen && state.dockMode === "library";
    case "dock-windows":
      return state.dockOpen && state.dockMode === "windows";
    case "terminal-window":
      return state.terminalOpen;
    case "tracking":
      // Any tracker running counts as watching. `trackingOn` alone is
      // only the objects tracker's gate, so it cannot carry this.
      return state.activeTracker !== "off";
    case "camera-flash":
      return state.torchOn;
    case "panels":
      return state.deckOpen;
    case "saved-captures":
      return state.capturesOpen;
    case "history":
      return state.historyOpen;
    case "hand-occlusion":
      return state.handOcclusion;
    case "auto-label":
      return state.autoLabelOn;
    case "voice-canvas":
      return state.voiceOn;
    case "voice-chat":
      return state.chatAudioOn;
    case "canvas-clipboard":
      return state.canvasClipboardOn;
    case "chat-map":
      return state.chatMapOpen;
    case "feed":
      return state.feedRunning;
    case "avatar-mute":
      return state.avatarMuted;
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
  // Explicit off-feed rule: with no feed (source === "none") both
  // feed.pause and feed.resume are inactive, whatever target they hold.
  if (spec.family === "feed" && !state.feedAvailable) return false;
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

/** User/stage-surface only: not in the orb's direct-talk subset
 *  (AVATAR_DOCK_COMMANDS is dock.open/close only — switching lists
 *  stays with the user/robot surfaces), so agent and canvas callers
 *  are refused by the bridge; stage placements invoke as "user". */
const USER_ONLY_PERMISSION: CapabilityPermission = {
  explicitAsk: false,
  observer: false,
  avatarSubset: false,
  robotPasses: [],
};

const labelFor = (id: string): string =>
  chatCommandMeta(id)?.label ??
  menuCommandMeta(id)?.label ??
  canvasCommandMeta(id)?.label ??
  inputbarCommandMeta(id)?.label ??
  previewCommandMeta(id)?.label ??
  basketCommandMeta(id)?.label ??
  dockCommandMeta(id)?.label ??
  terminalCommandMeta(id)?.label ??
  cameraCommandMeta(id)?.label ??
  overlayCommandMeta(id)?.label ??
  voiceCommandMeta(id)?.label ??
  clipboardCommandMeta(id)?.label ??
  chatmapCommandMeta(id)?.label ??
  feedCommandMeta(id)?.label ??
  avatarMuteCommandMeta(id)?.label ??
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
  // ---- Batch two: preview open/close families (view cards beside the
  // orb, never the surfaces themselves; fullscreen/move stay on the
  // preview command table only). Permission follows batch one: the
  // descriptor carries explicitAsk false while the orb sanitizer's
  // preview.command branch keeps requiring an explicit ask. ----
  {
    id: "preview.terminal.open",
    label: labelFor("preview.terminal.open"),
    family: "preview-terminal",
    target: "on",
    stateSemantics: {
      activeMeans: "terminal preview open beside the orb",
      inactiveMeans: "terminal preview closed",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: {
      table: "session",
      key: "terminalPreviewOpen",
      persisted: false,
    },
    ack: STANDARD_CAPABILITY_ACK,
  },
  {
    id: "preview.terminal.close",
    label: labelFor("preview.terminal.close"),
    family: "preview-terminal",
    target: "off",
    stateSemantics: {
      activeMeans: "terminal preview closed",
      inactiveMeans: "terminal preview open beside the orb",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: {
      table: "session",
      key: "terminalPreviewOpen",
      persisted: false,
    },
    ack: STANDARD_CAPABILITY_ACK,
  },
  {
    id: "preview.chat.open",
    label: labelFor("preview.chat.open"),
    family: "preview-chat",
    target: "on",
    stateSemantics: {
      activeMeans: "chat preview open beside the orb",
      inactiveMeans: "chat preview closed",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: { table: "session", key: "chatPreviewOpen", persisted: false },
    ack: STANDARD_CAPABILITY_ACK,
  },
  {
    id: "preview.chat.close",
    label: labelFor("preview.chat.close"),
    family: "preview-chat",
    target: "off",
    stateSemantics: {
      activeMeans: "chat preview closed",
      inactiveMeans: "chat preview open beside the orb",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: { table: "session", key: "chatPreviewOpen", persisted: false },
    ack: STANDARD_CAPABILITY_ACK,
  },
  {
    id: "preview.camera.open",
    label: labelFor("preview.camera.open"),
    family: "preview-camera",
    target: "on",
    stateSemantics: {
      activeMeans: "camera preview open beside the orb",
      inactiveMeans: "camera preview closed",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: {
      table: "session",
      key: "cameraPreviewOpen",
      persisted: false,
    },
    ack: STANDARD_CAPABILITY_ACK,
  },
  {
    id: "preview.camera.close",
    label: labelFor("preview.camera.close"),
    family: "preview-camera",
    target: "off",
    stateSemantics: {
      activeMeans: "camera preview closed",
      inactiveMeans: "camera preview open beside the orb",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: {
      table: "session",
      key: "cameraPreviewOpen",
      persisted: false,
    },
    ack: STANDARD_CAPABILITY_ACK,
  },
  // ---- Batch two: basket tray hide/retrieve (contents untouched;
  // move/recolor stay on the basket command table only). Same
  // explicit-ask pattern as preview: the basket.command sanitizer
  // branch stays authoritative for orb calls. ----
  {
    id: "basket.tray.hide",
    label: labelFor("basket.tray.hide"),
    family: "basket",
    target: "off",
    stateSemantics: {
      activeMeans: "basket tray hidden (restore pill showing)",
      inactiveMeans: "basket tray visible",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: { table: "chip_arrangement", key: "trayHidden", persisted: true },
    ack: STANDARD_CAPABILITY_ACK,
  },
  {
    id: "basket.tray.show",
    label: labelFor("basket.tray.show"),
    family: "basket",
    target: "on",
    stateSemantics: {
      activeMeans: "basket tray visible",
      inactiveMeans: "basket tray hidden (restore pill showing)",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: { table: "chip_arrangement", key: "trayHidden", persisted: true },
    ack: STANDARD_CAPABILITY_ACK,
  },
  // ---- Batch two: dock visibility. open/close are the orb's
  // view-only subset; library/windows switch the raised dock's list
  // (active only while the dock is open on that list) and stay
  // user/robot-surface only. ----
  {
    id: "dock.open",
    label: labelFor("dock.open"),
    family: "dock",
    target: "on",
    stateSemantics: {
      activeMeans: "dock open (raised)",
      inactiveMeans: "dock closed (put away)",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: { table: "session", key: "dockOpen", persisted: false },
    ack: STANDARD_CAPABILITY_ACK,
  },
  {
    id: "dock.close",
    label: labelFor("dock.close"),
    family: "dock",
    target: "off",
    stateSemantics: {
      activeMeans: "dock closed (put away)",
      inactiveMeans: "dock open (raised)",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: { table: "session", key: "dockOpen", persisted: false },
    ack: STANDARD_CAPABILITY_ACK,
  },
  {
    id: "dock.library",
    label: labelFor("dock.library"),
    family: "dock-library",
    target: "on",
    stateSemantics: {
      activeMeans: "dock open on the tool library list",
      inactiveMeans: "dock closed or showing saved windows",
    },
    params: {},
    permission: USER_ONLY_PERMISSION,
    ledger: { table: "shell_layout", key: "dock.mode", persisted: true },
    ack: STANDARD_CAPABILITY_ACK,
  },
  {
    id: "dock.windows",
    label: labelFor("dock.windows"),
    family: "dock-windows",
    target: "on",
    stateSemantics: {
      activeMeans: "dock open on the saved windows list",
      inactiveMeans: "dock closed or showing the tool library",
    },
    params: {},
    permission: USER_ONLY_PERMISSION,
    ledger: { table: "shell_layout", key: "dock.mode", persisted: true },
    ack: STANDARD_CAPABILITY_ACK,
  },
  // ---- Batch three (audit-narrowed): the terminal window's own
  // show/put-away view pair only. Keystrokes, session spawn, and
  // every other terminal-window command stay off the descriptor
  // surface (see the checklist's batch-three audit notes); the
  // terminal service's kill/shutdown/restart/sleep lifecycle is
  // supervisor-owned and approval-gated at the host boundary,
  // never a capability. ----
  {
    id: "terminal.show",
    label: labelFor("terminal.show"),
    family: "terminal-window",
    target: "on",
    stateSemantics: {
      activeMeans: "terminal window open (showing)",
      inactiveMeans: "terminal window put away",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: { table: "session", key: "terminalOpen", persisted: false },
    ack: STANDARD_CAPABILITY_ACK,
  },
  {
    id: "terminal.putAway",
    label: labelFor("terminal.putAway"),
    family: "terminal-window",
    target: "off",
    stateSemantics: {
      activeMeans: "terminal window put away",
      inactiveMeans: "terminal window open (showing)",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: { table: "session", key: "terminalOpen", persisted: false },
    ack: STANDARD_CAPABILITY_ACK,
  },
  // ---- Batch four (audit-narrowed): the two stop-direction camera/
  // tracking ops only. Every wake/hide/watch/look/lens/flash-on verb
  // (camera.on/off, selfie/rear, flashOn, hideFeed/showFeed, look,
  // tracker.objects/hands/body, tracking.on) stays off the descriptor
  // surface — those stay on the instructed-pass orders and the orb's
  // explicit-ask-only camera.on/off channel (see the checklist's
  // batch-four audit notes). A descriptor here may only STOP: it can
  // never wake the camera, hide the feed, start watching, or snap a
  // hidden still. ----
  {
    id: "tracking.off",
    label: labelFor("tracking.off"),
    family: "tracking",
    target: "off",
    stateSemantics: {
      activeMeans: "tracking off (no tracker watching)",
      inactiveMeans: "a tracker is running (objects, hands, or body)",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: { table: "session", key: "activeTracker", persisted: false },
    ack: STANDARD_CAPABILITY_ACK,
  },
  {
    id: "camera.flashOff",
    label: labelFor("camera.flashOff"),
    family: "camera-flash",
    target: "off",
    stateSemantics: {
      activeMeans: "flashlight off",
      inactiveMeans: "flashlight on",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: { table: "session", key: "torchOn", persisted: false },
    ack: STANDARD_CAPABILITY_ACK,
  },
  // ---- Batch five: the Panels deck show/hide pair only (the
  // inspector deck under the stage, Controls tab's Panels row).
  // Same SAFE_UI pattern as batches one–three: the descriptor
  // carries explicitAsk false, and the orb sanitizer's
  // menu.command branch (menu.open/close/toggle only — panels ids
  // are NOT in AVATAR_MENU_COMMANDS) stays authoritative, so the
  // orb gains nothing. Session state only; deckOpenRef backs
  // current() so the ack reads host truth synchronously. ----
  {
    id: "panels.show",
    label: labelFor("panels.show"),
    family: "panels",
    target: "on",
    stateSemantics: {
      activeMeans: "panels deck shown",
      inactiveMeans: "panels deck hidden",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: { table: "session", key: "deckOpen", persisted: false },
    ack: STANDARD_CAPABILITY_ACK,
  },
  {
    id: "panels.hide",
    label: labelFor("panels.hide"),
    family: "panels",
    target: "off",
    stateSemantics: {
      activeMeans: "panels deck hidden",
      inactiveMeans: "panels deck shown",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: { table: "session", key: "deckOpen", persisted: false },
    ack: STANDARD_CAPABILITY_ACK,
  },
  // ---- Batch six: the Saved captures and History overlays, open/close
  // pairs only. Delete, clear, and the media picker are deliberately NOT
  // descriptors (no delete/clear/media-picker actions). Same SAFE_UI
  // pattern as batches one–five: the orb sanitizer has no overlay ids, so
  // the orb gains nothing, and observer stays false. Session state only;
  // showCapturesRef/showHistoryRef back current() so acks read host truth
  // synchronously. ----
  {
    id: "captures.open",
    label: labelFor("captures.open"),
    family: "saved-captures",
    target: "on",
    stateSemantics: {
      activeMeans: "saved captures gallery open",
      inactiveMeans: "saved captures gallery closed",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: { table: "session", key: "showCaptures", persisted: false },
    ack: STANDARD_CAPABILITY_ACK,
  },
  {
    id: "captures.close",
    label: labelFor("captures.close"),
    family: "saved-captures",
    target: "off",
    stateSemantics: {
      activeMeans: "saved captures gallery closed",
      inactiveMeans: "saved captures gallery open",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: { table: "session", key: "showCaptures", persisted: false },
    ack: STANDARD_CAPABILITY_ACK,
  },
  {
    id: "history.open",
    label: labelFor("history.open"),
    family: "history",
    target: "on",
    stateSemantics: {
      activeMeans: "asked-regions history open",
      inactiveMeans: "asked-regions history closed",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: { table: "session", key: "showHistory", persisted: false },
    ack: STANDARD_CAPABILITY_ACK,
  },
  {
    id: "history.close",
    label: labelFor("history.close"),
    family: "history",
    target: "off",
    stateSemantics: {
      activeMeans: "asked-regions history closed",
      inactiveMeans: "asked-regions history open",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: { table: "session", key: "showHistory", persisted: false },
    ack: STANDARD_CAPABILITY_ACK,
  },
  // ---- Batch seven (stop-direction singles only):
  // tracking.handOcclusionOff, tracking.autoLabelOff, voice.canvasOff,
  // voice.chatOff. There are NO on/enable counterparts by design.
  // Same SAFE_UI pattern as earlier batches: the orb sanitizer has none
  // of these ids (fences unchanged), observer stays false, and each is
  // session-only state whose current() reads the live ref. ----
  {
    id: "tracking.handOcclusionOff",
    label: labelFor("tracking.handOcclusionOff"),
    family: "hand-occlusion",
    target: "off",
    stateSemantics: {
      activeMeans: "hand occlusion off",
      inactiveMeans: "hand occlusion on (default)",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: { table: "session", key: "handOcclusion", persisted: false },
    ack: STANDARD_CAPABILITY_ACK,
  },
  {
    id: "tracking.autoLabelOff",
    label: labelFor("tracking.autoLabelOff"),
    family: "auto-label",
    target: "off",
    stateSemantics: {
      activeMeans: "tracking auto labels off",
      inactiveMeans: "tracking auto labels on (default)",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: { table: "session", key: "autoLabelOn", persisted: false },
    ack: STANDARD_CAPABILITY_ACK,
  },
  {
    id: "voice.canvasOff",
    label: labelFor("voice.canvasOff"),
    family: "voice-canvas",
    target: "off",
    stateSemantics: {
      activeMeans: "canvas voice replies off",
      inactiveMeans: "canvas voice replies on",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: { table: "session", key: "voiceOn", persisted: false },
    ack: STANDARD_CAPABILITY_ACK,
  },
  {
    id: "voice.chatOff",
    label: labelFor("voice.chatOff"),
    family: "voice-chat",
    target: "off",
    stateSemantics: {
      activeMeans: "chat voice replies off",
      inactiveMeans: "chat voice replies on",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: { table: "session", key: "chatAudioOn", persisted: false },
    ack: STANDARD_CAPABILITY_ACK,
  },
  // ---- Batch eight: two session-only view/preference pairs over existing
  // setters — the canvas clipboard menu (canvas-clipboard row) and the chat
  // wiring map (chat-map row). Same SAFE_UI pattern as earlier batches: the
  // orb sanitizer has none of these ids (fences unchanged), observer stays
  // false, and current() reads live refs. No server action or migration. ----
  {
    id: "clipboard.on",
    label: labelFor("clipboard.on"),
    family: "canvas-clipboard",
    target: "on",
    stateSemantics: {
      activeMeans: "canvas clipboard menu on",
      inactiveMeans: "canvas clipboard menu off",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: {
      table: "session",
      key: "canvasClipboardOn",
      persisted: false,
    },
    ack: STANDARD_CAPABILITY_ACK,
  },
  {
    id: "clipboard.off",
    label: labelFor("clipboard.off"),
    family: "canvas-clipboard",
    target: "off",
    stateSemantics: {
      activeMeans: "canvas clipboard menu off",
      inactiveMeans: "canvas clipboard menu on",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: {
      table: "session",
      key: "canvasClipboardOn",
      persisted: false,
    },
    ack: STANDARD_CAPABILITY_ACK,
  },
  {
    id: "chatmap.show",
    label: labelFor("chatmap.show"),
    family: "chat-map",
    target: "on",
    stateSemantics: {
      activeMeans: "wiring map shown in chat",
      inactiveMeans: "wiring map hidden",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: { table: "session", key: "chatMapOpen", persisted: false },
    ack: STANDARD_CAPABILITY_ACK,
  },
  {
    id: "chatmap.hide",
    label: labelFor("chatmap.hide"),
    family: "chat-map",
    target: "off",
    stateSemantics: {
      activeMeans: "wiring map hidden",
      inactiveMeans: "wiring map shown in chat",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: { table: "session", key: "chatMapOpen", persisted: false },
    ack: STANDARD_CAPABILITY_ACK,
  },
  // ---- Batch nine: the feed pause/resume pair only (the Camera tab's
  // Pause feed row) over the existing running state/setter. Explicit
  // off-feed rule: when source === "none" both descriptors are inactive
  // and invoking either is an honest no-op — never wakes the camera or
  // starts a feed. Same SAFE_UI pattern as earlier batches: the orb
  // sanitizer has none of these ids, observer stays false, and current()
  // reads live refs. ----
  {
    id: "feed.pause",
    label: labelFor("feed.pause"),
    family: "feed",
    target: "off",
    stateSemantics: {
      activeMeans: "feed paused",
      inactiveMeans: "feed running (or no feed)",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: { table: "session", key: "running", persisted: false },
    ack: STANDARD_CAPABILITY_ACK,
  },
  {
    id: "feed.resume",
    label: labelFor("feed.resume"),
    family: "feed",
    target: "on",
    stateSemantics: {
      activeMeans: "feed running",
      inactiveMeans: "feed paused or no feed",
    },
    params: {},
    permission: SAFE_UI_PERMISSION,
    ledger: { table: "session", key: "running", persisted: false },
    ack: STANDARD_CAPABILITY_ACK,
  },
  // ---- User-only avatar mute: the orb's owner switch. USER_ONLY_PERMISSION
  // (avatarSubset:false) refuses canvas, agent, and observer callers in the
  // bridge; only caller "user" (user surface / stage placement) can invoke.
  // Ledger is shell_layout.avatar.muted (persisted); Robot layout orders still
  // cannot carry avatar.muted. No server action or migration. ----
  {
    id: "avatar.muteOn",
    label: labelFor("avatar.muteOn"),
    family: "avatar-mute",
    target: "on",
    stateSemantics: {
      activeMeans: "avatar muted (voice, all bubbles, and observer comments off)",
      inactiveMeans: "avatar unmuted (voice and bubbles normal)",
    },
    params: {},
    permission: USER_ONLY_PERMISSION,
    ledger: { table: "shell_layout", key: "avatar.muted", persisted: true },
    ack: STANDARD_CAPABILITY_ACK,
  },
  {
    id: "avatar.muteOff",
    label: labelFor("avatar.muteOff"),
    family: "avatar-mute",
    target: "off",
    stateSemantics: {
      activeMeans: "avatar unmuted (voice and bubbles normal)",
      inactiveMeans: "avatar muted (voice, all bubbles, and observer comments off)",
    },
    params: {},
    permission: USER_ONLY_PERMISSION,
    ledger: { table: "shell_layout", key: "avatar.muted", persisted: true },
    ack: STANDARD_CAPABILITY_ACK,
  },
];

export const BUILTIN_CAPABILITY_IDS: readonly string[] =
  BUILTIN_CAPABILITY_SPECS.map((spec) => spec.id);

/** Descriptors restricted to user surfaces / host stage placements:
 *  `avatarSubset: false` makes the bridge refuse canvas, agent, and observer
 *  callers, so only a user tapping the host stage placement may invoke them.
 *  Derived from the catalog so newly registered user-only descriptors are
 *  covered automatically. */
export const BUILTIN_USER_ONLY_CAPABILITY_IDS: readonly string[] =
  BUILTIN_CAPABILITY_SPECS.filter(
    (spec) => spec.permission.avatarSubset === false,
  ).map((spec) => spec.id);

/** Whether `id` is a registered user-only descriptor. */
export function isUserOnlyCapabilityId(id: string): boolean {
  const trimmed = id.trim();
  return BUILTIN_CAPABILITY_SPECS.some(
    (spec) =>
      spec.id === trimmed && spec.permission.avatarSubset === false,
  );
}
