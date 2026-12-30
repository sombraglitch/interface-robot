// ---- The control registry: every control as plain data ----
// the user's call (2026-12-13): before the JSON-configurable
// interface idea, the interface itself gets organized. The
// audit found four overlapping control surfaces, controls that
// only existed while the camera was on (inside Panels), and no
// Settings home at all. The fix he picked — Option A, the
// four-tab menu — stands on this registry: every control is
// one plain-data entry { id, label, tab, kind, availability,
// shortcuts, protected }, and the menu sheet RENDERS from it.
// One home per control: the sheet is the complete, learnable
// map; the stage chips and the camera dropdown are shortcuts
// onto the same entries, never the only place a control lives.
//
// Availability is a rule, not a disappearance: a control that
// can't work right now stays visible, greyed, with a one-line
// reason ("Needs the live camera") — the sheet evaluates the
// rule against the app's state and words the reason.
//
// Protected entries are the guardrail the future JSON
// arrangement layer must honor: the chat chip, the menu button,
// and camera off keep their registry slots in the menu arrangement
// and can never be removed from it. They are tracked here even
// though they live on the stage ("stage" tab — the sheet renders
// only the four menu tabs), so the registry is the whole inventory,
// not just the sheet's slice of it.
//
// This file is deliberately plain data with no imports: it is
// the clean default arrangement the JSON layer rearranges
// (the stored `menu_arrangement` document - see orderedControls
// at the bottom), and it mirrors to the public repo as-is
// (the one-to-one rule — the Space and the repo share one
// codebase).

export type MenuTabId = "controls" | "camera" | "windows" | "settings";

/** Where a control's home is. "stage" entries live on the
 *  stage / chat bar as shortcuts and are tracked here so
 *  nothing exists only as a gesture or a chip. This is also the
 *  group list the stored menu arrangement covers. */
export const CONTROL_GROUPS = [
  "controls",
  "camera",
  "windows",
  "settings",
  "stage",
] as const;
export type ControlGroup = (typeof CONTROL_GROUPS)[number];
export type ControlTab = ControlGroup;

type ControlKind =
  | "toggle"
  | "action"
  | "selector"
  | "slider"
  | "navigation"
  | "gesture"
  | "voice"
  | "info";

/** When a control can work. Anything but "always" renders
 *  greyed with its reason while the rule isn't met — visible,
 *  never hidden. */
type AvailabilityRule =
  | "always"
  | "live-camera" // the real camera is running
  | "feed" // any feed is up (camera, photo, or video)
  | "video-source" // a picked video feed is up
  | "media-source"; // a picked photo/video feed is up

export type ControlDef = {
  id: string;
  label: string;
  tab: ControlTab;
  kind: ControlKind;
  availability: AvailabilityRule;
  /** Other surfaces that reach the same control — stage chips,
   *  the camera dropdown, gestures, voice. Shortcuts, never
   *  the only home. */
  shortcuts: string[];
  /** Never removed or reordered in the menu arrangement: the
   *  chat chip, the menu button, camera off. */
  protected?: boolean;
  /** Behind the Windows tab's Advanced collapsible. */
  advanced?: boolean;
  /** True when the value survives reopening the app (saved on
   *  the device or in storage); false/absent = this session
   *  only. The Settings rows say which. */
  persisted?: boolean;
};

export const MENU_TABS: { id: MenuTabId; label: string; hint: string }[] = [
  {
    id: "controls",
    label: "Controls",
    hint: "Live AI, the tracker, Panels, and the transcript — what the robot is doing right now.",
  },
  {
    id: "camera",
    label: "Camera",
    hint: "Everything about the feed. Greyed rows say what they need — nothing hides until the camera is on.",
  },
  {
    id: "windows",
    label: "Windows",
    hint: "Saved windows, the tool library, captures, and history. Code slots and canvas memory sit under Advanced.",
  },
  {
    id: "settings",
    label: "Settings",
    hint: "Preferences, each showing its current value. “Saved” rows stick between sessions; the rest reset when the app reopens.",
  },
];

export const CONTROL_REGISTRY: ControlDef[] = [
  // ---- Controls: what the robot is doing now ----
  {
    id: "live-ai",
    label: "Live AI",
    tab: "controls",
    kind: "toggle",
    availability: "always",
    shortcuts: ["Say “Live AI on/off”"],
  },
  {
    id: "tracker",
    label: "Tracker",
    tab: "controls",
    kind: "selector",
    availability: "feed",
    shortcuts: ["Stage chip (tap to cycle)", "Say “body tracking” / “next tracker”"],
  },
  {
    id: "panels",
    label: "Panels",
    tab: "controls",
    kind: "toggle",
    availability: "always",
    shortcuts: ["Say “show panels” / “hide panels”"],
  },
  {
    id: "transcript",
    label: "Transcript",
    tab: "controls",
    kind: "toggle",
    availability: "always",
    shortcuts: ["Transcript bar", "Say “show transcript” / “hide transcript”"],
    persisted: true,
  },

  // ---- Camera: the feed and everything about it ----
  {
    id: "camera-power",
    label: "Camera",
    tab: "camera",
    kind: "toggle",
    availability: "always",
    shortcuts: ["Camera chip dropdown", "Say “camera off” / “turn the camera on”"],
    protected: true,
  },
  {
    id: "selfie-flip",
    label: "Selfie camera",
    tab: "camera",
    kind: "toggle",
    availability: "always",
    shortcuts: ["Camera chip dropdown", "Say “selfie camera”"],
  },
  {
    id: "look",
    label: "Look",
    tab: "camera",
    kind: "action",
    availability: "always",
    shortcuts: ["Camera chip dropdown (eye)", "Say “look at this” / “scan this”"],
  },
  {
    id: "media",
    label: "Media",
    tab: "camera",
    kind: "action",
    availability: "always",
    shortcuts: ["Camera chip dropdown", "Say “media”"],
  },
  {
    id: "pause-resume",
    label: "Pause feed",
    tab: "camera",
    kind: "toggle",
    availability: "feed",
    shortcuts: ["Say “pause” / “resume”"],
  },
  {
    id: "flashlight",
    label: "Flashlight",
    tab: "camera",
    kind: "toggle",
    availability: "live-camera",
    shortcuts: ["Say “flashlight on/off”"],
  },
  {
    id: "hide-feed",
    label: "Hide feed",
    tab: "camera",
    kind: "toggle",
    availability: "live-camera",
    shortcuts: ["Stage chip (way back)", "Say “hide the camera feed”"],
  },
  {
    id: "restart-camera",
    label: "Restart camera",
    tab: "camera",
    kind: "action",
    availability: "feed",
    shortcuts: [],
  },
  {
    id: "live-camera-return",
    label: "Back to live camera",
    tab: "camera",
    kind: "action",
    availability: "media-source",
    shortcuts: ["Stage chip", "Say “live camera”"],
  },
  {
    id: "restart-video",
    label: "Restart video",
    tab: "camera",
    kind: "action",
    availability: "video-source",
    shortcuts: [],
  },

  // ---- Windows: saved work and where it lives ----
  {
    id: "window-dock",
    label: "Window dock",
    tab: "windows",
    kind: "navigation",
    availability: "always",
    shortcuts: ["Dock chip", "Pinch a window small"],
    persisted: true,
  },
  {
    id: "tool-library",
    label: "Tool library",
    tab: "windows",
    kind: "navigation",
    availability: "always",
    shortcuts: ["Swipe up on the orb, then tap the tool"],
    persisted: true,
  },
  {
    id: "saved-captures",
    label: "Saved captures",
    tab: "windows",
    kind: "navigation",
    availability: "always",
    shortcuts: ["Say “capture that and save it” to add one"],
    persisted: true,
  },
  {
    id: "history",
    label: "History",
    tab: "windows",
    kind: "navigation",
    availability: "always",
    shortcuts: [],
    persisted: true,
  },
  {
    id: "new-tab",
    label: "New tab",
    tab: "windows",
    kind: "action",
    availability: "always",
    shortcuts: ["Tab strip +", "Say “new tab”"],
  },
  {
    id: "terminal",
    label: "Terminal",
    tab: "windows",
    kind: "toggle",
    availability: "always",
    shortcuts: ["Terminal chip", "Say “open terminal” / “close terminal”"],
    persisted: true,
  },
  {
    id: "canvas-app",
    label: "Canvas app",
    tab: "windows",
    kind: "action",
    availability: "always",
    shortcuts: ["Detached canvas window (solid or overlay)"],
    persisted: true,
  },
  {
    id: "clear-overlay",
    label: "Clear overlay",
    tab: "windows",
    kind: "action",
    availability: "always",
    shortcuts: ["Say “clear overlays”"],
  },
  {
    id: "overlay-code",
    label: "Overlay code slots",
    tab: "windows",
    kind: "info",
    availability: "always",
    shortcuts: [],
    advanced: true,
    persisted: true,
  },
  {
    id: "canvas-memory",
    label: "Canvas memory",
    tab: "windows",
    kind: "info",
    availability: "always",
    shortcuts: [],
    advanced: true,
    persisted: true,
  },
  {
    id: "targeting-config",
    label: "Targeting config (JSON)",
    tab: "windows",
    kind: "info",
    availability: "always",
    shortcuts: [],
    advanced: true,
  },

  // ---- Settings: preferences with a home at last ----
  {
    id: "approval-gates",
    label: "Approval gates",
    tab: "settings",
    kind: "toggle",
    availability: "always",
    shortcuts: ["Say “approval gates on/off”"],
    persisted: true,
  },
  {
    id: "notifications",
    label: "Notifications",
    tab: "settings",
    kind: "toggle",
    availability: "always",
    shortcuts: ["Tap Enable to allow Web Push notifications (OpenCode approvals, done, failed)"],
    persisted: false,
  },
  {
    id: "voice-canvas",
    label: "Voice replies · canvas",
    tab: "settings",
    kind: "toggle",
    availability: "always",
    shortcuts: ["Say “voice off/on”"],
  },
  {
    id: "voice-chat",
    label: "Voice replies · chat",
    tab: "settings",
    kind: "toggle",
    availability: "always",
    shortcuts: ["Chat page header"],
  },
  {
    id: "react",
    label: "React",
    tab: "settings",
    kind: "toggle",
    availability: "always",
    shortcuts: ["Say “react on/off”"],
    persisted: true,
  },
  {
    id: "auto-label",
    label: "Auto label",
    tab: "settings",
    kind: "toggle",
    availability: "always",
    shortcuts: [],
  },
  {
    id: "hand-occlusion",
    label: "Hand occlusion",
    tab: "settings",
    kind: "toggle",
    availability: "always",
    shortcuts: ["Say “hand occlusion on/off”"],
  },
  {
    id: "canvas-clipboard",
    label: "Canvas clipboard",
    tab: "settings",
    kind: "toggle",
    availability: "always",
    shortcuts: [],
  },
  {
    id: "sections",
    label: "Section analysis",
    tab: "settings",
    kind: "toggle",
    availability: "always",
    shortcuts: ["Camera chip dropdown (clock)", "Say “section analysis” / “frame mode”"],
    persisted: true,
  },
  {
    id: "section-length",
    label: "Section length",
    tab: "settings",
    kind: "selector",
    availability: "always",
    shortcuts: ["Say “section length 12”"],
    persisted: true,
  },
  {
    id: "edge-threshold",
    label: "Edge threshold",
    tab: "settings",
    kind: "slider",
    availability: "always",
    shortcuts: ["Say “more sensitive” / “threshold 60”"],
  },
  {
    id: "wallpaper-intro",
    label: "Intro wallpaper",
    tab: "settings",
    kind: "selector",
    availability: "always",
    shortcuts: ["Ask the robot to restyle it"],
    persisted: true,
  },
  {
    id: "wallpaper-canvas",
    label: "Canvas wallpaper",
    tab: "settings",
    kind: "selector",
    availability: "always",
    shortcuts: ["Ask the robot to restyle it"],
    persisted: true,
  },
  {
    id: "dock-opens-as",
    label: "Dock opens as",
    tab: "settings",
    kind: "selector",
    availability: "always",
    shortcuts: ["Swipe up on the orb / tool to flip it"],
    persisted: true,
  },
  {
    id: "avatar-skin",
    label: "Avatar skin",
    tab: "settings",
    kind: "selector",
    availability: "always",
    shortcuts: ["Say “go retro” / “go 3D” / “back to the orb”"],
    persisted: true,
  },
  {
    id: "avatar-mute",
    label: "Avatar mute",
    tab: "settings",
    kind: "toggle",
    availability: "always",
    shortcuts: ["Avatar chip (☺)", "Say “mute the avatar” / “unmute the avatar”"],
    persisted: true,
  },
  {
    id: "orb-voice",
    label: "Orb voice",
    tab: "settings",
    kind: "toggle",
    availability: "always",
    shortcuts: [],
    persisted: true,
  },
  {
    id: "supervisor-status",
    label: "Supervisor status",
    tab: "settings",
    kind: "info",
    availability: "always",
    shortcuts: [],
  },
  {
    id: "chip-basket",
    label: "Chip basket",
    tab: "settings",
    kind: "action",
    availability: "always",
    shortcuts: [
      "Orb chips.basket put/take · basket.command hide/show/move/recolor",
      "Draggable tray and restore pill",
    ],
    persisted: true,
  },
  {
    id: "chip-positions-reset",
    label: "Reset chip positions",
    tab: "settings",
    kind: "action",
    availability: "always",
    shortcuts: ["Drag any chip, preview card, or the input bar anywhere"],
    persisted: true,
  },
  {
    id: "reset-all-settings",
    label: "Reset all settings",
    tab: "settings",
    kind: "action",
    availability: "always",
    shortcuts: [],
  },
  {
    id: "how-it-works",
    label: "How it works",
    tab: "settings",
    kind: "info",
    availability: "always",
    shortcuts: [],
  },

  // ---- Stage & gestures: tracked so nothing is gesture-only
  // in the inventory, even though these live on the stage.
  // The protected three are the arrangement guardrail. ----
  {
    id: "chat-chip",
    label: "Chat / canvas chip",
    tab: "stage",
    kind: "navigation",
    availability: "always",
    shortcuts: ["Drag to move it", "Menu → Settings → Chip basket"],
    protected: true,
    persisted: true,
  },
  {
    id: "menu-button",
    label: "Menu button",
    tab: "stage",
    kind: "navigation",
    availability: "always",
    shortcuts: ["Orb menu.command open/close/toggle"],
    protected: true,
  },
  {
    id: "dock-chip",
    label: "Dock chip",
    tab: "stage",
    kind: "navigation",
    availability: "always",
    shortcuts: ["Drag to move it"],
    persisted: true,
  },
  {
    id: "camera-chip",
    label: "Camera chip",
    tab: "stage",
    kind: "navigation",
    availability: "always",
    shortcuts: ["Drag to move it"],
    persisted: true,
  },
  {
    id: "terminal-chip",
    label: "Terminal chip",
    tab: "stage",
    kind: "toggle",
    availability: "always",
    shortcuts: ["Menu → Windows → Terminal", "Say “open terminal”"],
    persisted: true,
  },
  {
    id: "canvas-chip",
    label: "Canvas chip",
    tab: "stage",
    kind: "toggle",
    availability: "always",
    shortcuts: ["Drag to move it", "Menu → Windows → Canvas app"],
    persisted: true,
  },
  {
    id: "avatar-chip",
    label: "Avatar chip",
    tab: "stage",
    kind: "toggle",
    availability: "always",
    shortcuts: ["Drag to move it", "Menu → Settings → Avatar mute"],
    persisted: true,
  },
  {
    id: "robot-tap-talk",
    label: "Tap robot to talk",
    tab: "stage",
    kind: "gesture",
    availability: "always",
    shortcuts: [],
  },
  {
    id: "input-bar",
    label: "Input bar",
    tab: "stage",
    kind: "action",
    availability: "always",
    shortcuts: [
      "Drag the grip to move it",
      "Say “hide input bar” / “show input bar”",
    ],
    persisted: true,
  },
  {
    id: "preview-terminal",
    label: "Terminal preview",
    tab: "stage",
    kind: "action",
    availability: "always",
    shortcuts: ["Say “preview the terminal”", "Orb preview.command"],
    persisted: true,
  },
  {
    id: "preview-chat",
    label: "Chat preview",
    tab: "stage",
    kind: "action",
    availability: "always",
    shortcuts: ["Say “preview chat”", "Orb preview.command"],
    persisted: true,
  },
  {
    id: "preview-camera",
    label: "Camera preview",
    tab: "stage",
    kind: "action",
    availability: "always",
    shortcuts: ["Say “preview the camera”", "Orb preview.command"],
    persisted: true,
  },
  {
    id: "chat-map",
    label: "Wiring map (chat mode)",
    tab: "stage",
    kind: "toggle",
    availability: "always",
    shortcuts: ["Ask about the wiring in chat"],
  },
  {
    id: "swipe-orb-flip",
    label: "Swipe up on orb / tool",
    tab: "stage",
    kind: "gesture",
    availability: "always",
    shortcuts: ["Settings → Dock opens as"],
  },
  {
    id: "drag-chips",
    label: "Drag chips anywhere",
    tab: "stage",
    kind: "gesture",
    availability: "always",
    shortcuts: ["Settings → Reset chip positions"],
    persisted: true,
  },
  {
    id: "pinch-window-icon",
    label: "Pinch window to icon / drag to orb",
    tab: "stage",
    kind: "gesture",
    availability: "always",
    shortcuts: [],
  },
  {
    id: "pinch-zoom-pan",
    label: "Pinch zoom / pan overlay",
    tab: "stage",
    kind: "gesture",
    availability: "always",
    shortcuts: [],
  },
  {
    id: "tap-rectangle",
    label: "Tap a rectangle",
    tab: "stage",
    kind: "action",
    availability: "feed",
    shortcuts: ["Say “zoom into rectangle one”"],
  },
  {
    id: "capture-still",
    label: "Capture & save still",
    tab: "stage",
    kind: "voice",
    availability: "feed",
    shortcuts: ["Zoom / selection sheet", "Say “capture that and save it”"],
  },
  {
    id: "voice-commands",
    label: "Voice commands",
    tab: "stage",
    kind: "voice",
    availability: "always",
    shortcuts: ["Settings → How it works"],
  },
];

/** A stored arrangement: per group, the control order. The server owns the
 *  document (`menu_arrangement`) and normalizes it; protected controls are
 *  always present. */
export type MenuArrangement = {
  version: 1;
  tabs: Record<ControlGroup, string[]>;
};

/** One group's controls in arrangement order. Unknown ids are skipped, and
 *  controls the arrangement does not name (a new control) follow in registry
 *  order, so nothing ever disappears from the menu. */
export function orderedControls(
  group: ControlGroup,
  ids: readonly string[] | undefined,
): ControlDef[] {
  const inGroup = CONTROL_REGISTRY.filter((def) => def.tab === group);
  const byId = new Map(inGroup.map((def) => [def.id, def] as const));
  const out: ControlDef[] = [];
  for (const id of ids ?? []) {
    const def = byId.get(id);
    if (def && !out.includes(def)) out.push(def);
  }
  for (const def of inGroup) {
    if (!out.includes(def)) out.push(def);
  }
  return out;
}
