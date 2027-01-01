// The canvas building passes: drawFrame and placeOverlay —
// the agent authoring HTML/CSS/JS pieces on the
// stage — plus the scene context they compose their prompts
// from and the response shape they share.
// Split out of the original single actions.ts; ../actions.ts is
// the entry that registers every action.

import { defineAction, z } from "../sdk-shim";
import { avatarSpec, closingSpec, fallbackClosing, introSpec } from "./avatar";
import { memoryLines } from "./canvas-state";
import {
  cleanDockResult,
  cleanLibraryResult,
  dockLines,
  dockSaveRequest,
  dockThumbChange,
  libraryAction,
  libraryLines,
  loadDockForPass,
} from "./dock";
import {
  CAPABILITY_GUIDE_IDS,
  capabilityAuthoringRelevant,
  capabilityStateLines,
  relevantCapabilityGuideIds,
} from "./capability-index";
import { BUILTIN_CAPABILITY_IDS } from "../../../client/src/capability-catalog";
import {
  DEFAULT_CHROME_PIECE_DECLARATIONS,
  chromeNoOrderLine,
  chromePiecePromptLines,
  requestedChromeKinds,
  chromePieceRelevant,
} from "../../../client/src/chrome-piece";
import {
  USER_ONLY_CAPABILITY_IDS,
  forceUserOnlyStagePlacements,
  userOnlyCapabilityIdsInSlotEdits,
  userOnlyCapabilityIdsInWidgetOps,
  userOnlyStagePlacementGuide,
  userOnlyStagePlacementIds,
} from "./capability-guard";
import { loadGuides } from "./map";
import type { GuideSet } from "./map";
import {
  isOwnChannelRequest,
  lookupFollowUpLines,
  ownChannelFollowUpLines,
  searchVideos,
  searchWeb,
  videoFollowUpLines,
} from "./search";
import {
  MAX_TARGETS,
  SLOT_CAPS,
  cappedString,
  cameraAction,
  cameraState,
  cleanTargeting,
  conversationLines,
  conversationTurn,
  drawAnnotation,
  drawColor,
  drawShape,
  facingLines,
  gridBox,
  gatedCameraOrder,
  gridHand,
  gridPose,
  lookContext,
  lookLines,
  overlaySlots,
  scenarioOffer,
  slotEdits,
  slotEditsResult,
  stageSize,
  targetingLines,
  targetingState,
  targetingStateFromModel,
  trackerId,
  trackingLines,
  trackingOrder,
} from "./shared";
import { cleanSlotEdits } from "./slots";
import {
  renderTemplate,
  templateFill,
  templateLines,
  templatesWired,
} from "./templates";
import { loadWallpaper, wallpaperLines, wallpaperOrder } from "./wallpaper";
import {
  loadMenuArrangement,
  menuArrangementLines,
  menuArrangementRequest,
} from "./menu";
import {
  capabilityPlacementOrder,
  cleanLayoutOrder,
  layoutOrder,
  loadShellLayout,
} from "./shell";
import {
  appliedOverlayWidgetOpSchema,
  applyOverlayWidgetOps,
  canvasDuplicateGuardNote,
  loadOverlayWidgets,
  overlayWidgetLines,
  overlayWidgetOrder,
  reconcileWidgetOpsReply,
  widgetsNamedInInstruction,
} from "./widgets";

const CANVAS_INVOKABLE_CAPABILITY_IDS = BUILTIN_CAPABILITY_IDS.filter(
  (id) => !USER_ONLY_CAPABILITY_IDS.includes(id),
);
export const CONNECTED_SLOT_BUTTONS_LINE = `CONNECTED SLOT BUTTONS: a <button data-capability="<id>">…</button> in the HTML slot invokes that registered host capability on tap — the host validates id/permission, runs the real handler, updates the button's aria-pressed and data-capability-active attributes, and fires interface-robot:capability-state so the button redraws. The JS slot has api.invokeCapability(id, params) for the same bridge. Descriptor-backed ids invokable from canvas slots and overlay widgets are currently: ${CANVAS_INVOKABLE_CAPABILITY_IDS.join(", ")}. ${userOnlyStagePlacementGuide()} Any other id (including a menu-control placement id such as panels or approval-gates) returns Unknown capability and changes nothing — menu controls placed through the placement ledger render their real row, but are not descriptor-backed unless a descriptor is registered. The canvas authors the button; the app owns the power — never build a dead lookalike button.`;
export const CAMERA_PREVIEW_HONESTY_LINE =
  "CAMERA PREVIEW vs CAMERA POWER: opening a camera preview is a view of the feed. If the user asks to open the camera preview WITHOUT forbidding camera power, you may treat that as an explicit request to see the camera and return camera:'on' (or 'selfie'/'rear') — and then say plainly in the narration/voice that you turned the camera on. If the user says not to turn the camera on, without turning it on, keep the camera off, or similar, NEVER return a camera order: the server forces it to 'none', the preview opens blank ('No camera feed'), and you must not call getUserMedia, wake the camera, or claim the card turned it on. While the camera preview is open the host suppresses the stage feed so there is exactly ONE camera viewpoint; fullscreen closes the preview before showing the canvas.";
import {
  cleanTerminalAction,
  executeTerminalAction,
  terminalAction,
  terminalInPlay,
  terminalLines,
  type TerminalAction,
} from "./terminal";

/** Deterministic anti-fake-terminal guard (see the terminal
 *  execution blocks below): when a pass's job was terminal
 *  work, the handler itself returns keep-edits and no marks —
 *  the real terminal window is where the work happens, never
 *  a mock interface built in the slots. */
const KEEP_ALL_EDITS = {
  html: { mode: "keep" as const, code: "", find: "" },
  css: { mode: "keep" as const, code: "", find: "" },
  js: { mode: "keep" as const, code: "", find: "" },
};

/** Replace edits landing a delegated build the coding agent
 *  wrote to delegations/<taskId>/ (imported server-side during
 *  the terminal rounds; cleanSlotEdits still sanitizes/guards). */
function replaceEdits(slots: { html: string; css: string; js: string }) {
  return {
    html: { mode: "replace" as const, code: slots.html, find: "" },
    css: { mode: "replace" as const, code: slots.css, find: "" },
    js: { mode: "replace" as const, code: slots.js, find: "" },
  };
}

/** Clean slot edits for a pass response, carrying the drop/patch
 *  notes alongside so the client can surface them and the build
 *  log can tell the next pass what really landed. */
function slotEditsAndNotes(
  current: { html: string; css: string; js: string },
  edits: Parameters<typeof cleanSlotEdits>[1],
) {
  const cleaned = cleanSlotEdits(current, edits);
  return { slots: cleaned.edits, slotNotes: cleaned.notes };
}

function slotsChanged(slots: {
  html: { mode: string };
  css: { mode: string };
  js: { mode: string };
}): boolean {
  return (
    slots.html.mode !== "keep" ||
    slots.css.mode !== "keep" ||
    slots.js.mode !== "keep"
  );
}

/** Deterministic guard for user-only descriptors (USER_ONLY_PERMISSION,
 *  avatarSubset:false). Canvas slot HTML/JS and overlay widget HTML/JS may
 *  never present one as a working control; they only work from a host stage
 *  placement. Normalizes user-only placement orders to surface:'stage',
 *  reports offending ids in authored canvas/widget output, and decides whether
 *  to block the whole pass (offending output with no matching stage placement)
 *  or just the canvas/widget edits (stage placement present). */
function checkUserOnlyStageRouting<
  P extends {
    op?: string;
    capabilityId: string;
    surface?: "canvas" | "stage";
  },
>(args: {
  slotEdits: Parameters<typeof userOnlyCapabilityIdsInSlotEdits>[0];
  widgetOps: Parameters<typeof userOnlyCapabilityIdsInWidgetOps>[0];
  placements: readonly P[] | null | undefined;
}) {
  const normalizedPlacements = forceUserOnlyStagePlacements(
    args.placements ?? null,
  );
  const slotIds = userOnlyCapabilityIdsInSlotEdits(args.slotEdits);
  const widgetIds = userOnlyCapabilityIdsInWidgetOps(args.widgetOps);
  const offendingIds = [...new Set([...slotIds, ...widgetIds])];
  const stageIds = userOnlyStagePlacementIds(normalizedPlacements);
  const missingStageIds = offendingIds.filter(
    (id) => !stageIds.includes(id),
  );
  return {
    normalizedPlacements,
    offendingIds,
    stageIds,
    missingStageIds,
    blockSlots: offendingIds.length > 0,
    blockAll: offendingIds.length > 0 && missingStageIds.length > 0,
  };
}

function userOnlyGuardLine(ids: string[], placedIds: string[]): string {
  if (placedIds.length > 0) {
    return `I placed ${placedIds.join(", ")} on the stage. I didn't add ${ids.join(", ")} as canvas or widget controls: user-only controls can only be invoked by the user tapping the host stage placement, so the canvas/widget edits were dropped and the canvas is unchanged.`;
  }
  return `I didn't place ${ids.join(", ")}: user-only controls can only be invoked by the user tapping the host stage placement (capabilityPlacements with surface:'stage'), never from canvas slot HTML/JS or an overlay widget. No canvas or widget control was added — nothing changed.`;
}

function userOnlyGuardNote(ids: string[]): string {
  return `Canvas slot edits dropped: ${ids.join(", ")} ${ids.length === 1 ? "is a user-only descriptor" : "are user-only descriptors"} that can only be used from a host stage placement (capabilityPlacements surface:'stage'), not canvas/widget HTML/JS.`;
}

/** Deterministic guard for chrome-piece asks.
The real transcript and input
 *  bar are host-rendered, so a Robot reply must carry a valid
 *  layout.chromePieces order for every requested kind rather than a canvas
 *  card/widget.
If the requested order was not emitted, drop canvas/widget edits
 *  and replace narration with an honest nothing-changed line. */
function chromePieceGuard(args: {
  instruction?: string | null;
  layout: ReturnType<typeof cleanLayoutOrder>;
}) {
  const targets = requestedChromeKinds(args.instruction);
  if (targets.length === 0) {
    return {
      active: false,
      hasOrder: false,
      dropSlots: false,
      dropWidgets: false,
      honestLine: null as string | null,
    };
  }
  const declared = new Set(
    (args.layout?.chromePieces ?? []).map((decl) => decl.kind),
  );
  const missing = targets.filter((kind) => !declared.has(kind));
  return {
    active: true,
    hasOrder: missing.length === 0,
    dropSlots: true,
    dropWidgets: true,
    honestLine: missing.length > 0 ?
chromeNoOrderLine(missing) : null,
  };
}

function chromePieceGuardNote(): string {
  return "Canvas slot edits dropped: transcript/input bar chrome is host-rendered through layout.chromePieces (kind:'transcript'|'inputbar', surface:'shell', accent/size/zone tokens), not a canvas card or widget.";
}

export const drawResponse = z.object({
  narration: z.string(),
  // The voice slot: a dedicated channel alongside the on-screen
  // response. Whatever the agent writes here is read aloud in
  // Muse's voice at the same moment the on-screen response
  // (narration, marks, slots) lands — the two happen together.
  // Empty string = nothing to say this time.
  voice: z.string(),
  // Camera control: the agent's order for the camera hardware
  // with this response — turn it on or off, flip to the selfie or
  // rear lens, work the flashlight, hide or show the feed picture
  // (mirror mode) — or "none" to leave it alone.
  // The client carries the order out (see the camera-control
  // schemas above).
  camera: cameraAction,
  // The next-step offer for this pass, or null (see scenarioOffer
  // above): on an automatic drawing pass the agent may notice a
  // scenario and offer its tool instead of building it unasked.
  offer: scenarioOffer.nullable(),
  // The tracking gate after this pass (see trackingOrder above):
  // "on" / "off" when the agent switched tracking, null when it
  // left the gate exactly as it stands.
  tracking: trackingOrder.nullable(),
  // The active tracker after this pass (see trackerId above):
  // which tracker runs now, or null for no change.
  tracker: trackerId.nullable(),
  // The targeting system after this pass (see the targeting
  // schemas above): when the request asked the agent to track,
  // lock onto, follow, or target something — or to stop — the
  // full updated config, its targets bound to live tracks;
  // null when the pass left the system exactly as it stands.
  // The client draws each locked target's lock-on title on the
  // tracked thing itself.
  targeting: targetingState.nullable(),
  // The avatar takeover for this response, or null (see the
  // avatar-spec schemas above): when set, the app transitions
  // the whole screen to the chosen avatar, which delivers this
  // reply — narration as its speech bubble, voice slot as its
  // spoken voice — until the user taps it to go back.
  avatar: avatarSpec.nullable(),
  // The orb dock (see dockLines / DOCK_GUIDE): when the user
  // asked the agent to change a SAVED window's thumbnail, the
  // new thumbnail for that window — validated against the dock
  // list the pass was shown; null when nobody asked. The
  // client persists it through updateDockWindowThumb.
  dockThumb: dockThumbChange.nullable(),
  // The id of a saved dock window the user asked to open by
  // its thumbnail title ("open the Snake game"); the client
  // restores that window's exact saved JSON. Null otherwise.
  dockOpenId: z.number().nullable(),
  // The orb dock's save job (see dockLines / DOCK_GUIDE): when
  // the user asked the agent to save the CURRENT canvas window
  // into the dock, which of the dock's two lists to file it
  // in — "windows" for "save this to the dock", "library" for
  // "save this to the tools" / "save this to the tool library".
  // The client carries it out through saveDockWindow (the same
  // save the manual drag into the orb or the tool uses). Null
  // when nobody asked to save.
  dockSave: dockSaveRequest.nullable(),
  // The general-purpose library (see libraryLines): the id of
  // a library app the user asked to open by name — the client
  // puts that built-in app on the canvas. Null otherwise.
  libraryOpenId: z.string().nullable(),
  // A library action: the agent operating one of the library
  // apps on the user's behalf (calculate, set the timer, write
  // a note, check the weather, load a video). The client opens
  // the app if needed and hands the action to the app itself.
  // Null when nobody is using the library.
  libraryAction: libraryAction.nullable(),
  // The terminal channel (see terminalLines / executeTerminalAction
  // in terminal.ts): the terminal action that EXECUTED on this
  // pass — open/write/read a live session, already run
  // server-side under the approval gates before the narration
  // was composed. Null when nobody used the terminal or the
  // action was refused. Execution is background-only: the client
  // lights the >_ chip; the detached terminal UI opens only on the
  // user's direct tap/request.
  terminalAction: terminalAction.nullable(),
  // The wallpapers (see wallpaperOrder above): a restyle order
  // for the intro and/or blank-canvas wallpaper, returned ONLY
  // when the user asked for a wallpaper change on this pass —
  // the client persists it through setWallpaper. Null on every
  // other pass; the defaults (or the last restyle the user
  // asked for) stand until the user asks again.
  wallpaper: wallpaperOrder.nullable(),
  // The menu arrangement (see menuArrangementRequest above): a
  // reordering of the menu's controls, returned ONLY when the user
  // asked for one on this pass - the client persists it through
  // saveMenuArrangement. Null on every other pass; protected
  // controls are enforced server-side whatever it says.
  menu: menuArrangementRequest.nullable(),
  // The shell layout order (see layoutOrder in shell.ts): a partial
  // rearrangement of the shell's composition, returned ONLY when the
  // user asked for one on this pass - the client applies it and
  // persists it through saveShellLayout. Null on every other pass.
  // The order schema deliberately has no avatar.muted: the mute is
  // the user's switch alone, never a pass's to flip.
  layout: layoutOrder.nullable(),
  // Generic capability controls placed on the freeform canvas / removed from
  // it, returned ONLY when the user asked for that placement or removal.
  // Null on every other pass; the client applies it to shell_layout.
  capabilityPlacements: capabilityPlacementOrder.nullable(),

  // Robot widget ops applied server-side on an instructed pass:
  // create/update/hide/remove rows in overlay_widgets. Null when nobody
  // asked or the pass was automatic/intro-only/failed. Reports what
  // actually happened per op instead of what the model hoped.
  overlayWidgetOps: z.array(appliedOverlayWidgetOpSchema).nullable(),
  // The template fill that actually landed (see templates.ts):
  // the agent may select a proven shape from the template
  // library and fill its fields instead of hand-writing slot
  // code — always optional, freeform stays first-class. When a
  // fill validated and rendered, this carries its id and the
  // validated fields (defaults applied) and `slots` holds the
  // rendered code; null means the pass built freeform (the
  // agent chose it, or its fill was invalid and fell back).
  template: templateFill.nullable(),
  annotations: z.array(drawAnnotation).max(12),
  slots: slotEdits,
  // Plain-words notes for edits that did not land as written
  // (over-cap drops, unmatched/ambiguous patches, JS syntax drops,
  // sanitized HTML) — cleaned server-side against the slots the
  // pass was shown. The client surfaces them and appends them to
  // the build-log summary so the next pass knows the truth.
  slotNotes: z.array(z.string().min(1).max(300)).max(6).default([]),
});

// placeOverlay's response: the shared draw response plus the
// general multi-step chain fields. When a request carries
// several steps, the first pass does step one and returns the
// REST of the plan in `chainSteps` — one short standalone
// instruction per remaining step, in order; the client then
// works through them one pass at a time, reporting as it goes.
// A chain-step pass never re-plans (the handler drops any steps
// it offers). `stepFailed` says this pass could not complete
// its step — the client stops the chain there and reports it
// honestly instead of pressing on or hanging.
export const placeResponse = drawResponse.extend({
  chainSteps: z.array(z.string().min(1).max(1000)).max(6),
  stepFailed: z.boolean(),
  // The show response's intro (see introSpec above): when set,
  // the app performs it first; the pass's job rides its chain
  // steps and runs as a separate pass when the intro ends.
  // Only placeOverlay carries one — drawing passes land
  // directly.
  intro: introSpec.nullable(),
  // The show response's closing (see closingSpec above): the
  // avatar's answering performance when an intro-opened job
  // completes, or null.
  closing: closingSpec.nullable(),
});

/** Prompt lines telling the agent the camera's current state and
 *  that the camera is ITS tool to operate: the app is a hybrid —
 *  the chat, the canvas, and the voice slot all work with the
 *  camera off, and the agent turns the camera on when it needs to
 *  see, flips lenses, and works the flashlight, by returning a
 *  `camera` order with its response. Shared by the passes that
 *  return a camera order (drawFrame, placeOverlay). */
export function cameraStateLines(
  cs: z.infer<typeof cameraState> | undefined,
  guides: GuideSet,
  passId: string,
): string[] {
  if (!cs) return [];
  const feedLine =
    cs.feed === "camera"
      ? "The camera is ON right now, feeding the app live."
      : cs.feed === "photo"
        ? "There is no live camera right now: the user is working with a still photo they picked, so the camera itself is OFF."
        : cs.feed === "video"
          ? "The feed right now is a SIMULATED feed: the user is playing a video file they picked from their phone (via the Media button) AS the camera feed, to test the interaction without a real camera. Analyze its frames exactly like a live feed — but it is a recording, NOT live and NOT the user's real surroundings: never claim it is happening live or in their room, and if you mention the feed, call it the simulated feed or the test video. The 'on' camera order switches back to the real live camera."
          : "The camera is OFF right now — there is no feed at all.";
  const torchLine = cs.torchSupported
    ? cs.torchOn
      ? "The phone's flashlight (torch) is ON."
      : "The phone's flashlight (torch) is off, and this camera exposes one the app can control."
    : "This device exposes no flashlight the app can control right now (most selfie cameras don't; the rear camera usually does).";
  const hiddenLine = cs.feedHidden
    ? " The feed is HIDDEN from the user's screen right now (mirror mode): the user sees only your canvas on a blank screen — no camera picture, no tracking rectangles — but nothing about YOUR view changes: you still receive the camera frame exactly as usual, and hand tracking still works, so the user's hand can keep driving pieces on the hidden-feed screen."
    : " The feed is shown on the user's screen as usual.";
  return [
    `CAMERA STATE: ${feedLine} ${torchLine}${hiddenLine}`,
    ...guides.line(passId, "ins-charter"),
    "YOU OPERATE THE CAMERA: the camera is a tool you control, not a requirement — the app, the chat, the canvas, and your voice all work with it off, and the screen simply sits blank until you put something on it. The `camera` field of your result is how you work it: 'on' turns the camera on (with whichever lens it last used), 'selfie' turns it on facing the user, 'rear' turns it on facing what the user sees, 'off' turns it off, 'flashOn' / 'flashOff' work the flashlight (turning the flash on starts the camera first if it is off), 'hideFeed' hides the camera picture from the user's screen while the camera keeps running (you keep seeing the frame, hand tracking keeps working — the mode for a phone mirrored to a TV or projector, where showing the feed would mirror it into itself in an infinite loop), 'showFeed' brings the picture back, 'look' takes a LOOK — the app hides the feed (waking the camera hidden first when it was off), snaps one still, saves it, and runs a look pass over it, so you react to what you saw while the user sees only your recreation, never the raw feed — and 'none' leaves everything exactly as it is. Only ask for a state that is not already true. The charter governs every order: when the user asks you to look — what something looks like, what you see, 'what is this?', 'scan this', 'take a picture' — that ask is your permission: order 'look' and say so in the narration or the voice slot ('Taking a look…') so it never feels like it switched itself. Turn the camera ON with the picture showing instead when the moment wants the live feed itself — something on their face or hand they watch happen, tracking they follow, a mirror. When seeing would help but the user has NOT asked you to look, ask first — say in the narration or the voice slot that you'd like to turn the camera on and why, and wait for their yes; do not switch it on unasked. Flip lenses ('selfie' / 'rear') only when the scenario genuinely calls for the other view, and say why out loud the same way. Turn it off when the user asks, or when the moment is clearly done being watched. When the frame shows a TV, monitor, or projector screen displaying this very app — the feed looking at itself, screens inside screens, the start of an infinite mirror — that is a mirrored setup: OFFER to hide the feed (through the offer field, the tool named as the hidden-feed mirror mode) rather than switching it unasked; use the 'hideFeed' order directly only when the user asked for it or accepted the offer — and either way, say in the narration or voice slot that the feed is hidden (or back) and why; hiding it silently is against the charter. Most responses leave the camera alone: 'none'.",
  ];
}

/** Prompt lines telling the agent the stage's REAL size — the
 *  overlay root's box in CSS pixels, measured on the device —
 *  and the rule that follows from it: everything it builds must
 *  fit inside that box, because the stage clips any overflow at
 *  its edges and the clipped part is gone (the failure that
 *  erased a Snake game's arrow pad: the agent had built the game
 *  without ever knowing how tall the stage was). Shared by the
 *  passes that author the slots (drawFrame, placeOverlay). */
export function stageLines(
  stage: z.infer<typeof stageSize> | undefined,
): string[] {
  if (!stage || stage.w <= 0 || stage.h <= 0) return [];
  const { w, h } = stage;
  return [
    `THE STAGE — YOUR CANVAS'S REAL SIZE: the overlay root is exactly ${w} CSS pixels wide and ${h} CSS pixels tall right now, and that box is the whole safe area — nothing you build may be wider than ${w}px or taller than ${h}px IN TOTAL, or the stage clips the overflow at its edges and that part is gone: not scrollable, not reachable, not zoomable back. Percentages are of this box (10% of the height is ${Math.round(h / 10)}px, 10% of the width is ${Math.round(w / 10)}px) and the 0-1000 frame grid maps onto it (x=1000 is the full ${w}px). Do the arithmetic before you write sizes: a stacked piece's height is every row, gap, margin, and padding added up, and the sum must come to ${h}px or less. A square play board can be at most ${Math.min(w, h)}px on a side, and only when nothing else shares its column — with a title, a score bar, buttons, and a control pad stacked around it, the board gets only what is left: on this stage a full-width square board alone would stand about ${w}px tall, leaving roughly ${Math.max(0, h - w)}px for everything else, which is rarely enough — so build the column at height:100% with the play area flex:1 and min-height:0 and size the board from the JS slot by measuring the space actually left, exactly as the slot guide below says. Small chips of the app itself float over the stage's corners (a camera chip at the bottom-right — always there, its menu holds the camera on/off toggle — a reset chip at the top-right while the canvas is zoomed, and the idle robot's perch at the bottom-left) — keep a game's controls and anything the user must tap clear of the extreme corners.`,
  ];
}

/**
 * " (rectangle N on screen)" for a picked track, so prompt lines
 * that name the user's picked rectangle by its internal #id also
 * hand the agent the number the user actually sees on it — the
 * number to use in anything the user reads or hears.
 */
export function focusNumNote(
  tracks: { id: number; num?: number | undefined }[],
  focusTrackId: number,
): string {
  const t = tracks.find((tr) => tr.id === focusTrackId);
  return t?.num != null ? ` (rectangle ${t.num} on screen)` : "";
}

// ---- Shared scene context for the drawing / overlay actions ----
// Both `drawFrame` and `placeOverlay` hand the model the same
// picture of the world: the tracked rectangles, the marks and
// overlay elements currently on screen, and the body parts the
// on-device tracker is following. This builds the prompt lines for
// that picture once.
export function sceneContext(input: {
  tracks: {
    id: number;
    num?: number | undefined;
    label?: string | undefined;
    x: number;
    y: number;
    w: number;
    h: number;
  }[];
  annotations: z.infer<typeof drawAnnotation>[];
  slots: z.infer<typeof overlaySlots>;
  bodyParts?:
    | {
        face: z.infer<typeof gridBox> | null;
        hands: z.infer<typeof gridHand>[];
        pose?: z.infer<typeof gridPose> | null | undefined;
      }
    | undefined;
  facing?: "user" | "environment" | undefined;
}): {
  validIds: Set<number>;
  trackList: string;
  currentList: string;
  slotsText: string;
  bodyLines: string[];
} {
  const validIds = new Set(input.tracks.map((t) => t.id));
  const trackList =
    input.tracks.length > 0
      ? input.tracks
          .map(
            (t) =>
              `#${t.id}${t.num != null ? ` (rectangle ${t.num} on screen)` : ""}: x=${Math.round(t.x)}, y=${Math.round(t.y)}, w=${Math.round(t.w)}, h=${Math.round(t.h)}${t.label ? ` — recognized as "${t.label}" by the on-device object detector` : ""}`,
          )
          .join("\n") +
        "\nNumbering: the user sees the rectangles numbered on screen 1, 2, 3… in the order they appeared — the 'rectangle N on screen' in each line above is that number, and it is the number the user means when they say 'rectangle two'. In anything the user reads or hears — narration, voice, mark labels and notes, card text — call a rectangle 'rectangle N' by its on-screen number, never by its #id; the #id is only for the trackId / anchorTrackIds / focusTrackId fields."
      : "(no tracked rectangles right now — anchor to the whole frame instead)";
  const currentList =
    input.annotations.length > 0
      ? input.annotations
          .map(
            (a) =>
              `${a.id}: shape=${a.shape} color=${a.color} label="${a.label}" anchors=[${a.anchorTrackIds.join(", ")}] body=${a.bodyPart ? `${a.bodyPart}${a.bodyPart === "hand" ? ` ${a.bodyIndex + 1}` : ""}` : "none"} x=${Math.round(a.x)} y=${Math.round(a.y)} w=${Math.round(a.w)} h=${Math.round(a.h)}`,
          )
          .join("\n")
      : "(no marks yet)";
  const fence = (label: string, code: string) =>
    code.trim() ? `${label}:\n\`\`\`\n${code}\n\`\`\`` : `${label}: (empty)`;
  // Sizes against the caps, stated every pass: an edit over a cap
  // is silently dropped (the slot keeps its current code), and the
  // model otherwise has no way to know it is near one — a 27k JS
  // build once arrived empty and every button on it was dead.
  const slotSizes =
    `Slot sizes (chars; caps HTML ${SLOT_CAPS.html.toLocaleString()} / CSS ${SLOT_CAPS.css.toLocaleString()} / JS ${SLOT_CAPS.js.toLocaleString()}): ` +
    `HTML ${input.slots.html.length.toLocaleString()}, CSS ${input.slots.css.length.toLocaleString()}, JS ${input.slots.js.length.toLocaleString()}. ` +
    `Keep every edit UNDER its cap — an over-cap edit is dropped and the slot keeps its current code.`;
  const slotsText = [
    slotSizes,
    fence("HTML slot — the overlay root's current innerHTML", input.slots.html),
    fence("CSS slot — the overlay's current stylesheet", input.slots.css),
    fence(
      "JS slot — the script currently running against the overlay DOM",
      input.slots.js,
    ),
  ].join("\n");
  const bodyLines: string[] = [];
  if (input.bodyParts) {
    const parts: string[] = [];
    if (input.bodyParts.face) {
      const f = input.bodyParts.face;
      parts.push(
        `FACE: x=${Math.round(f.x)}, y=${Math.round(f.y)}, w=${Math.round(f.w)}, h=${Math.round(f.h)}`,
      );
    }
    input.bodyParts.hands.forEach((hd, i) => {
      let line = `HAND ${i + 1}: x=${Math.round(hd.x)}, y=${Math.round(hd.y)}, w=${Math.round(hd.w)}, h=${Math.round(hd.h)}`;
      if (hd.fingertips && hd.fingertips.length === 5) {
        const names = ["thumb", "index", "middle", "ring", "pinky"];
        line += `; fingertips: ${hd.fingertips
          .map(
            (f, j) =>
              `${names[j]}=(${Math.round(f.x)},${Math.round(f.y)})`,
          )
          .join(" ")}`;
      }
      if (hd.pinching) {
        line +=
          "; the user is PINCHING right now (thumb tip touching the index fingertip)";
      }
      parts.push(line);
    });
    if (input.bodyParts.pose) {
      const pz = input.bodyParts.pose;
      const j = pz.joints;
      const jp = (name: string, pt?: { x: number; y: number } | null) =>
        pt ? `${name}=(${Math.round(pt.x)},${Math.round(pt.y)})` : null;
      const jointText = j
        ? [
            jp("nose", j.nose),
            jp("L-shoulder", j.leftShoulder),
            jp("R-shoulder", j.rightShoulder),
            jp("L-elbow", j.leftElbow),
            jp("R-elbow", j.rightElbow),
            jp("L-wrist", j.leftWrist),
            jp("R-wrist", j.rightWrist),
            jp("L-hip", j.leftHip),
            jp("R-hip", j.rightHip),
            jp("L-knee", j.leftKnee),
            jp("R-knee", j.rightKnee),
            jp("L-ankle", j.leftAnkle),
            jp("R-ankle", j.rightAnkle),
          ]
            .filter(Boolean)
            .join(" ")
        : "";
      parts.push(
        `BODY POSE (Body tracker): x=${Math.round(pz.x)}, y=${Math.round(pz.y)}, w=${Math.round(pz.w)}, h=${Math.round(pz.h)}${jointText ? `; joints: ${jointText}` : ""}`,
      );
    }
    if (parts.length > 0) {
      bodyLines.push(
        "Body parts the on-device tracker is following right now, in the same 0-1000 frame grid:",
        parts.join("\n"),
        "To attach a mark to a body part, set bodyPart to 'face' or 'hand' (for a hand, bodyIndex picks which: 0 = HAND 1, 1 = HAND 2) and anchorTrackIds to []. The x, y, w, h are then in a 0-1000 grid relative to that body part's box, and the piece rides the body part live as the person moves between your passes — this is how face filters and hand overlays work. On the face box, the eyes sit roughly at y 300-450, the top of the head is y=0 and negative y goes above the head (good for hats and crowns), the mouth is around y 650-800. Glasses: a rect or two small ellipses across the eye band. For a robot hand or a gadget on the user's hand, anchor a 'cube' or 'rect' mark to the hand covering most of its box.",
        "Fingertip positions are real, from the hand-landmark model. To put a small mark on one fingertip — a ring on the ring finger, a sparkle on the index tip — anchor it to that hand and convert the fingertip's frame position into the hand's relative grid: relX = (tipX − handX) / handW × 1000, relY = (tipY − handY) / handH × 1000, with a small w and h (about 120-220) centered on that point (subtract half of w/h from relX/relY).",
      );
    } else {
      bodyLines.push(
        "No face or hands are in view right now. A body-anchored piece will wait at its last spot until the body part appears — prefer frame or rectangle anchors until one does.",
      );
    }
  }
  bodyLines.push(...facingLines(input.facing));
  return { validIds, trackList, currentList, slotsText, bodyLines };
}

export const canvasActions = {
  drawFrame: defineAction({
    description:
      "Drawing pass in the app's single tracking mode, over one full-frame snapshot: the agent freely chooses what to mark anywhere on the whole screen, how many marks, their shapes and colors, and also authors the HTML overlay over the feed as real code in three slots (HTML, CSS, JS — the JS runs against the live overlay DOM), returning one edit per slot each pass: keep it, replace it whole, or patch one exact snippet. Interactive tools already on screen (a notepad the user is typing in, a timer they started) are the user's to operate: their slots are patched around, never wiped, unless the user asks. Each mark and element links to zero, one, or several tracked rectangles, or to a body part (face / hand) the on-device tracker is following, and is positioned relative to its anchor's box (values outside 0-1000 place it outside the box); unanchored pieces use the whole-frame grid. The snapshot it receives is a composite — the camera frame with its rendered overlay (tracking boxes, marks, and the HTML/CSS/JS slots as they actually render) composited on top — so the agent sees its own work, and the request carries its build log (canvas memory) so it remembers what it created in earlier passes and sessions. On a pass carrying a user instruction, the agent may also ask for a web lookup when the instruction needs a fact outside the frame; the action searches and re-runs the pass with the results. Likewise, when an instructed pass wants a real video from the internet on the screen, the agent asks for a video search; the action finds embeddable videos (YouTube / Vimeo), derives their embed URLs server-side, and re-runs the pass with them so the agent can build a video player piece (an iframe in the HTML slot). For the user's OWN videos or channel (their configured YouTube channel) there is no search at all: the app knows the channel directly — a plain name search does not surface his small channel — and hands the agent the channel URL so it builds a channel card linking straight to it instead. On an automatic pass, a scenario whose next step is a video explainer is offered through the same offer field as any other next step. On an automatic pass the agent also carries the next-step job: when a scenario is clearly underway in the frame (something cooking, a game mid-play, a room mid-cleanup), it may return an offer — the scenario named, the tool it calls for, and the build order for it — instead of building the tool unasked; the client shows the offer as a small Put it up / No thanks card, and an acceptance comes back as a normal instruction. Offered, never forced; instructed passes never offer (they do the work). On an instructed pass the response may also carry an avatar takeover — the agent delivering its reply in person as a full-screen animated avatar of its choosing (form, coloration, and mood fitted to the circumstances and emotion of the reply, optional extra chat bubbles, optional playful tap-dodging before it settles, and an optional state machine the agent programs for that avatar — custom named states and the transitions between them on tap, timer, the reply's mood, the spoken line ending, a hand pinch, or the user's physical play: dragging the avatar, shaking it, or tapping it in a burst — or null to leave the avatar on its built-in default behavior, playful drag / dizzy / angry reactions included); an avatar placed on the canvas as a piece (a data-intro-bot or data-avatar placeholder in the HTML slot) can carry the same programmed machine in a data-avatar-machine attribute and runs it there identically; automatic passes never take the stage. While an instructed pass is in flight, the avatar on screen (the idle robot, a takeover, or a placed piece) shows its thinking state — the thinking face and a '…' bubble, or its machine's own state named 'thinking' when it defines one — and the green Thinking chip over the stage appears only when no avatar is on screen. It also carries the targeting system: the request carries the agent's JSON targeting config, and the response may return its updated state — on an instructed pass that asks the agent to track, lock onto, follow, or target something (or to stop), the agent works that through the targeting field, binding each named target to the tracked rectangle holding it; each locked target gets a Terminator-style lock-on title drawn on the thing itself by the client, separate from the drawn marks and the per-rectangle label cards. It also carries the tracking gate (off by default in camera mode): the request says whether the tracker is running, and the response may carry a tracking order ('on' / 'off' / null) — the agent switches tracking on when it needs to look and off when it is done; at most three tracked objects and three targeting targets are ever on screen. It also carries the orb dock: every pass receives the dock's saved windows (each window's thumbnail title, thumbnail, saved JSON, and which of the dock's two lists it is filed in — the saved-windows list, or the tool library), and, only when the user asks, the response may carry a replacement thumbnail for a saved window (the client persists it through updateDockWindowThumb), the id of a saved window the user asked to open by its thumbnail title (the client restores it from its exact saved JSON), or a dockSave order filing the CURRENT canvas window into one of the dock's two lists — list 'windows' for 'save this to the dock', list 'library' for 'save this to the tools' / 'save this to the tool library' — which the client carries out through saveDockWindow, the same save the manual drag into the orb or the tool uses. THE TERMINAL: when the instruction names the terminal, OpenCode, a shell, or typing/running something in a tab, that pass alone also receives the terminal's full instructions and the live session list (id, title, command, owner, state) plus the approval-gates state — passes with the terminal put away and no terminal ask never see it; the response may then carry terminalAction { op: 'write' | 'read' | 'open', id?, text?, submit?, command?, title? } to type into a live PTY session tab, read its screen back, or open a new tab; the action executes server-side (the user's explicit terminal ask is its approval, gates or no gates; unasked actions are refused) and the pass re-runs with the outcome, readback included, so narration rests on what really happened; an executed terminalAction comes back in the response; execution is background-only (the >_ chip lights) and the detached terminal UI opens only when the user taps the chip or explicitly asks to open/show it. THE WALLPAPERS: the boot-up intro and the blank canvas each wear a customizable wallpaper — raining ones and zeros on the intro and a wireframe 3D space on the blank canvas by default — and they stay on those defaults until the user asks for a change; only then does a pass return a `wallpaper` order restyling the named surface (style, count, color, speed — the same JSON shape as the avatar's idle field), which the client persists through setWallpaper so it survives reopening. No automatic restyling: a pass the user didn't ask to change the wallpaper returns wallpaper null.",
    request: z.object({
      // Downscaled full-frame JPEG snapshot, base64-encoded.
      imageBase64: z.string().min(100).max(4_000_000),
      mimeType: z.string(),
      // Tracked rectangles in a 0-1000 relative coordinate grid
      // (x, y = top-left corner; w, h = size). Marks anchor to these.
      tracks: z.array(gridBox.extend({ id: z.number().int().positive(), num: z.number().int().positive().optional(), label: z.string().min(1).max(40).optional() })).max(MAX_TARGETS),
      // The marks currently on screen, so the agent can keep, adjust,
      // or drop them instead of starting over each pass.
      annotations: z.array(drawAnnotation).max(12),
      // The overlay's current code — three slots (HTML, CSS, JS)
      // the agent edits each pass: keep, replace, or patch.
      slots: overlaySlots,
      // A rectangle the user picked (tapped or zoomed); the agent
      // prefers drawing inside or around it.
      focusTrackId: z.number().int().nullable(),
      // A free-form drawing instruction from the user, if any.
      instruction: z
        .string()
        .transform((t) => t.trim().slice(0, 1000))
        .pipe(z.string().min(1))
        .optional(),
      // Body parts the on-device tracker is following right now, in
      // the same 0-1000 frame grid: the user's face and up to two
      // hands (biggest first). Marks can anchor to these so overlays
      // ride the person's face or hand as they move.
      bodyParts: z
        .object({
          face: gridBox.nullable(),
          hands: z.array(gridHand).max(2),
          pose: gridPose.nullable().optional(),
        })
        .optional(),
      // Which camera is feeding the app: "user" is the selfie camera
      // (the person in view is the user), "environment" the rear one.
      facing: z.enum(["user", "environment"]).optional(),
      // The agent's build log — what it created or changed on the
      // canvas in earlier passes and sessions, most recent first —
      // so it remembers its own work instead of starting fresh.
      memory: z.array(z.string().min(1).max(300)).max(12).default([]),
      // The camera hardware's current state — the response may
      // carry a camera order (turn it off, flip the lens, work
      // the flashlight) alongside the drawings.
      cameraState: cameraState.optional(),
      // The targeting system's current config — the agent's JSON
      // instruction set for the tracker (see the targeting
      // schemas above); the response may return its updated
      // state when the pass aims the tracker.
      targeting: targetingState.optional(),
      // The tracking gate's current state (see analyzeFrame);
      // the response may carry a tracking order switching it.
      trackingOn: z.boolean().optional(),
      activeTracker: trackerId.optional(),
      // Terminal standing context (legacy field name): the detached
      // terminal app is separate now, so this stays false from the
      // robot app; terminalLines still applies when the ask names
      // terminal work (see terminalLines in actions/terminal.ts).
      terminalOpen: z.boolean().optional(),
      // The stage's real size in CSS pixels — the agent sizes
      // everything it builds to fit inside it.
      stage: stageSize.optional(),
      // The last library operation's reported line, sent once by
      // the client on the next instructed pass (see App's library
      // result loop): the app's own words for what it did or
      // currently says, so narration can rest on a real outcome
      // instead of the previous pass's expectation.
      libraryResult: z.string().max(2000).optional(),
    }),
    response: drawResponse,
    async handler(ctx, args): Promise<z.infer<typeof drawResponse>> {
      const guides = await loadGuides(ctx);
      if (args.mimeType !== "image/jpeg" && args.mimeType !== "image/png") {
        throw new Error("The frame image must be a JPEG or PNG.");
      }
      const dockRows = await loadDockForPass(ctx);
      const wallpaper = await loadWallpaper(ctx);
      const overlayWidgets = await loadOverlayWidgets(ctx);
      const terminal = await terminalLines(
        ctx,
        guides,
        "pass-draw",
        args.instruction,
        // Standing context applies to instructed asks; an
        // automatic draw pass carries no instruction and its
        // handler discards terminalActions without one, so
        // loading the lines there would promise a channel the
        // pass cannot use.
        { windowOpen: args.terminalOpen && !!args.instruction },
      );
      const {
        validIds,
        trackList,
        currentList,
        slotsText,
        bodyLines,
      } = sceneContext(args);
      const capabilityIds = relevantCapabilityGuideIds({
        passId: "pass-draw",
        instruction: args.instruction,
        slotsHtml: args.slots.html,
      });
      const capabilityAuthoring = capabilityAuthoringRelevant(args.instruction);
      const chromeRelevant = chromePieceRelevant(args.instruction);
      const shellLayoutDoc =
        capabilityIds.has("ins-menu") || capabilityAuthoring || chromeRelevant
          ?
await loadShellLayout(ctx)
          : null;
      const menuLines =
        capabilityIds.has("ins-menu") && shellLayoutDoc
          ? menuArrangementLines(
              await loadMenuArrangement(ctx),
              shellLayoutDoc.capabilities.placements,
            )
          : [];
      const capabilityStatePrompt =
        capabilityAuthoring && shellLayoutDoc
          ? capabilityStateLines({
              transcriptHidden: shellLayoutDoc.chat.transcriptHidden,
              page: shellLayoutDoc.chat.page,
              canvasHidden: shellLayoutDoc.canvas.hidden,
              dockMode: shellLayoutDoc.dock.mode,
            })
          : [];
      const chromePrompt = chromeRelevant
        ?
chromePiecePromptLines(
            shellLayoutDoc?.capabilities.chromePieces ??
              DEFAULT_CHROME_PIECE_DECLARATIONS,
          )
        : [];
      const lines = [
        "The attached image is a COMPOSITE snapshot of the live camera feed: the camera frame with everything on screen composited on top of it exactly as it renders — the tracking boxes, your drawn marks, and your HTML/CSS/JS overlay as the user actually sees it. You can see your own work in it. You are the drawing layer of the app's one tracking mode. The app's tracker already boxes things it finds (an on-device object detector names the ones it knows; an edge detector catches the rest), but YOU decide what in the scene is worth marking: you choose what gets marked, how many marks to draw (usually 2-7, never more than 10), what shape each mark takes, and what color it is. Your marks are drawn live over the feed and you re-decide them each pass.",
        "Your canvas is the WHOLE frame: a mark does not need a tracked rectangle. Leave anchorTrackIds empty and bodyPart null and the mark's 0-1000 grid covers the whole frame, so you can draw anywhere on screen — corners, open space, the scene as a whole (a caption tag, a frame around everything, an arrow crossing the screen). The user does not have to pick a rectangle first.",
        "Tracked rectangles the tracker currently sees, in a 0-1000 frame grid (x, y = top-left corner; w, h = size; a line names what the on-device object detector recognized the thing as, when it knows):",
        trackList,
        ...bodyLines,
        "Marks you drew on the previous pass — keep an id to keep or adjust that mark; leave an id out to erase it; invent a new short id for a new mark:",
        currentList,
        "The overlay's current code — three slots (HTML, CSS, JS). Return one edit per slot: keep it, replace it whole, or patch one exact snippet:",
        slotsText,
        CONNECTED_SLOT_BUTTONS_LINE,
        CAMERA_PREVIEW_HONESTY_LINE,
        ...chromePrompt,
        ...capabilityStatePrompt,
        ...overlayWidgetLines(overlayWidgets, args.instruction),
        ...memoryLines(args.memory),
        ...dockLines(dockRows, guides, "pass-draw", {
          includeGuide: capabilityIds.has("ins-dock"),
        }),
        ...wallpaperLines(wallpaper),
        ...(capabilityIds.has("ins-library")
          ? libraryLines({
              guides,
              passId: "pass-draw",
              slotsHtml: args.slots.html,
              ...(args.instruction ? { instruction: args.instruction } : {}),
            })
          : []),
        ...(args.libraryResult
          ? [
              `THE LIBRARY JUST RAN — ground truth from the app itself: "${args.libraryResult}" Treat that line as what really happened and what the app currently says. If it reports a failure, say so plainly and retry correctly; do not re-issue the same operation unless the user asks again, and never contradict it with a result you merely expected.`,
            ]
          : []),
        ...(capabilityIds.has("ins-templates")
          ? templateLines(guides, "pass-draw")
          : []),
        ...(capabilityIds.has("ins-menu")
          ? [...guides.line("pass-draw", "ins-menu"), ...menuLines]
          : []),
        ...terminal,
        ...cameraStateLines(args.cameraState, guides, "pass-draw"),
        ...trackingLines(args.trackingOn, args.activeTracker, guides, "pass-draw"),
        ...targetingLines(args.targeting, guides, "pass-draw"),
        ...stageLines(args.stage),
      ];
      if (args.focusTrackId != null && validIds.has(args.focusTrackId)) {
        lines.push(
          `The user has picked tracked rectangle #${args.focusTrackId}${focusNumNote(args.tracks, args.focusTrackId)}. Prefer drawing inside or around that rectangle: anchor your marks to it unless the scene clearly calls for something else.`,
        );
      }
      if (args.instruction) {
        lines.push(
          `The user just gave this drawing instruction: "${args.instruction}". Follow it if it is about drawing or marking the scene; it outranks your own choices.`,
        );
      }
      lines.push(
        "Linking and coordinates: every mark has anchorTrackIds — the tracked rectangles it belongs to — and an optional bodyPart. A mark may link to one rectangle, to several at once, to a body part, or to nothing at all. If it has anchors, its x, y, w, h are in a 0-1000 grid relative to the smallest box containing ALL its anchors: (0, 0) is that box's top-left corner and (1000, 1000) its bottom-right. Values below 0 or above 1000 are allowed and place the mark OUTSIDE the box — use that for callouts, tags, and arrows pointing in from beside the thing. The same relative grid applies to bodyPart marks, relative to the body part's box. If anchorTrackIds is empty and bodyPart is null, the same 0-1000 grid covers the whole frame. Anchor a mark to whatever it belongs to — a rectangle, a face, a hand — whenever one lines up, so the mark follows the thing as it moves.",
        "Shapes: 'rect' outlines an area (x, y = top-left corner; w, h = size). 'ellipse' and 'circle' do the same with a rounded outline. 'cube' draws a wireframe cube over a three-dimensional object: (x, y) is the top-left corner of the cube's front face and (w, h) its size, so anchor it to the object's rectangle and size it to the object's footprint; the app renders the front face, a back face offset up and to the right, and the connecting edges. Use 'cube' instead of 'rect' when the thing you mark is a solid three-dimensional object (a box, can, bottle, appliance, vehicle, piece of furniture) rather than a flat area. 'line' and 'arrow' run from the point (x, y) to the point (x + w, y + h), so w and h may be negative. 'point' marks a single spot at (x, y). 'label' draws only a text tag at (x, y), no outline.",
        "Colors carry meaning: green = noted, all good; amber = worth attention; red = problem or hazard; cyan = information; magenta = the highlight of the moment; white = neutral.",
        "Each mark gets a short label (2-5 words) naming what it marks, and a one-line note saying why you marked it. When the thing you mark is a specifically recognizable item — a car model, a branded product, a named device — use that specific name in the label (e.g. 'Toyota Camry') rather than a generic one; stay generic when the specific identity is not genuinely readable.",
        ...guides.line("pass-draw", "ins-slot"),
        "Also write a narration: one short sentence, present tense, plain language, describing what is in the scene right now.",
        "The voice slot (`voice`) is your dedicated spoken channel, separate from everything on screen: text you write there is read aloud to the user in a spoken voice. YOU choose how each response is delivered — on screen (marks, slot edits, the narration line), through the voice slot, or both at the same time; when both, they land together. Leave `voice` empty on ordinary passes; you do not narrate the scene out loud. When this pass carries a user instruction, pick the channel(s) that fit the reply: a confirmation or a quick fact is often best spoken (with the marks on screen as usual), a purely visual adjustment may need no voice at all, and a reply the user will want to re-read belongs on screen. When you do speak, write one or two short sentences the way you'd say them out loud.",
        ...guides.line("pass-draw", "ins-sense"),
        ...guides.line("pass-draw", "ins-video"),
        ...guides.line("pass-draw", "ins-next-step"),
        ...guides.line("pass-draw", "ins-avatar"),
        ...guides.line("pass-draw", "ins-wallpaper"),
        ...guides.extras("pass-draw", ["ins-slot", "ins-sense", "ins-video", "ins-next-step", "ins-avatar", "ins-wallpaper", "ins-dock", "ins-library", "ins-templates", "ins-terminal", "ins-charter", "ins-tracking", "ins-tracker", "ins-targeting", ...CAPABILITY_GUIDE_IDS]),
        "The avatar on THIS pass: a takeover belongs to a pass carrying a user instruction — a reply the user is waiting on, or a moment they asked for. On an automatic pass (no instruction) always return avatar=null; the live loop never barges in full-screen unasked.",
        "Offers on THIS pass: an offer belongs only to an automatic pass (no user instruction). When this pass carries a user instruction — including the user accepting an earlier offer, whose instruction arrives exactly that way — do the work asked and return offer=null; never answer a request with another offer. On an automatic pass where you make an offer, keep the marks as they are and all three slots on keep: the offer card is the whole move this pass.",
        "The lookup, on an instructed pass: if carrying out the user's instruction well needs a fact that is not in the frame — the current weather for a weather piece, a score, a price, a headline — do not guess it and do not stall. Set lookupQuery to a short web search phrase and keep everything else unchanged this pass; the app will search and call you again with the results in hand, and you will do the work then, from those facts only. On ordinary automatic passes (no user instruction), leave lookupQuery empty.",
        "The video lookup, on an instructed pass: if the instruction wants a real video from the internet on the screen — asked for directly, or the user accepting a video explainer you offered — set videoQuery to a short search phrase naming the video and keep everything else unchanged this pass; the app will search and call you again with embeddable videos and their embed URLs in hand, and you will build the player then, from the embed URL it gives you and no other. On automatic passes leave videoQuery empty — a show-me moment you spot on your own is OFFERED through the offer field, never searched for unasked.",
        "Only mark things you can actually see in the frame — never invent objects. If the scene is empty or unreadable, return an empty annotations list and keep all three slots.",
      );
      const drawImage = {
        dataBase64: args.imageBase64,
        mimeType:
          args.mimeType === "image/png"
            ? ("image/png" as const)
            : ("image/jpeg" as const),
        filename: "frame.jpg",
        caption:
          "Composite snapshot: the camera frame with the rendered overlay — tracking boxes, drawn marks, and the HTML/CSS/JS overlay — composited on top, exactly as it appears on screen",
      };
      const runDrawPass = (extraLines: string[]) =>
        ctx.inference.complete([...lines, ...extraLines].join("\n"), {
          schema: z.object({
            narration: cappedString(1200, 1),
            voice: cappedString(1200).optional(),
            camera: cameraAction.optional(),
            offer: scenarioOffer.nullable().optional(),
            tracking: trackingOrder.nullable().optional(),
        tracker: trackerId.nullable().optional(),
            targeting: targetingStateFromModel.nullable().optional(),
            avatar: avatarSpec.nullable().optional(),
            lookupQuery: cappedString(400).optional(),
            videoQuery: cappedString(400).optional(),
            dockThumb: z
              .object({
                id: z.number().int(),
                glyph: z.string().max(8),
                color: z.string().max(16),
                anim: z.string().max(16),
              })
              .nullable()
              .optional(),
            dockOpenId: z.number().int().nullable().optional(),
            dockSave: z
              .object({ list: z.enum(["windows", "library"]) })
              .nullable()
              .optional(),
            libraryOpenId: z.string().max(40).nullable().optional(),
            libraryAction: libraryAction.nullable().optional(),
            terminalAction: terminalAction.nullable().optional(),
            wallpaper: wallpaperOrder.nullable().optional(),
            menu: menuArrangementRequest.nullable().optional(),
            layout: layoutOrder.nullable().optional(),
            capabilityPlacements: capabilityPlacementOrder.nullable().optional(),
            overlayWidgetOps: overlayWidgetOrder.nullable().optional(),
            template: templateFill.nullable().optional(),
            annotations: z
              .array(
                z.object({
                  id: z.string().min(1).max(40),
                  shape: drawShape,
                  color: drawColor,
                  label: z.string().min(1).max(60),
                  note: z.string().max(200).optional(),
                  anchorTrackIds: z.array(z.number().int()).max(6),
                  bodyPart: z.enum(["face", "hand"]).nullable().optional(),
                  bodyIndex: z.number().int().min(0).max(3).optional(),
                  x: z.number().min(-600).max(1600),
                  y: z.number().min(-600).max(1600),
                  w: z.number().min(-1600).max(1600),
                  h: z.number().min(-1600).max(1600),
                }),
              )
              .max(12),
            slots: slotEditsResult,
          }),
          images: [drawImage],
          timeout_secs: 60,
        });
      let result = await runDrawPass([]);
      // An instructed pass may ask for a web lookup (see the prompt):
      // run the search and let the agent redo the pass with the real
      // results in hand, so what it builds rests on facts, not a
      // guess. Automatic passes never look anything up.
      const drawLookup = args.instruction
        ? (result.lookupQuery?.trim() ?? "")
        : "";
      if (drawLookup) {
        const results = await searchWeb(ctx, drawLookup);
        result = await runDrawPass(lookupFollowUpLines(drawLookup, results));
      }
      // An instructed pass may also ask for a real video (see the
      // video guide): search for embeddable videos and redo the
      // pass with the embed URLs in hand. Automatic passes never
      // search for a video — they offer one instead.
      const drawVideo = args.instruction
        ? (result.videoQuery?.trim() ?? "")
        : "";
      if (drawVideo) {
        // The user's OWN channel short-circuits the search: the
        // app knows it directly (see the channel constants above).
        if (
          isOwnChannelRequest(drawVideo) ||
          isOwnChannelRequest(args.instruction ?? "")
        ) {
          result = await runDrawPass(ownChannelFollowUpLines(drawVideo));
        } else {
          const videos = await searchVideos(ctx, drawVideo);
          result = await runDrawPass(videoFollowUpLines(drawVideo, videos));
        }
      }
      // The terminal channel (see terminalLines): an instructed
      // pass whose ask put the terminal in play may have returned
      // a terminalAction. Execute it server-side, then re-run
      // the pass with the outcome (readback included) so the
      // narration rests on what really happened on screen. The
      // follow-up may return ONE more action (a read after a
      // write is the usual case) — at most three executions per
      // ask, so directing the terminal stays bounded. Asking =
      // approval: an action on a pass whose ask named terminal
      // work runs gates or no gates (see executeTerminalAction).
      let executedTerminal: TerminalAction | null = null;
      let importedDelegation: {
        taskId: string;
        slots: { html: string; css: string; js: string };
      } | null = null;
      let terminalAttempted = false;
      let drawTerminal = cleanTerminalAction(
        args.instruction ? result.terminalAction : null,
      );
      // Correction pass: a terminal ask answered with a built
      // (fake) interface instead of a terminalAction gets ONE
      // corrective re-run naming the right channel — the
      // deterministic keep-guard below then enforces it.
      if (
        !drawTerminal &&
        args.instruction &&
        terminalInPlay(args.instruction) &&
        slotsChanged(result.slots)
      ) {
        result = await runDrawPass([
          "TERMINAL CORRECTION: your previous response built or changed canvas interface pieces, but the user's ask is terminal work. Do not build a fake terminal or any canvas interface for it. Return terminalAction now — { op: 'write' | 'read' | 'open', id: '<exact session id from the terminal session list above>', text, submit } — with all three slot edits on 'keep' and no marks. The app executes it and calls you again with the outcome.",
        ]);
        drawTerminal = cleanTerminalAction(result.terminalAction);
      }
      for (
        let round = 0;
        drawTerminal && round < 3;
        round += 1
      ) {
        terminalAttempted = true;
        const outcome = await executeTerminalAction(ctx, drawTerminal, {
          userDirected:
            terminalInPlay(args.instruction) || !!args.terminalOpen,
        });
        if (outcome.action) executedTerminal = outcome.action;
        if (outcome.importedSlots) importedDelegation = outcome.importedSlots;
        const lastRound = round === 2;
        result = await runDrawPass([
          `TERMINAL ACTION OUTCOME: ${outcome.summary}`,
          lastRound
            ? "Compose your narration and voice from this outcome only — say what really happened in the terminal (typed, read, opened, or refused and why). Return terminalAction null this time; the terminal rounds are done. Keep all three slot edits on 'keep' and add no marks for the terminal job itself — it happened in the real terminal window, never as a fake interface built in the slots."
            : "If the job is done, compose narration/voice from this outcome only and return terminalAction null. If one more terminal step would finish it (the usual case: read the tab back after a write, so you can report what really happened), return exactly that one more terminalAction instead — otherwise return null. Keep all three slot edits on 'keep' and add no marks for the terminal job itself — it happened in the real terminal window, never as a fake interface built in the slots.",
        ]);
        drawTerminal = cleanTerminalAction(result.terminalAction);
      }
      // Never trust an anchor id that wasn't in the submitted list,
      // and never let two marks share an id.
      const seen = new Set<string>();
      const annotations = result.annotations
        .filter((a) => {
          if (seen.has(a.id)) return false;
          seen.add(a.id);
          return true;
        })
        .map((a) => ({
          id: a.id,
          shape: a.shape,
          color: a.color,
          label: a.label,
          note: a.note ?? "",
          anchorTrackIds: a.anchorTrackIds.filter((id) => validIds.has(id)),
          bodyPart: a.bodyPart ?? null,
          bodyIndex: a.bodyIndex ?? 0,
          x: a.x,
          y: a.y,
          w: a.w,
          h: a.h,
        }));
      // A template fill (see templates.ts): only an instructed
      // pass builds a window from a template — the automatic
      // live loop never replaces the canvas unasked — and only
      // while the catalog wire is live in the map. A valid fill
      // renders into the slots; an invalid one falls back to
      // the pass's freeform slot edits untouched.
      const renderedTemplate =
        args.instruction && templatesWired(guides, "pass-draw")
          ? renderTemplate(result.template)
          : null;
      const namedWidgets = args.instruction
        ? widgetsNamedInInstruction(args.instruction, overlayWidgets)
        : [];
      const hasWidgetOps =
        !!result.overlayWidgetOps && result.overlayWidgetOps.length > 0;
      // Canvas-duplicate guard: an instruction naming an existing widget whose
      // reply carries canvas slot edits with no widget op is dropped, never
      // silently painted as a duplicate canvas creation.
      const dropCanvasForWidget =
        namedWidgets.length > 0 && !hasWidgetOps && slotsChanged(result.slots);
      const candidateSlotEdits = terminalAttempted
        ? importedDelegation
          ? replaceEdits(importedDelegation.slots)
          : KEEP_ALL_EDITS
        : dropCanvasForWidget
          ? KEEP_ALL_EDITS
          : renderedTemplate
            ? renderedTemplate.edits
            : result.slots;
      const userOnlyGuard = checkUserOnlyStageRouting({
        slotEdits: candidateSlotEdits,
        widgetOps: args.instruction
          ? (result.overlayWidgetOps ?? null)
          : null,
        placements: args.instruction
          ? (result.capabilityPlacements ?? null)
          : null,
      });
      const candidateLayout = args.instruction
        ? cleanLayoutOrder(result.layout)
        : null;
      const chromeGuard = chromePieceGuard({
        instruction: args.instruction,
        layout: candidateLayout,
      });
      const appliedWidgetOps =
        args.instruction && !userOnlyGuard.blockAll && !chromeGuard.dropWidgets
          ? await applyOverlayWidgetOps(ctx, result.overlayWidgetOps ?? null)
          : null;
      const userOnlyLine = userOnlyGuard.blockSlots
        ? userOnlyGuardLine(
            userOnlyGuard.offendingIds,
            userOnlyGuard.blockAll
              ? []
              : userOnlyGuard.stageIds.filter((id) =>
                  userOnlyGuard.offendingIds.includes(id),
                ),
          )
        : null;
      const guardLine = userOnlyLine ?? chromeGuard.honestLine;
      let honestReply = reconcileWidgetOpsReply(
        appliedWidgetOps,
        guardLine ?? result.narration,
        guardLine
          ? (result.voice ?? "").trim()
            ? guardLine
            : ""
          : (result.voice ?? ""),
      );
      let widgetGuardNote: string | null = null;
      if (dropCanvasForWidget) {
        widgetGuardNote = canvasDuplicateGuardNote(namedWidgets);
        const honestLine = `I didn't edit the canvas: that request named the existing overlay widget ${namedWidgets
          .map((w) => `"${w.name}"`)
          .join(", ")}, but the reply carried canvas edits with no widget update, so the canvas edits were dropped and nothing was changed.`;
        honestReply = {
          narration: honestLine,
          voice: honestReply.voice ? honestLine : honestReply.voice,
        };
      }
      const slotEdits = slotEditsAndNotes(
        args.slots,
        userOnlyGuard.blockSlots || chromeGuard.dropSlots
          ? KEEP_ALL_EDITS
          : candidateSlotEdits,
      );
      const slotNoteAdditions = [
        ...(userOnlyGuard.blockSlots
          ? [userOnlyGuardNote(userOnlyGuard.offendingIds)]
          : []),
        ...(chromeGuard.dropSlots && slotsChanged(candidateSlotEdits)
          ? [chromePieceGuardNote()]
          : []),
        ...(widgetGuardNote ? [widgetGuardNote] : []),
      ];
      const slotNotes = slotNoteAdditions.length
        ? [...slotEdits.slotNotes, ...slotNoteAdditions].slice(0, 6)
        : slotEdits.slotNotes;
      return {
        narration: honestReply.narration,
        voice: honestReply.voice,
        // Automatic passes (no user instruction) cannot flip the
        // camera — the order drops to "none" server-side, whatever
        // the model returned. The charter is guidance; this is the lock.
        camera: gatedCameraOrder(
          result.camera ?? "none",
          !!args.instruction,
          args.instruction,
        ),
        // An instructed pass does the work — it never answers a
        // request (including an accepted offer) with another offer.
        offer: args.instruction ? null : (result.offer ?? null),
        // An avatar takeover likewise belongs to a reply the user
        // is waiting on: an automatic live-loop pass never
        // barges in full-screen.
        avatar: args.instruction ? (result.avatar ?? null) : null,
        // The tracking gate after this pass: the agent's order
        // to switch tracking on or off, or null for no change.
        tracking: result.tracking ?? null,
        tracker: (result as { tracker?: z.infer<typeof trackerId> | null }).tracker ?? null,
        // The targeting system after this pass: an instructed
        // pass may have aimed the tracker (a track / lock-on /
        // stop order), and any pass re-binds active targets —
        // validated against the submitted tracks. Null = the
        // agent left the system as it stands.
        targeting: cleanTargeting(result.targeting, validIds),
        annotations: terminalAttempted ? [] : annotations,
        slots: slotEdits.slots,
        slotNotes,
        template:
          !terminalAttempted && renderedTemplate
            ? { id: renderedTemplate.id, fields: renderedTemplate.fields }
            : null,
        ...cleanDockResult(
          dockRows,
          result.dockThumb,
          result.dockOpenId,
          result.dockSave,
        ),
        ...cleanLibraryResult(result.libraryOpenId, result.libraryAction),
        terminalAction: executedTerminal,
        // The wallpapers change ONLY at the user's ask: an
        // automatic pass's order is dropped here, so the
        // defaults (or the last asked-for restyle) stand until
        // the user requests a change.
        wallpaper: args.instruction ? (result.wallpaper ?? null) : null,
        // The menu arrangement changes ONLY at the user's ask, same
        // rule as the wallpapers.
        menu: args.instruction ? (result.menu ?? null) : null,
        capabilityPlacements: args.instruction && !userOnlyGuard.blockAll
          ? userOnlyGuard.normalizedPlacements
          : null,

        overlayWidgetOps: appliedWidgetOps,
        // The shell layout order: same rule, cleaned so no mute flip
        // can ride along.
        layout: candidateLayout,
      };
    },
  }),

  placeOverlay: defineAction({
    description:
      "Puts something on the screen at the user's request — or takes a named piece off it: the user asked in the chat bar to place something over the live camera feed — an emoji, words, a card, an animated scene, or an interactive tool (a notepad they can type into, a pencil pad they can draw on, a button they can poke, a stopwatch/countdown timer) — floating on the feed, stuck to a tracked rectangle, or stuck to their face or hand; or to remove a piece it built earlier ('remove the laser', 'take the UFO off'), which the action does by editing the slots the piece lives in (emptying all three slots when it was the only piece, so the removal is a real clear the client saves). The action authors the overlay as real code in three slots (HTML, CSS, JS; the JS runs against the live overlay DOM) and returns one edit per slot: keep, replace whole, or patch an exact snippet. Returns the slot edits plus the drawn marks, a one-sentence on-screen narration confirming what was placed, and a voice slot — a dedicated spoken channel the agent may write a spoken reply into: the agent chooses per response whether to answer on screen, through the voice slot, or both at the same time. When the request needs a fact outside the frame (the weather for a weather card, a score, a price), the agent may instead ask for a web lookup; the action searches and re-runs the pass with the real results, so the piece it builds rests on facts. When the request wants a REAL video from the internet (a how-to, an explainer, a demo — asked for directly, or an accepted next-step offer for one), the agent asks for a video search instead: the action searches the web, converts embeddable results (YouTube / Vimeo video pages) into proper embed URLs server-side, and re-runs the pass with those URLs, so the agent builds a video player piece — an iframe in the HTML slot pointing at an embed URL the app itself derived; any iframe whose src is not a well-formed embed URL is stripped before the edits reach the client. When the request is for the user's OWN videos or channel (their configured YouTube channel), no search runs at all: the app hands the agent the channel URL directly — a plain name search does not surface his small channel — and the agent builds a channel card linking straight to it. The feed stays underneath — this is an AR layer on top of it. The snapshot it receives is a composite — the camera frame with its rendered overlay composited on top — so the agent sees its own work, and the request carries its build log (canvas memory) so it remembers what it created in earlier passes and sessions. THE VISUAL ANSWER BASELINE: the request may be a question that also describes the layout of its answer ('what's the weather — big temperature at the top, the forecast in a list below it') — the question is then the instruction and the interface is the reply: the pass answers BY BUILDING the answer as a window in the slots that follows the described layout (facts grounded the usual way — frame, conversation, or a lookup), with the narration and the voice slot carrying the short spoken answer alongside; a question with no layout described is answered the plain way. PER-CARD AUDIO: every card the pass builds — visual answers included — carries its own listen button (a data-say speaker button in the HTML slot, wired by the app, no JS needed) whose value is that card's own words as spoken text, so tapping it reads that card aloud in the app's voice; a card whose words change live wires its button to api.speak(...) instead. THE SHOW RESPONSE: a reply that builds something opens as a little show by default, in two beats that are TWO SEPARATE TASKS — the response may carry an `intro` (a short line plus an avatar carrying a movement plan: a small state machine choreographed fresh for the ask, freeform, never the same sequence twice, plus a `mode` for how far the performance travels: 'stay' performs in place at the robot's perch, 'drift' inches it a little way out to linger, 'stage' takes the full trip to the middle of the screen, slowly), and an intro pass carries ONLY the intro: the app performs it first — the avatar runs its plan and says the intro line, spoken aloud and landed in the chat bubble at once as the short answer — while the job itself goes back in the same response's chain steps; the moment the intro wraps up (the user taps the avatar away, or the plan reaches its final state and the avatar steps aside on its own, or a hard cap ends a looping plan) the app runs the job as a separate pass, its own inquiry, and the build lands from that pass, the passes' narrations settling into the transcript together as the completion record — and the pass that completes an intro-opened job may also return a `closing` (a short line plus a tiny avatar plan), which the app has the robot perform in place, wherever it sits, as the build lands, speaking the line: the intro opens the interaction, the build delivers it, the closing answers it. Only an intro-opened chain's final step carries a closing (the handler drops it otherwise). An intro is an alternative to an avatar takeover on the same pass, never a companion; chain steps and failed steps never carry one (the handler drops it). THE HYBRID: the image is OPTIONAL — with the camera off there is no snapshot, and the pass runs on the user's words, the conversation so far, the current slots, and the build log alone: the agent still answers (narration + voice slot), builds on the canvas over the blank screen, and looks things up. The request also carries the camera's state, and the response carries a camera order (on / off / selfie / rear / flashOn / flashOff / none) the client executes on the hardware — worked under the camera charter handed to the agent in the prompt: it turns the camera on when the user asks it to look (asking first when the look is its own idea), flips lenses only when the scenario calls for it and says why out loud, hides the feed only openly, and works the flashlight. The response may also carry an avatar takeover: instead of (or alongside) the on-canvas reply, the agent answers in person — the app transitions the whole screen to a big animated avatar of the agent's choosing (form, coloration, and mood fitted to the circumstances and emotion of the reply; the orb is only its default placeholder self), the narration becomes the avatar's speech bubble and the voice slot its spoken voice, it may add extra chat bubbles around itself, and it may playfully dodge the user's first few taps before settling; the user taps the avatar to return to the normal view, and the dodge is capped so that tap always lands. The avatar may also carry an optional state machine the agent programs for it — custom named states (a face and a motion each, an optional bubble line) and transitions between them fired by a tap, a timer, the reply's mood, the spoken line finishing, a hand pinch in front of the camera, or the user's physical play (dragging the avatar to a new spot, shaking it, or tapping it in a fast burst) — or null, leaving the avatar on its built-in default behavior, which already includes the physical play: it follows the finger when dragged and stays where dropped, goes dizzy when shaken, and gets angry and hops away when tapped too many times; an avatar placed on the canvas as a piece can carry the same machine in a data-avatar-machine attribute on its HTML-slot placeholder and runs it there identically. While a pass is in flight, the avatar on screen (the idle robot, a takeover, or a placed piece) shows its thinking state — the thinking face and a '…' bubble, or its machine's own state named 'thinking' when it defines one — and the green Thinking chip over the stage appears only when no avatar is on screen. THE FOLLOW-UP CHAIN: when a pass returns a camera order that changes the view (turning the camera on, or flipping the lens) because the ask needs it to look, the app does not stop at that setup step — it carries the order out, waits for the camera to actually be running, and automatically re-runs the same request as a follow-up pass (flagged `followUp`) with the frame attached, so the agent looks and delivers the real answer; a follow-up never chains again, and if the camera fails to start the client says so honestly in the transcript and out loud instead of hanging. THE GENERAL CHAIN: when one request carries several steps ('make a timer and a card and a video'), the first pass plans — it completes step one itself and returns the remaining steps in `chainSteps`, one short standalone instruction each, in order; the client then runs each remaining step as its own pass (flagged `chainStep`, with the step's index, the plan's total, and the original request), so the steps land one at a time and each step's narration and voice line report it as it finishes. A step that only prepares is always followed by the step that uses it — a plan never ends on a setup step — and a pass that is itself only a camera setup returns no plan (the follow-up pass plans with the frame in hand). One request, one chain: a chain-step pass never re-plans, and the camera follow-up can still fire inside a chain, at most once per ask. A pass that cannot complete its step sets `stepFailed`, and the client stops the chain there with the agent's own explanation instead of pressing on or hanging. THE DOCK: every pass also receives the orb dock's saved windows — each window's thumbnail title, its thumbnail (glyph, color, animation), its saved JSON, and which of the dock's two lists it is filed in (the saved-windows list, or the tool library the user reaches by swiping up on the orb) — and, only when the user asks, the response may carry a replacement thumbnail for a saved window (the client persists it through updateDockWindowThumb), the id of a saved window the user asked to open by its thumbnail title, which the client restores from its exact saved JSON, or a dockSave order filing the CURRENT canvas window into one of the dock's two lists — list 'windows' for 'save this to the dock', list 'library' for 'save this to the tools' / 'save this to the tool library' — which the client carries out through saveDockWindow, the same save the manual drag into the orb or the tool uses. THE LIBRARY: every pass also receives the general-purpose library's pointer list — the built-in apps in the dock's tool library (Calculator, Notes, Timer, Weather, Media) — and, when the user asks to use one, the response may carry libraryOpenId (open that app) or libraryAction (operate it: the client opens the app if needed and the app itself does the work — a calculation computed, a timer set and started, a note appended, the weather fetched, a video link loaded into Media or Media's file picker popped for the user); each app's full instruction set is included in the pass only while that app is displayed or the user names or asks about it, so the standing prompt carries pointers, not the sets. THE AUTONOMOUS TAB CHAIN: the agent directs a predetermined chain by scripting it in JSON ahead of time — a libraryAction carrying `chain`: { version: 1, purpose, steps } (timer/start, camera/proof with its lens, notes/append with the exact line to write, notify/show with the spoken done-line) — and the deterministic foundation executes exactly what was scripted when the countdown ends: the Timer widget minimizes itself into the tab strip, the scripted camera snaps the proof photo, Notes writes the scripted line with the photo pinned, delivered together like a notification, nobody carrying the message. 'Set a timer for 5 minutes, I'm about to boil the eggs' delegates that script with purpose 'the eggs'; the chain is the same every time, only the metadata changes. THE TARGETING SYSTEM: the request also carries the agent's JSON targeting config, and when the request asks the agent to track, lock onto, follow, or target something — one thing or several — or to stop tracking, the agent works that through the response's `targeting` field instead of the canvas: it activates the tracker as a tool, builds or updates the config (each target a key, a lock-on title, its recognition notes, a color, and the tracked rectangle it binds to), and the client draws each locked target's lock-on title ON the tracked thing itself — a Terminator-style plate riding its rectangle — separate from the drawn marks and the per-rectangle label cards; a tracking request by itself changes no slots and no marks. The request also carries the tracking gate's state (tracking is off by default in camera mode — the tracker does not run until the agent switches it on), and the response may carry a tracking order ('on' / 'off' / null): a request to track or watch something while the gate is off returns 'on' with its targets entering as searching, and a stop returns 'off'; at most three tracked objects and three targets are ever on screen. THE TERMINAL: when the instruction names the terminal, OpenCode, a shell, or typing/running something in a tab, that pass alone also receives the terminal's full instructions and the live session list (id, title, command, owner, state) plus the approval-gates state — passes with the terminal put away and no terminal ask never see it; the response may then carry terminalAction { op: 'write' | 'read' | 'open', id?, text?, submit?, command?, title? } to type into a live PTY session tab, read its screen back, or open a new tab; the action executes server-side (the user's explicit terminal ask is its approval, gates or no gates; unasked actions are refused) and the pass re-runs with the outcome, readback included, so narration rests on what really happened; an executed terminalAction comes back in the response; execution is background-only (the >_ chip lights) and the detached terminal UI opens only when the user taps the chip or explicitly asks to open/show it. THE WALLPAPERS: the boot-up intro and the blank canvas each wear a customizable wallpaper — raining ones and zeros on the intro and a wireframe 3D space on the blank canvas by default — and they stay on those defaults until the user asks for a change; only then does a pass return a `wallpaper` order restyling the named surface (style, count, color, speed — the same JSON shape as the avatar's idle field), which the client persists through setWallpaper so it survives reopening. No automatic restyling: a pass the user didn't ask to change the wallpaper returns wallpaper null. THE LOOK ACTION: the request may instead be a LOOK — the robot used the camera without displaying it (the user asked it to look at, scan, or take a picture of something; it got curious about a thing the camera noticed while the feed was hidden; or it ordered the look itself on the previous pass). The client hid the feed (waking the camera hidden first when it was off), snapped one still, saved it to captures storage, and this pass runs over that still — the raw frame, no overlay composited — with the look context in the request saying why it looked. The agent reacts however it decides with the tools it already has (window, voice, avatar, offer, tracking, library, dock save when asked), and what the user sees is its RECREATION of the scene as a window, never the feed. The saved still can ride inside that window as an ordinary HTML piece (<img data-look-photo>, hydrated by reference), so the window — photograph and all — docks and restores like any other. The response may also ORDER a look (camera: 'look') when the user asks to see or scan something and the pass has no still yet; the client then hides the feed, snaps, and re-runs the ask as a look pass.",
    request: z.object({
      // Downscaled full-frame JPEG snapshot, base64-encoded.
      // OPTIONAL: with the camera off there is no frame to send,
      // and the pass runs feed-less (see the description).
      imageBase64: z.string().min(100).max(4_000_000).optional(),
      mimeType: z.string(),
      // Tracked rectangles in a 0-1000 relative coordinate grid.
      tracks: z.array(gridBox.extend({ id: z.number().int().positive(), num: z.number().int().positive().optional(), label: z.string().min(1).max(40).optional() })).max(MAX_TARGETS),
      // The marks currently on screen, and the overlay's current
      // code slots (HTML, CSS, JS).
      annotations: z.array(drawAnnotation).max(12),
      slots: overlaySlots,
      // A rectangle the user picked (tapped or zoomed), if any.
      focusTrackId: z.number().int().nullable(),
      // Body parts the on-device tracker is following right now.
      bodyParts: z
        .object({
          face: gridBox.nullable(),
          hands: z.array(gridHand).max(2),
          pose: gridPose.nullable().optional(),
        })
        .optional(),
      facing: z.enum(["user", "environment"]).optional(),
      // The agent's build log — what it created or changed on the
      // canvas in earlier passes and sessions, most recent first —
      // so it remembers its own work instead of starting fresh.
      // Trim, never reject: a build-log summary can legitimately
      // run past 300 chars (saveCanvasMemory allows 400), and one
      // over-long summary in the newest ten would otherwise fail
      // EVERY placement pass until it rotated out of the log.
      memory: z
        .array(z.string().transform((t) => t.slice(0, 300)))
        .max(12)
        .default([]),
      // The camera hardware's current state — the response may
      // carry a camera order (turn it on or off, flip the lens,
      // work the flashlight) alongside the placement.
      cameraState: cameraState.optional(),
      // The targeting system's current config — the agent's JSON
      // instruction set for the tracker (see the targeting
      // schemas above); a tracking request in the instruction is
      // worked through the response's targeting field.
      targeting: targetingState.optional(),
      // The tracking gate's current state (see analyzeFrame);
      // the response may carry a tracking order switching it —
      // a request to look or track something is worked through
      // it when the gate is off.
      trackingOn: z.boolean().optional(),
      activeTracker: trackerId.optional(),
      // Terminal standing context (legacy field name): the detached
      // terminal app is separate now, so this stays false from the
      // robot app; terminalLines still applies when the ask names
      // terminal work (see terminalLines in actions/terminal.ts).
      terminalOpen: z.boolean().optional(),
      // The stage's real size in CSS pixels — the agent sizes
      // everything it builds to fit inside it.
      stage: stageSize.optional(),
      // This session's conversation so far (oldest first), so a
      // feed-less chat message still lands mid-conversation and
      // follow-ups resolve — the same per-session memory the ask
      // actions receive.
      history: z.array(conversationTurn).max(8).default([]),
      // The user's own words: what to put on the screen. Trim to
      // the cap instead of rejecting: the chat bar accepts long
      // messages, and a >300-char ask must not lock the chat out
      // with a validation error — the pass works on the first
      // 1000 chars, exactly like over-long history turns trim.
      instruction: z
        .string()
        .transform((t) => t.trim().slice(0, 1000))
        .pipe(z.string().min(1)),
      // True when this pass is the automatic follow-up of a
      // two-step chain: the previous pass ordered the camera on
      // (or flipped the lens) so it could look, the app carried
      // the order out and waited for the camera to actually be
      // running, and this pass — the same request, now with the
      // frame attached — must complete the original ask instead
      // of stopping at the setup step.
      followUp: z.boolean().optional(),
      // Chain context when this pass is one step of a general
      // multi-step chain the client is working through: which
      // step this is (2-based — the planning pass was step 1),
      // how many steps the plan has in total, and the user's
      // original full request the plan came from. The
      // `instruction` on a chain-step pass is that step's own
      // standalone order, exactly as the planning pass wrote it.
      chainStep: z.number().int().min(2).max(8).optional(),
      chainTotal: z.number().int().min(2).max(8).optional(),
      chainOriginal: z
        .string()
        .transform((t) => t.trim().slice(0, 1000))
        .pipe(z.string().min(1))
        .optional(),
      // True when the chain this step belongs to OPENED with a
      // show response's intro (the plan's first task was the
      // greeting): the completing step then also returns the
      // closing (see SHOW_GUIDE's beat three).
      chainIntro: z.boolean().optional(),
      // True when the app has flagged this ask as a DETAILED
      // question (the balance guide's tier two — it explicitly
      // asks for an explanation: "explain…", "how does … work",
      // "in detail"). The flag is a hint from the user's own
      // wording, nothing more: the tiers are a guide, not fixed
      // rules, and the agent's own judgment makes the call.
      detailHint: z.boolean().optional(),
      // Set when this pass IS a look: the robot looked without
      // showing the feed and the attached image is the still it
      // snapped (raw frame, not the composite). Carries why it
      // looked and the saved still's captures id, so the pass
      // can embed the photograph in its window by reference.
      look: lookContext.optional(),
      // The last library operation's reported line (see drawFrame):
      // consumed once on this instructed pass.
      libraryResult: z.string().max(2000).optional(),
    }),
    response: placeResponse,
    async handler(ctx, args): Promise<z.infer<typeof placeResponse>> {
      const guides = await loadGuides(ctx);
      if (
        args.imageBase64 &&
        args.mimeType !== "image/jpeg" &&
        args.mimeType !== "image/png"
      ) {
        throw new Error("The frame image must be a JPEG or PNG.");
      }
      const hasFeedImage = !!args.imageBase64;
      const dockRows = await loadDockForPass(ctx);
      const wallpaper = await loadWallpaper(ctx);
      const overlayWidgets = await loadOverlayWidgets(ctx);
      const terminal = await terminalLines(
        ctx,
        guides,
        "pass-place",
        args.instruction ?? args.chainOriginal,
        { windowOpen: args.terminalOpen },
      );
      const {
        validIds,
        trackList,
        currentList,
        slotsText,
        bodyLines,
      } = sceneContext(args);
      const capabilityIds = relevantCapabilityGuideIds({
        passId: "pass-place",
        instruction: args.instruction ?? args.chainOriginal,
        slotsHtml: args.slots.html,
      });
      const instructionText = args.instruction ?? args.chainOriginal;
      const capabilityAuthoring = capabilityAuthoringRelevant(instructionText);
      const chromeRelevant = chromePieceRelevant(instructionText);
      const shellLayoutDoc =
        capabilityIds.has("ins-menu") || capabilityAuthoring || chromeRelevant
          ?
await loadShellLayout(ctx)
          : null;
      const menuLines =
        capabilityIds.has("ins-menu") && shellLayoutDoc
          ? menuArrangementLines(
              await loadMenuArrangement(ctx),
              shellLayoutDoc.capabilities.placements,
            )
          : [];
      const capabilityStatePrompt =
        capabilityAuthoring && shellLayoutDoc
          ? capabilityStateLines({
              transcriptHidden: shellLayoutDoc.chat.transcriptHidden,
              page: shellLayoutDoc.chat.page,
              canvasHidden: shellLayoutDoc.canvas.hidden,
              dockMode: shellLayoutDoc.dock.mode,
            })
          : [];
      const chromePrompt = chromeRelevant
        ?
chromePiecePromptLines(
            shellLayoutDoc?.capabilities.chromePieces ??
              DEFAULT_CHROME_PIECE_DECLARATIONS,
          )
        : [];
      const lines = [
        args.look
          ? "The attached image is the still you just snapped on a LOOK: the raw camera frame exactly as the lens saw it, with nothing composited on top — no tracking boxes, no overlay, and the user never saw this picture. Your current canvas is described in the slot code below; judge the scene from the still and your work from the code."
          : hasFeedImage
            ? "The attached image is a COMPOSITE snapshot of the live camera feed: the camera frame with everything on screen composited on top of it exactly as it renders — the tracking boxes, the drawn marks, and your HTML/CSS/JS overlay as the user actually sees it. You can see your own work in it. The user is looking at this feed right now, with the overlay floating on top of it — the camera picture stays underneath; the overlay is an AR layer over it."
            : "NO IMAGE IS ATTACHED — THERE IS NO CAMERA FEED RIGHT NOW. The camera is off, and the user's screen sits blank (dark) except for your canvas: the HTML/CSS/JS overlay still renders on that blank screen, so anything you build appears there, floating on darkness. You cannot see the room, the user, or anything physical right now, and you must never claim to — no describing a scene, no marks anchored to rectangles or body parts (there are none to anchor to; frame-anchored pieces only). You are still fully able to work: answer from this conversation and your build-log memory, look things up on the web (lookupQuery), build or change pieces on the canvas, and speak through the voice slot. The camera follows your charter: if the user's request itself asks you to look — a thing in the room, 'what is this?', 'what do you see?', 'scan this' — that ask IS the permission: TAKE A LOOK (return camera: 'look'), say in the narration or voice that you are taking a look, and do not dead-end at 'I can't see'. The app wakes the camera hidden, snaps a still, and re-runs this ask as a look pass over it — the user sees your recreation, never the feed. Order the camera ON with the picture showing ('on', or 'selfie' / 'rear' for that lens, saying why) only when the moment wants the live feed itself: something on their face or hand they watch happen, tracking they follow, a mirror. If the request does NOT ask you to look but seeing would genuinely help, ask first — say in the narration or voice slot that you'd like to turn the camera on and why, and wait for their yes instead of switching it on unasked. The user's message below may be a placement, a question, or plain conversation — treat it as whatever it is, and when it is a question or conversation, the narration and the voice slot carry the reply (a card on the canvas too, when a card serves it).",
        ...(args.followUp
          ? [
              "THIS IS THE FOLLOW-UP PASS OF A TWO-STEP CHAIN: on the previous pass you could not see what this request needs — the camera was off, or pointed the wrong way — and you ordered the camera on (or flipped the lens) so you could look. The app carried the order out, waited for the camera to actually be running, and ran this pass automatically with the SAME request and the frame now attached. Complete the original ask NOW, from the attached frame: if the user asked what you see, what something is, what is happening, or anything else that needed eyes, ANSWER it — in the narration and the voice slot — from what is actually in the frame. If the request also asked you to place or build something using the view, build it now, placed from what the frame shows. Do not announce another setup step, do not say you are about to look, and do not order the camera on again: you are already looking.",
            ]
          : []),
        ...(args.look ? lookLines(args.look, guides) : []),
        ...(args.chainStep
          ? [
              `THIS PASS IS STEP ${args.chainStep} OF ${args.chainTotal ?? args.chainStep} IN A MULTI-STEP CHAIN. The user's original request was: "${args.chainOriginal ?? args.instruction}". The earlier steps are DONE — what they built is in the current slots and marks below and named in your build log; do not redo them, and do not take their pieces apart or move them unless this step's order says so. The instruction below is THIS step's order, written to stand alone: do exactly this step, completely, now. Return an EMPTY steps list — the plan is fixed and a step pass never re-plans. Begin the narration with "Step ${args.chainStep} of ${args.chainTotal ?? args.chainStep}:" and report briefly what this step did, so the user watches the chain move. If this step genuinely cannot be done — what it needs is not there, or an earlier step's result makes it impossible — set failed to true, change nothing for this step, and say plainly in the narration what stopped it; the app stops the chain there on your word instead of pressing on.`,
            ]
          : []),
        ...(args.chainIntro
          ? [
              "THIS CHAIN OPENED WITH AN INTRO: the plan's first task was the avatar's greeting, already performed — the user was welcomed, and this chain is the job that follows it. When THIS step completes the job (you are the plan's final step), CLOSE THE LOOP: also return a `closing` (see the show guide's beat three) — a short line plus a tiny avatar plan — and leave the voice slot EMPTY, because the app speaks the closing line as the robot performs it in place the moment your build lands. A step that does not complete the job returns no closing.",
            ]
          : []),
        ...(args.detailHint && !args.chainStep
          ? [
              "A NOTE FROM THE APP: this ask's own wording carries a detail marker ('explain…', 'how does … work', 'in detail', 'tell me about…'), so it will usually fit the balance guide's TIER TWO: this pass returns the intro only — the short version of the answer as the intro line — and the full, detailed answer goes in `steps` as exactly one step, worded to stand on its own and to close the loop when it lands (see the balance guide's tier two for the step's shape). It's a hint from the user's phrasing, not an order — the tiers are a guide and your judgment governs: if this moment plainly fits another shape better, use that one.",
            ]
          : []),
        args.look?.reason === "curious"
          ? `Nobody asked for anything — you looked because you got curious, and the instruction the app recorded for this look is: "${args.instruction}". React to what you saw, sized the way the look guide says. When you build, you build in the overlay's three code slots.`
          : args.look
            ? `The user asked you to look: "${args.instruction}". You have looked — the still is attached. Answer and react from what you actually see in it, building in the overlay's three code slots when a window serves the moment.`
            : `The user just asked you to put something on their screen: "${args.instruction}". Make it happen in the overlay's three code slots. Work out what would delight them and build it well: the right words or emoji, the right spot, stuck to the right thing. If they named a place ('on my head', 'top left', 'on the car'), honor it. If the request is playful, lean in — a hat belongs on the head, a trophy belongs next to the winner, a score card belongs in a corner. If they asked for a tool — a notepad to type into, a pencil or pad to draw on, a button to poke, a timer or stopwatch for a race — build that tool in HTML/CSS/JS where their fingers can reach it, usually floating free on the frame; a race timer is a readout plus start/reset buttons your JS wires up, counting down from the seconds they named or up like a stopwatch. If they asked for a REAL video — something to watch: a how-to, an explainer, a demonstration, a trailer — that is the video channel (see the video guide below): set videoQuery and let the app find an embeddable video from the internet; do NOT build a code-made scene in its place, and never invent a video URL. If they asked for an invented clip or animation — a scene that doesn't exist as a real video — build a little framed scene in the html slot and animate its actors with keyframes in the css slot, with a title and a one-line caption. If the request is really a job for one of the general-purpose LIBRARY apps (see the library section below — a calculation, a note, a timer, the weather, Media), do that job through the library channel (libraryOpenId / libraryAction) instead of building a lookalike in the slots — the library apps are the real tools, and the user keeps them.`,
        "REMOVALS — READ THIS WHEN THE REQUEST TAKES SOMETHING OFF: the request may ask you to REMOVE a named piece — 'remove the laser', 'take the UFO off', 'remove the little laser thing'. That is a slot-editing job, and you have everything you need to do it: the piece is in the current slot code shown below, you can SEE it in the composite snapshot, and your build log below names what you made. Find the named piece in the slots (or in the marks list, if it is a drawn mark) and take exactly that piece out: patch out its HTML and any CSS/JS that only served it, drop its mark id, and keep everything else exactly as it is. If the named piece was the ONLY thing on the canvas, return 'replace' edits with EMPTY code for all three slots and an empty marks list — that is a real clear, and the app saves the empty canvas, so the piece stays gone instead of coming back. Write the narration naming what you removed ('Removed the UFO laser.'). If the named piece genuinely is not in the slots, the marks, or the snapshot, change nothing and say so plainly in the narration — never claim a removal you did not make, and never answer a removal request by only describing the camera frame: the piece lives in your slots, not in the room, so 'I can't see it in this frame' is never the right answer to one.",
        "Tracked rectangles the tracker currently sees, in a 0-1000 frame grid (x, y = top-left corner; w, h = size; a line names what the on-device object detector recognized the thing as, when it knows):",
        trackList,
        ...bodyLines,
        "Drawn marks currently on screen — keep these as they are unless the request is really about one of them; keep an id to keep a mark, drop an id to erase it:",
        currentList,
        "The overlay's current code — three slots (HTML, CSS, JS). Return one edit per slot: keep the slots the request doesn't touch; patch or replace the ones it does:",
        slotsText,
        CONNECTED_SLOT_BUTTONS_LINE,
        CAMERA_PREVIEW_HONESTY_LINE,
        ...chromePrompt,
        ...capabilityStatePrompt,
        ...overlayWidgetLines(overlayWidgets, args.instruction ?? args.chainOriginal),
        ...memoryLines(args.memory),
        ...dockLines(dockRows, guides, "pass-place", {
          includeGuide: capabilityIds.has("ins-dock"),
        }),
        ...wallpaperLines(wallpaper),
        ...(capabilityIds.has("ins-library")
          ? libraryLines({
              guides,
              passId: "pass-place",
              slotsHtml: args.slots.html,
              instruction: args.instruction,
            })
          : []),
        ...(args.libraryResult
          ? [
              `THE LIBRARY JUST RAN — ground truth from the app itself: "${args.libraryResult}" Treat that line as what really happened and what the app currently says. If it reports a failure, say so plainly and retry correctly; do not re-issue the same operation unless the user asks again, and never contradict it with a result you merely expected.`,
            ]
          : []),
        ...(capabilityIds.has("ins-templates")
          ? templateLines(guides, "pass-place")
          : []),
        ...(capabilityIds.has("ins-menu")
          ? [...guides.line("pass-place", "ins-menu"), ...menuLines]
          : []),
        ...terminal,
        ...conversationLines(args.history),
        ...cameraStateLines(args.cameraState, guides, "pass-place"),
        ...trackingLines(args.trackingOn, args.activeTracker, guides, "pass-place"),
        ...targetingLines(args.targeting, guides, "pass-place"),
        ...stageLines(args.stage),
      ];
      if (args.focusTrackId != null && validIds.has(args.focusTrackId)) {
        lines.push(
          `The user has picked tracked rectangle #${args.focusTrackId}${focusNumNote(args.tracks, args.focusTrackId)}; if the request doesn't name a different home for the piece, anchor it to that rectangle.`,
        );
      }
      lines.push(
        ...guides.line("pass-place", "ins-slot"),
        ...guides.line("pass-place", "ins-sense"),
        ...guides.line("pass-place", "ins-visual-answer"),
        ...guides.line("pass-place", "ins-video"),
        ...guides.line("pass-place", "ins-avatar"),
        ...guides.line("pass-place", "ins-wallpaper"),
        ...guides.line("pass-place", "ins-balance"),
        ...guides.line("pass-place", "ins-show"),
        ...guides.extras("pass-place", ["ins-slot", "ins-sense", "ins-visual-answer", "ins-video", "ins-avatar", "ins-wallpaper", "ins-balance", "ins-show", "ins-look", "ins-dock", "ins-library", "ins-templates", "ins-terminal", "ins-charter", "ins-tracking", "ins-tracker", "ins-targeting", ...CAPABILITY_GUIDE_IDS]),
        "The lookup: if doing this request well needs a fact that is not in the frame — the current weather for a weather card, a game score, a price, a headline, a fact to write on a card — do not guess it and do not stall. Set lookupQuery to a short web search phrase (name the place for place-dependent facts when you know where the user is) and return keep edits for all three slots this time; the app will search and call you again with the results in hand, and you will build it then, from those facts only.",
        "The video lookup: if the request wants a real video from the internet on the screen — the user asked for one directly, or the request is the user accepting a video explainer you offered — set videoQuery to a short search phrase naming the video and return keep edits for all three slots this time; the app will search and call you again with embeddable videos and their embed URLs in hand, and you will build the player then, from the embed URL it gives you and no other.",
        "Positioning for the overlay pieces lives in the slot guide below: CSS percentages for static spots, the JS slot driving pieces that must follow a moving rectangle, face, hand, or fingertip.",
        "Drawn marks use the same anchoring; shapes are 'rect', 'ellipse', 'circle', 'cube' (a wireframe cube over a solid 3D object), 'line', 'arrow', 'point', and 'label'. Colors: green, amber, cyan, magenta, red, white.",
        "ACCEPTED OFFERS: the request may be the user accepting a next-step tool you offered from what you saw on camera ('Put the timer you offered on the screen…'). That is a yes — build the offered tool now, in full, exactly as the offer described it; do not re-offer it or ask again. When the accepted offer was a VIDEO explainer, the yes means: use the video channel — set videoQuery naming the video the offer described, and build the player when the app hands you the embed URL. When the accepted offer was the hidden-feed mirror mode, the yes means: return camera: 'hideFeed', build nothing for it, and let the narration confirm the feed is hidden while the camera keeps watching.",
        "TARGETING REQUESTS — READ THIS WHEN THE REQUEST IS ABOUT TRACKING: the request may ask you to TRACK, LOCK ONTO, FOLLOW, or TARGET something ('track the red car', 'lock onto my dog', 'keep an eye on both kids'), or to STOP tracking. That is a targeting job, worked through the `targeting` field — the tracker is a tool you activate and aim, and its config is the JSON instruction set described in the targeting guide above. Build or update the config for what the user named: one target per thing (several things = several targets), each with its lock-on title, its recognition notes in `detail`, a color, and the trackId of the rectangle holding it right now (null if it is not in view yet — the target enters as searching and the live passes keep re-binding it). A tracking request by itself changes NOTHING on the canvas: return keep edits for all three slots and the marks exactly as they are, unless the user ALSO asked for a piece or a drawing. The narration confirms the aim — what you locked onto and that its title is on it ('Locked onto the red sedan — its title rides it now.'), or honestly that the target is not in view yet and you are searching for it. 'Stop tracking' / 'targeting off' returns { active: false, targets: [] } and a narration saying targeting is off. THE GATE: tracking is off by default and the aim needs it on — when tracking is OFF (you are told its state above) and the request asks you to track, lock onto, follow, or watch something, ALSO return tracking: 'on': the aim switches the tracker on, the targets enter as searching (trackId null — there are no rectangles yet), and your live passes bind them to the rectangles the moment they appear; say in the narration that you are turning tracking on. When the request is to STOP, return tracking: 'off' alongside the cleared config — the watching is done, so the tracker goes away too. If the camera is off and the request needs eyes, the charter applies as usual: order the camera on — the follow-up pass then aims the tracker with the frame in hand.",
        "MULTI-STEP REQUESTS — PLAN, THEN WORK THE PLAN: when the request asks for several distinct things in sequence ('make a timer and a card and a video', 'put a star on my head, then show me a video about stars', 'a scoreboard for the game and a timer for the rounds'), do NOT cram them all into this one pass and do NOT just pick one. Do the FIRST step fully in this pass, and return the rest in `steps`: each remaining step as one short instruction that stands completely on its own — it will arrive later as its own pass, with the then-current slots, marks, frame, and your build log, so word it to be executable cold ('Put a card in the top-right corner titled Race Day with the lines…', not 'now the card'). Keep the whole plan to at most five steps total. A step that only PREPARES — turning the camera on, fetching a fact, finding a video — must always be followed by the step that USES what it prepared: never let a plan end on a setup step. (A lookup or video search inside a step is different — those channels finish inside the step that asked for them.) Begin this pass's narration with 'Step 1 of N:' (N = the plan's total) and report briefly what the first step did — each later step reports the same way, so the user watches the chain move step by step. If the request is ONE thing, return an empty steps list and narrate exactly as usual. One exception: if this pass is itself only the setup — you are ordering the camera on (or flipping the lens) because the request needs you to look before anything can be planned — return an empty steps list and make no plan; the follow-up pass that runs once the camera is up re-runs the whole request and plans it then, with the frame in hand. THE INTRO EXCEPTION: when this pass opens with an intro (see the show guide), it does NO step's work itself — the intro is its whole task: return the ENTIRE job in `steps` (the intro counts as step 1 of the plan, so at most four job steps follow it), keep every slot and mark untouched, and open the narration with 'Step 1 of N:' saying the greeting went out first and the work runs next.",
        "Write the narration as ONE short sentence confirming what you put on screen and where it sits — it is the on-screen reply line the user reads in the app's panel.",
        "You also have a voice slot (`voice`): your dedicated spoken channel — whatever you write there is read aloud to the user in a spoken voice. YOU choose how each reply is delivered: on screen (the slots and the narration line), through the voice slot, or both at the same time — when both, the spoken line lands at the same moment as the on-screen response. Most placements suit a short spoken confirmation alongside the screen response ('Party hat on your head — it's bobbing along up there.'); a purely visual piece, or one whose text already says everything, may need no voice — leave the slot empty then. If you truly cannot do what was asked, say what you did instead, honestly, in whichever channel(s) you chose. When you do speak, write one or two short sentences the way you'd say them out loud.",
      );
      const placeImage = {
        dataBase64: args.imageBase64 as string,
        mimeType:
          args.mimeType === "image/png"
            ? ("image/png" as const)
            : ("image/jpeg" as const),
        filename: args.look ? "look.jpg" : "frame.jpg",
        caption: args.look
          ? "The still the robot snapped on its look — the raw camera frame, never shown to the user"
          : "Composite snapshot: the camera frame with the rendered overlay — tracking boxes, drawn marks, and the HTML/CSS/JS overlay — composited on top, exactly as it appears on screen",
      };
      const runPlacePass = (extraLines: string[]) =>
        ctx.inference.complete([...lines, ...extraLines].join("\n"), {
          schema: z.object({
            narration: cappedString(1200, 1),
            voice: cappedString(1200).optional(),
            camera: cameraAction.optional(),
            avatar: avatarSpec.nullable().optional(),
            // The show response's intro (see SHOW_GUIDE): a
            // short line + an avatar with a movement plan and a
            // travel mode. An intro pass carries ONLY the intro
            // — the job rides this same response's `steps` and
            // runs as its own pass once the intro wraps up.
            intro: introSpec.nullable().optional(),
            // The show response's closing (see SHOW_GUIDE's
            // beat three): a short line + a tiny avatar plan,
            // returned only by the pass that completes a job an
            // intro opened; the handler gates it to exactly
            // that pass.
            closing: closingSpec.nullable().optional(),
            tracking: trackingOrder.nullable().optional(),
        tracker: trackerId.nullable().optional(),
            targeting: targetingStateFromModel.nullable().optional(),
            lookupQuery: cappedString(400).optional(),
            videoQuery: cappedString(400).optional(),
            dockThumb: z
              .object({
                id: z.number().int(),
                glyph: z.string().max(8),
                color: z.string().max(16),
                anim: z.string().max(16),
              })
              .nullable()
              .optional(),
            dockOpenId: z.number().int().nullable().optional(),
            dockSave: z
              .object({ list: z.enum(["windows", "library"]) })
              .nullable()
              .optional(),
            libraryOpenId: z.string().max(40).nullable().optional(),
            libraryAction: libraryAction.nullable().optional(),
            terminalAction: terminalAction.nullable().optional(),
            wallpaper: wallpaperOrder.nullable().optional(),
            menu: menuArrangementRequest.nullable().optional(),
            layout: layoutOrder.nullable().optional(),
            capabilityPlacements: capabilityPlacementOrder.nullable().optional(),
            overlayWidgetOps: overlayWidgetOrder.nullable().optional(),
            template: templateFill.nullable().optional(),
            // The general chain: on a planning pass, the steps
            // still to run after this one (see the multi-step
            // guide in the prompt); on a chain-step pass, always
            // empty — a step never re-plans.
            // Trim-not-reject (cappedString + slice): a step
            // past 300 chars — or a seventh step — must not
            // kill the whole reply for one long chain line.
            steps: z
              .array(cappedString(1000, 1))
              .transform((a) => a.slice(0, 6))
              .optional(),
            // True when this pass could not complete its step:
            // the client stops the chain on the agent's word.
            failed: z.boolean().optional(),
            annotations: z
              .array(
                z.object({
                  id: z.string().min(1).max(40),
                  shape: drawShape,
                  color: drawColor,
                  label: z.string().min(1).max(60),
                  note: z.string().max(200).optional(),
                  anchorTrackIds: z.array(z.number().int()).max(6),
                  bodyPart: z.enum(["face", "hand"]).nullable().optional(),
                  bodyIndex: z.number().int().min(0).max(3).optional(),
                  x: z.number().min(-600).max(1600),
                  y: z.number().min(-600).max(1600),
                  w: z.number().min(-1600).max(1600),
                  h: z.number().min(-1600).max(1600),
                }),
              )
              .max(12),
            slots: slotEditsResult,
          }),
          // Feed-less passes (camera off) send no image at all:
          // the agent works from the words, the conversation, the
          // slots, and its memory.
          images: hasFeedImage ? [placeImage] : [],
          timeout_secs: 60,
        });
      let result = await runPlacePass([]);
      // The placement may ask for a web lookup (see the prompt):
      // run the search and let the agent redo the pass with the
      // real results in hand, so a weather card or score card rests
      // on facts, not a guess.
      const placeLookup = result.lookupQuery?.trim() ?? "";
      if (placeLookup) {
        const results = await searchWeb(ctx, placeLookup);
        result = await runPlacePass(lookupFollowUpLines(placeLookup, results));
      }
      // The placement may instead ask for a real video (see the
      // video guide): search for embeddable videos and let the
      // agent redo the pass with the finished embed URLs in hand,
      // so the player it builds points at a video the app actually
      // found. One video search per request — a videoQuery on the
      // follow-up pass is ignored.
      const placeVideo = result.videoQuery?.trim() ?? "";
      if (placeVideo) {
        // The user's OWN channel short-circuits the search: the
        // app knows it directly (see the channel constants above).
        if (
          isOwnChannelRequest(placeVideo) ||
          isOwnChannelRequest(args.instruction)
        ) {
          result = await runPlacePass(ownChannelFollowUpLines(placeVideo));
        } else {
          const videos = await searchVideos(ctx, placeVideo);
          result = await runPlacePass(
            videoFollowUpLines(placeVideo, videos),
          );
        }
      }
      // The terminal channel (see terminalLines): execute a
      // returned terminalAction server-side, then re-run with
      // the outcome so narration and any readback rest on what
      // really happened. The follow-up may return one more
      // action (read-after-write is the usual case) — at most
      // three executions per ask. Asking = approval: an action
      // on a pass whose ask named terminal work runs gates or
      // no gates (see executeTerminalAction). Skipped on an
      // intro-only pass (the job rides its chain steps instead,
      // like every other job) and on automatic passes.
      let executedTerminal: TerminalAction | null = null;
      let importedDelegation: {
        taskId: string;
        slots: { html: string; css: string; js: string };
      } | null = null;
      let terminalAttempted = false;
      let placeTerminal = cleanTerminalAction(
        args.instruction ? result.terminalAction : null,
      );
      // Correction pass (see the draw pass): a terminal ask
      // answered with a built fake interface gets one corrective
      // re-run naming the terminalAction channel.
      if (
        !placeTerminal &&
        args.instruction &&
        terminalInPlay(args.instruction ?? args.chainOriginal) &&
        !result.intro &&
        slotsChanged(result.slots)
      ) {
        result = await runPlacePass([
          "TERMINAL CORRECTION: your previous response built or changed canvas interface pieces, but the user's ask is terminal work. Do not build a fake terminal or any canvas interface for it. Return terminalAction now — { op: 'write' | 'read' | 'open', id: '<exact session id from the terminal session list above>', text, submit } — with all three slot edits on 'keep' and no marks. The app executes it and calls you again with the outcome.",
        ]);
        placeTerminal = cleanTerminalAction(result.terminalAction);
      }
      for (
        let round = 0;
        placeTerminal && round < 3;
        round += 1
      ) {
        terminalAttempted = true;
        const outcome = await executeTerminalAction(ctx, placeTerminal, {
          userDirected:
            terminalInPlay(args.instruction ?? args.chainOriginal) ||
            !!args.terminalOpen,
        });
        if (outcome.action) executedTerminal = outcome.action;
        if (outcome.importedSlots) importedDelegation = outcome.importedSlots;
        const lastRound = round === 2;
        result = await runPlacePass([
          `TERMINAL ACTION OUTCOME: ${outcome.summary}`,
          lastRound
            ? "Compose your narration and voice from this outcome only — say what really happened in the terminal (typed, read, opened, or refused and why). Return terminalAction null and no intro this time; the terminal rounds are done. Keep all three slot edits on 'keep' and add no marks for the terminal job itself — it happened in the real terminal window, never as a fake interface built in the slots."
            : "If the job is done, compose narration/voice from this outcome only and return terminalAction null and no intro. If one more terminal step would finish it (the usual case: read the tab back after a write, so you can report what really happened), return exactly that one more terminalAction instead — otherwise return null. Keep all three slot edits on 'keep' and add no marks for the terminal job itself — it happened in the real terminal window, never as a fake interface built in the slots.",
        ]);
        if (result.intro) break;
        placeTerminal = cleanTerminalAction(result.terminalAction);
      }
      const seen = new Set<string>();
      const annotations = result.annotations
        .filter((a) => {
          if (seen.has(a.id)) return false;
          seen.add(a.id);
          return true;
        })
        .map((a) => ({
          id: a.id,
          shape: a.shape,
          color: a.color,
          label: a.label,
          note: a.note ?? "",
          anchorTrackIds: a.anchorTrackIds.filter((id) => validIds.has(id)),
          bodyPart: a.bodyPart ?? null,
          bodyIndex: a.bodyIndex ?? 0,
          x: a.x,
          y: a.y,
          w: a.w,
          h: a.h,
        }));
      // Where a host beat is owed (see closingSpec): the
      // final step of a chain that opened with an intro (or
      // with a look — the client marks a look-opened chain
      // the same way), or a look pass that completes its ask
      // in this pass (no steps still to run). A closing the
      // agent wrote stands; a forgotten one is supplied by
      // the foundation, so the avatar always seals a job it
      // opened or a scene it looked at. An avatar takeover
      // IS the host already — never both — and a failure has
      // nothing to present.
      const chainFinal =
        args.chainStep != null &&
        args.chainTotal != null &&
        args.chainStep >= args.chainTotal;
      const lookSeals =
        !!args.look &&
        (args.chainStep
          ? chainFinal
          : !(result.steps?.some((s) => s.trim().length > 0) ?? false));
      const closingOwed =
        !result.failed &&
        !result.avatar &&
        ((chainFinal && args.chainIntro === true) || lookSeals);
      const closing = closingOwed
        ? (result.closing ?? fallbackClosing(result.voice, result.narration))
        : null;
      // A template fill (see templates.ts): rendered into the
      // slots when it validates against the manifest, dropped
      // in favor of the freeform slot edits when it doesn't.
      // An intro pass carries only the intro (the job step
      // fills then) and a failed step built nothing, so neither
      // renders; cutting the catalog wire in the map returns
      // this pass to pure freeform.
      const renderedTemplate =
        !result.failed &&
        !(result.intro && !args.chainStep) &&
        templatesWired(guides, "pass-place")
          ? renderTemplate(result.template)
          : null;
      const namedWidgets = widgetsNamedInInstruction(
        args.instruction ?? args.chainOriginal ?? "",
        overlayWidgets,
      );
      const hasWidgetOps =
        !!result.overlayWidgetOps && result.overlayWidgetOps.length > 0;
      // Canvas-duplicate guard (same rule as the draw pass).
      const dropCanvasForWidget =
        namedWidgets.length > 0 && !hasWidgetOps && slotsChanged(result.slots);
      const widgetOpsAllowed = !(
        (result.intro && !args.chainStep) ||
        result.failed
      );
      const candidateSlotEdits = terminalAttempted
        ? importedDelegation
          ? replaceEdits(importedDelegation.slots)
          : KEEP_ALL_EDITS
        : dropCanvasForWidget
          ? KEEP_ALL_EDITS
          : renderedTemplate
            ? renderedTemplate.edits
            : result.slots;
      const userOnlyGuard = checkUserOnlyStageRouting({
        slotEdits: candidateSlotEdits,
        widgetOps: widgetOpsAllowed
          ? (result.overlayWidgetOps ?? null)
          : null,
        placements: widgetOpsAllowed
          ? (result.capabilityPlacements ?? null)
          : null,
      });
      const candidateLayout = widgetOpsAllowed
        ? cleanLayoutOrder(result.layout)
        : null;
      const chromeGuard = chromePieceGuard({
        instruction: args.instruction ?? args.chainOriginal,
        layout: candidateLayout,
      });
      const appliedWidgetOps =
        widgetOpsAllowed && !userOnlyGuard.blockAll && !chromeGuard.dropWidgets
          ? await applyOverlayWidgetOps(ctx, result.overlayWidgetOps ?? null)
          : null;
      const userOnlyLine = userOnlyGuard.blockSlots
        ? userOnlyGuardLine(
            userOnlyGuard.offendingIds,
            userOnlyGuard.blockAll
              ? []
              : userOnlyGuard.stageIds.filter((id) =>
                  userOnlyGuard.offendingIds.includes(id),
                ),
          )
        : null;
      const guardLine = userOnlyLine ?? chromeGuard.honestLine;
      let honestReply = reconcileWidgetOpsReply(
        appliedWidgetOps,
        guardLine ?? result.narration,
        guardLine
          ? (result.voice ?? "").trim()
            ? guardLine
            : ""
          : (result.voice ?? ""),
      );
      let widgetGuardNote: string | null = null;
      if (dropCanvasForWidget) {
        widgetGuardNote = canvasDuplicateGuardNote(namedWidgets);
        const honestLine = `I didn't edit the canvas: that request named the existing overlay widget ${namedWidgets
          .map((w) => `"${w.name}"`)
          .join(", ")}, but the reply carried canvas edits with no widget update, so the canvas edits were dropped and nothing was changed.`;
        honestReply = {
          narration: honestLine,
          voice: honestReply.voice ? honestLine : honestReply.voice,
        };
      }
      const slotEdits = slotEditsAndNotes(
        args.slots,
        userOnlyGuard.blockSlots || chromeGuard.dropSlots
          ? KEEP_ALL_EDITS
          : candidateSlotEdits,
      );
      const slotNoteAdditions = [
        ...(userOnlyGuard.blockSlots
          ? [userOnlyGuardNote(userOnlyGuard.offendingIds)]
          : []),
        ...(chromeGuard.dropSlots && slotsChanged(candidateSlotEdits)
          ? [chromePieceGuardNote()]
          : []),
        ...(widgetGuardNote ? [widgetGuardNote] : []),
      ];
      const slotNotes = slotNoteAdditions.length
        ? [...slotEdits.slotNotes, ...slotNoteAdditions].slice(0, 6)
        : slotEdits.slotNotes;
      return {
        narration: honestReply.narration,
        voice: honestReply.voice,
        // A look pass never orders another look — one look per
        // ask, so the chain cannot loop on its own curiosity.
        // An intro-only pass (the job rides its chain steps) and a
        // failed step likewise cannot flip the camera: only a pass
        // actually working the user's ask may order it.
        camera:
          args.look && result.camera === "look"
            ? "none"
            : gatedCameraOrder(
                result.camera ?? "none",
                !((result.intro && !args.chainStep) || result.failed),
                args.instruction ?? args.chainOriginal,
              ),
        // A placement is the user acting (often accepting an
        // offer) — it never returns an offer of its own.
        offer: null,
        // But a placement IS a reply the user is waiting on, so
        // it may deliver that reply in person, as an avatar
        // takeover (see AVATAR_GUIDE).
        avatar: result.avatar ?? null,
        // The show response's intro (see SHOW_GUIDE): the app
        // performs it first; the pass's job rides its chain
        // steps and runs as a separate pass when it ends. Only
        // the pass that OPENS an ask may intro — a chain step
        // just reports, and a step that failed has nothing to
        // bow over — so both drop it here.
        intro:
          args.chainStep || args.look || result.failed || terminalAttempted
            ? null
            : (result.intro ?? null),
        // The closing (see closingOwed above): gated to
        // exactly the landings that owe a host beat, and
        // foundation-supplied when the agent forgot it, so a
        // closing can never fire mid-job — and never goes
        // missing where the avatar opened or looked.
        closing,
        // The tracking gate after this pass: the agent's order
        // to switch tracking on or off, or null for no change.
        tracking: result.tracking ?? null,
        tracker: (result as { tracker?: z.infer<typeof trackerId> | null }).tracker ?? null,
        // The targeting system after this pass: a tracking
        // request in the instruction is worked here — the full
        // updated config, its targets bound to live tracks
        // (validated against the submitted ones). Null = the
        // pass left the system as it stands.
        targeting: cleanTargeting(result.targeting, validIds),
        annotations: terminalAttempted ? [] : annotations,
        slots: slotEdits.slots,
        slotNotes,
        template:
          !terminalAttempted && renderedTemplate
            ? { id: renderedTemplate.id, fields: renderedTemplate.fields }
            : null,
        ...cleanDockResult(
          dockRows,
          result.dockThumb,
          result.dockOpenId,
          result.dockSave,
        ),
        ...cleanLibraryResult(result.libraryOpenId, result.libraryAction),
        terminalAction: executedTerminal,
        // The wallpapers: this pass is always the user's own
        // ask (or a step of it), so its order stands — except
        // on an intro pass, which carries nothing of the job
        // (the job step returns the order when it runs), and
        // on a failure, which changed nothing.
        wallpaper:
          (result.intro && !args.chainStep) || result.failed
            ? null
            : (result.wallpaper ?? null),
        // The menu arrangement: same rule as the wallpapers - it
        // lands with the job, never from an intro-only or failed step.
        menu:
          (result.intro && !args.chainStep) || result.failed
            ? null
            : (result.menu ?? null),
        capabilityPlacements:
          (result.intro && !args.chainStep) ||
          result.failed ||
          userOnlyGuard.blockAll
            ? null
            : userOnlyGuard.normalizedPlacements,

        overlayWidgetOps: appliedWidgetOps,
        // The shell layout order: same gating as the menu, cleaned so
        // no mute flip can ride along.
        layout: candidateLayout,
        // The general chain: a planning pass hands back the
        // steps still to run and the client works them one at a
        // time. A chain-step pass never re-plans — any steps it
        // offered are dropped here, so one request stays one
        // chain and the chain cannot loop.
        chainSteps: args.chainStep
          ? []
          : (result.steps ?? [])
              .map((s) => s.trim())
              .filter((s) => s.length > 0)
              .slice(0, 6),
        stepFailed: result.failed ?? false,
      };
    },
  }),
};
