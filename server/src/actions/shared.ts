// Shared building blocks for the server actions: the schemas and
// prompt-line helpers more than one domain composes (draw marks,
// grid boxes, targeting, camera/stage state, conversation memory).
// Split out of the original single actions.ts; ../actions.ts is
// the entry that registers every action.

import { z } from "../sdk-shim";
import type { GuideSet } from "./map";

export const okResponse = z.object({ ok: z.literal(true) });

export const drawShape = z.enum([
  "rect",
  "ellipse",
  "circle",
  "cube",
  "line",
  "arrow",
  "point",
  "label",
]);

export const drawColor = z.enum(["green", "amber", "cyan", "magenta", "red", "white"]);

// ---- Camera control: the agent operates the camera ----
// The camera is a tool the agent works, not a requirement for the
// app to run: the chat, the canvas, and the voice slot all work
// with the feed off (the hybrid). The drawing / placement passes
// receive the camera's current state and return one camera order
// per response, which the client carries out on the hardware —
// the same start/stop/flip/torch functions the buttons and chat
// commands drive. "none" (the default) leaves the camera alone.
// "hideFeed" / "showFeed" work the camera-HIDDEN (mirror) mode:
// the camera keeps running — the agent keeps seeing the frame and
// hand tracking keeps working — but the user's screen stops
// showing the feed and shows only the canvas on a blank stage,
// for a phone mirrored to a TV or projector, where painting the
// feed would mirror it into itself in an infinite loop. "look"
// is the LOOK ACTION (2026-12-12, the first step of the scanning
// concept): the robot uses the camera WITHOUT displaying it —
// the client hides the feed (waking the camera hidden first when
// it was off), snaps one still, saves it, and runs a look pass
// over that still; the agent reacts however it decides with the
// tools it already has, and what the user sees is the robot's
// recreation of the scene as a window, never the raw feed. WHEN
// the agent may use these orders is governed by the CAMERA
// CHARTER (the CAMERA_CHARTER constant below), handed to it on
// every pass that can return an order.
export const cameraAction = z.enum([
  "none",
  "on",
  "off",
  "selfie",
  "rear",
  "flashOn",
  "flashOff",
  "hideFeed",
  "showFeed",
  "look",
]);

export type CameraAction = z.infer<typeof cameraAction>;

/** An instruction that explicitly forbids turning the camera on (e.g.
 *  "open the camera preview, but don't turn the camera on", "without
 *  turning on the camera", "keep the camera off"). Used to deterministically
 *  strip any camera-wake order from an otherwise instructed Robot pass. */
const CAMERA_ON_REFUSAL_RE =
  /\b(?:don'?t|do\s+not|never|must\s+not|should\s+not|shouldn'?t)\s+(?:turn|switch)\s+(?:the\s+|your\s+)?camera\s+on\b|\b(?:don'?t|do\s+not|never|must\s+not|should\s+not|shouldn'?t)\s+(?:turn|switch)\s+on\s+(?:the\s+|your\s+)?camera\b|\b(?:don'?t|do\s+not|never|must\s+not|should\s+not|shouldn'?t)\s+(?:start|wake|activate|enable|use)\s+(?:the\s+|your\s+)?camera\b|\bwithout\s+(?:turning\s+(?:on\s+)?(?:the\s+|your\s+)?camera|starting\s+(?:the\s+|your\s+)?camera|waking\s+(?:the\s+|your\s+)?camera|activating\s+(?:the\s+|your\s+)?camera|enabling\s+(?:the\s+|your\s+)?camera|using\s+(?:the\s+|your\s+)?camera|(?:the\s+|your\s+)?camera|turning\s+it\s+on)\b|\bkeep\s+(?:the\s+|your\s+)?camera\s+off\b|\b(?:the\s+|your\s+)?camera\s+(?:stays?|remains?|keeps?|must\s+stay|should\s+stay)\s+off\b|\b(?:the\s+|your\s+)?camera\s+off\b|\bno\s+camera\b/i;

export function instructionForbidsCameraOn(
  instruction?: string | null,
): boolean {
  return !!instruction && CAMERA_ON_REFUSAL_RE.test(instruction);
}

/** The camera-order gate: only an instructed pass (a user's ask
 *  being worked) may flip the camera. Automatic passes — a draw
 *  pass with no instruction, an intro-only setup pass, a failed
 *  step — have their orders dropped to "none" here, server-side,
 *  whatever the model returned. When the instruction explicitly
 *  forbids turning the camera on, every wake/show order is forced to
 *  "none" too (an explicit "off" may remain off). The charter in the
 *  prompt is the guidance; this is the lock. */
export function gatedCameraOrder(
  order: CameraAction | null | undefined,
  instructed: boolean,
  instruction?: string | null,
): CameraAction {
  if (!instructed) return "none";
  const next = order ?? "none";
  if (
    instructionForbidsCameraOn(instruction) &&
    next !== "none" &&
    next !== "off"
  ) {
    return "none";
  }
  return next;
}

// The tracking gate: in camera mode TRACKING IS OFF BY DEFAULT —
// the tracker does not run on its own when the camera starts,
// and the agent is not watching. A pass returns this order to
// switch tracking on (when the user asks it to look or track
// something, or when the agent decides it needs to look) or off
// (when the looking is done); null leaves the gate exactly as it
// stands. While the gate is off there are no tracked rectangles
// and no live passes; the agent still receives each pass's frame
// snapshot, so it can answer a quick question from the snapshot
// alone without switching tracking on. Turning tracking on also
// starts the agent's live watching; turning it off clears the
// rectangles, the labels, and the targeting locks with it.
export const trackingOrder = z.enum(["on", "off"]);

// The trackers cycle: exactly ONE tracker runs at a time
// (the user's call, 2026-12-10). "off" = no tracker; "objects" =
// the rectangle tracker (on-device object detector first, edge
// fallback); "hands" = hand + face landmarks; "body" = the NEW
// full-body pose tracker (33-landmark skeleton — shoulders,
// elbows, hips, knees, ankles — the joints drift detection and
// set completion read). The user cycles them by tapping the
// on-screen tracker toggle (Off → Objects → Hands → Body →
// Off); the agent activates one at a time by returning the
// `tracker` field of a pass ("objects" / "hands" / "body" /
// "off"), and the request's `activeTracker` says which one is
// running right now. The legacy `tracking` on/off order still
// works and maps onto objects/off.
export const trackerId = z.enum(["off", "objects", "hands", "body"]);

export const cameraState = z.object({
  // What is feeding the app right now: the live camera, a still
  // photo the user picked, a simulated feed (a video playing as
  // the camera, for testing), or nothing at all (the blank state).
  feed: z.enum(["camera", "photo", "none", "video"]),
  // Mirror mode: the camera is running but its picture is hidden
  // from the user's screen — only the canvas shows. The agent
  // still receives the frame exactly as usual.
  feedHidden: z.boolean(),
  torchOn: z.boolean(),
  torchSupported: z.boolean(),
});

// The stage's real size in CSS pixels — the overlay root's box,
// measured on the device by the client on every build pass. The
// agent sizes what it builds against these numbers: anything
// wider or taller than the stage is clipped at its edges and
// gone (the failure that erased a Snake game's arrow pad — the
// agent had built it without ever knowing the stage's size).
export const stageSize = z.object({
  w: z.number().int().min(0).max(10_000),
  h: z.number().int().min(0).max(10_000),
});

// One AI-drawn mark. Coordinates are relative to the mark's anchor
// region (see drawFrame): x/y = position, w/h = size — or, for line
// and arrow, the offset from the start point to the end point. The
// ranges deliberately extend past 0-1000 so a mark can sit outside
// its anchor box. A mark anchors to tracked rectangles
// (anchorTrackIds), to a body part (bodyPart — "face", or "hand" with
// bodyIndex picking which hand), or to nothing, in which case its
// grid covers the whole frame: the whole screen is the canvas.
export const drawAnnotation = z.object({
  id: z.string().min(1).max(40),
  shape: drawShape,
  color: drawColor,
  label: z.string().min(1).max(60),
  note: z.string().max(200),
  anchorTrackIds: z.array(z.number().int()).max(6),
  bodyPart: z.enum(["face", "hand"]).nullable().default(null),
  bodyIndex: z.number().int().min(0).max(3).default(0),
  x: z.number().min(-600).max(1600),
  y: z.number().min(-600).max(1600),
  w: z.number().min(-1600).max(1600),
  h: z.number().min(-1600).max(1600),
});

// ---- HTML overlay canvas: three code slots ----
// The agent authors the overlay as real code in three slots: an
// HTML slot (markup that becomes the innerHTML of the overlay
// root over the feed), a CSS slot (a stylesheet for that
// markup), and a JS slot (a script the client runs against the
// real overlay DOM — it receives the root element and an api
// exposing the live tracks and body parts, so it can read and
// change what is on screen, stick pieces to moving things, and
// power real interactive tools). Each pass the model returns
// one edit per slot: "keep" leaves the slot untouched,
// "replace" swaps in the full new content, and "patch" swaps
// one exact snippet (`find`, copied from the current content)
// for new text (`code`) — so the overlay can be overwritten,
// updated, or adjusted in small pieces. The feed itself is
// never replaced — this is an AR layer on top of it.
/** Slot size caps (chars). Raised 2026-12-17 (24k/16k/24k →
 *  36k/24k/48k) now that slot sizes are discoverable at authoring
 *  time — pass prompts state current sizes vs caps and every
 *  delegation import writes an IMPORT-RESULT.md verdict — so a
 *  bigger cap gives games headroom without silent empty-slot
 *  failures. Single source of truth: every enforcement point
 *  references SLOT_CAPS instead of literals. */
export const SLOT_CAPS = { html: 36_000, css: 24_000, js: 48_000 } as const;

export const overlaySlots = z.object({
  html: z.string().max(SLOT_CAPS.html),
  css: z.string().max(SLOT_CAPS.css),
  js: z.string().max(SLOT_CAPS.js),
});

// One edit to one slot, as returned to the client.
export const slotEdit = z.object({
  mode: z.enum(["keep", "replace", "patch"]),
  code: z.string(),
  find: z.string(),
});

export const slotEdits = z.object({
  html: slotEdit,
  css: slotEdit,
  js: slotEdit,
});

// The slot edits as the model returns them (defaults filled in
// by cleanSlotEdits).
export const slotEditResult = z.object({
  mode: z.enum(["keep", "replace", "patch"]).default("keep"),
  code: z.string().max(SLOT_CAPS.js).default(""),
  find: z.string().max(6_000).default(""),
});

export const slotEditsResult = z.object({
  html: slotEditResult,
  css: slotEditResult,
  js: slotEditResult,
});

// A rectangle in the 0-1000 frame grid, used for tracked rectangles
// and for the body parts the on-device tracker is following.
export const gridBox = z.object({
  x: z.number().min(0).max(1000),
  y: z.number().min(0).max(1000),
  w: z.number().min(0).max(1000),
  h: z.number().min(0).max(1000),
});

export const gridPoint = z.object({
  x: z.number().min(0).max(1000),
  y: z.number().min(0).max(1000),
});

// A tracked hand: its box plus the real fingertip positions from
// the on-device hand-landmark model (thumb → pinky) and whether the
// user is pinching (thumb tip touching index fingertip) right now.
export const gridHand = gridBox.extend({
  fingertips: z.array(gridPoint).max(5).optional(),
  pinching: z.boolean().optional(),
});

// A full-body pose from the Body tracker: its box plus the
// named joints (0-1000 grid) drift / form work reads.
export const gridPose = gridBox.extend({
  joints: z
    .object({
      nose: gridPoint.nullable().optional(),
      leftShoulder: gridPoint.nullable().optional(),
      rightShoulder: gridPoint.nullable().optional(),
      leftElbow: gridPoint.nullable().optional(),
      rightElbow: gridPoint.nullable().optional(),
      leftWrist: gridPoint.nullable().optional(),
      rightWrist: gridPoint.nullable().optional(),
      leftHip: gridPoint.nullable().optional(),
      rightHip: gridPoint.nullable().optional(),
      leftKnee: gridPoint.nullable().optional(),
      rightKnee: gridPoint.nullable().optional(),
      leftAnkle: gridPoint.nullable().optional(),
      rightAnkle: gridPoint.nullable().optional(),
    })
    .optional(),
});

// A next-step offer: the agent noticed a scenario happening in
// the frame (something cooking, a game mid-play, a room mid-mess)
// and is offering the tool that scenario calls for — offered,
// never forced. `scenario` names what it saw in plain words,
// `tool` names the tool it would put on the screen, and
// `instruction` is the build order the client sends back through
// the placement path when the user accepts. Null = no offer this
// pass (the common case — most scenes call for nothing).
export const scenarioOffer = z.object({
  scenario: z.string().min(1).max(160),
  tool: z.string().min(1).max(80),
  instruction: z.string().min(1).max(1000),
});

// ---- The targeting system: the tracker as the agent's tool ----
// The tracker finds rectangles — the on-device object detector
// first (whole objects, labeled with what it recognizes), the
// edge detector as the fallback for anything unrecognized; a
// track carries the detector's label when it has one. The
// TARGETING SYSTEM is how the agent aims the tracker. It is not
// always on: the
// agent activates it, decides what it tracks — one thing or
// several — and customizes it through a JSON targeting config,
// the same JSON-instruction-set shape as the orb dock's windows:
// { active, targets: [{ key, title, detail, color, trackId }] }.
// `key` is the agent's short id for a target; `title` is its
// LOCK-ON TITLE — the Terminator-style recognition title the app
// draws ON the tracked thing itself (a plate riding its
// rectangle), distinct from the Live AI label cards, which are
// the agent's per-rectangle descriptions and keep working as
// before; `detail` is the agent's private recognition notes for
// re-finding the thing as tracks churn; `color` is the lock-on's
// color; `trackId` binds the target to the tracked rectangle
// holding the thing right now, or null while the target is still
// searching. Passes receive the current config and return the
// full updated state, or null for "no change". The detection
// layer under it is detector-first (MediaPipe ObjectDetector,
// edges as fallback) — targeting is the agent-controlled layer
// that aims it, and the detector's labels are hints for the
// binding, never a substitute for the agent's own read of the
// frame.
export const targetingTarget = z.object({
  key: z.string().min(1).max(24),
  title: z.string().min(1).max(48),
  detail: z.string().max(160),
  color: drawColor,
  trackId: z.number().int().nullable(),
});

/** The targeting cap: at most THREE targets at once (the user's
 *  call, 2026-12-06) — the agent tracks only what it has a
 *  reason to track, a few deliberate locks, never a screen full
 *  of them. Enforced at every boundary of the targeting path:
 *  the strict schema below caps what the client may SEND and
 *  what an action may RETURN, and cleanTargeting caps what the
 *  model may hand back mid-pass (see targetingStateFromModel). */
export const MAX_TARGETS = 3;

export const targetingState = z.object({
  active: z.boolean(),
  targets: z.array(targetingTarget).max(MAX_TARGETS),
});

/**
 * The LENIENT twin of targetingState, used ONLY as the inference
 * schema for a pass's `targeting` field. It deliberately allows
 * more targets than the cap: if the strict schema were used
 * here, a model that returned a fourth target would fail
 * response validation and the WHOLE pass would throw — the cap
 * would "hold" only by breaking the agent's answer. With the
 * lenient schema the pass succeeds and cleanTargeting refuses
 * the extra targets: the first MAX_TARGETS (in the model's own
 * order — its most deliberate picks first) are kept, the rest
 * are dropped, never bound, never shown.
 */
export const targetingStateFromModel = z.object({
  active: z.boolean(),
  targets: z.array(targetingTarget).max(12),
});

/** Validate a targeting state the model returned against the
 *  tracks it was shown: a lock may only bind to a submitted
 *  track id (anything else becomes "searching"), target keys
 *  never repeat, an inactive state carries no targets, and no
 *  state carries more than MAX_TARGETS targets — extras are
 *  refused here, dropped before the state can reach the client. */
export function cleanTargeting(
  raw: z.infer<typeof targetingStateFromModel> | null | undefined,
  validIds: Set<number>,
): z.infer<typeof targetingState> | null {
  if (!raw) return null;
  if (!raw.active) return { active: false, targets: [] };
  const seen = new Set<string>();
  const targets = raw.targets
    .filter((t) => {
      if (seen.has(t.key)) return false;
      seen.add(t.key);
      return true;
    })
    // The cap, enforced on the model's raw output: everything
    // past the first MAX_TARGETS targets is refused.
    .slice(0, MAX_TARGETS)
    .map((t) => ({
      key: t.key,
      title: t.title,
      detail: t.detail,
      color: t.color,
      trackId:
        t.trackId != null && validIds.has(t.trackId) ? t.trackId : null,
    }));
  return targets.length > 0
    ? { active: true, targets }
    : { active: false, targets: [] };
}

/** Prompt lines telling the agent its point of view: it is the
 *  agent inside a camera app on the user's smartphone, seeing
 *  through its camera. On the selfie (front) camera the camera
 *  is turned back on the user — the person in frame is most
 *  likely the user themselves, the person holding the phone and
 *  being recorded — so the agent treats the face and hands in
 *  view as the user's own and addresses them as the user. On the
 *  rear camera it is watching what the user sees: the user is
 *  behind the phone, and anyone in view is someone or something
 *  they are looking at. Shared by every pass that takes a
 *  facing: the asks, the live audit, and the draw / place / web
 *  passes (via sceneContext). */
export function facingLines(
  facing: "user" | "environment" | undefined,
): string[] {
  if (facing === "user") {
    return [
      "YOUR POINT OF VIEW: you are the agent inside a camera app on the user's smartphone, seeing the world through its camera — and right now that camera is the SELFIE (front) camera, turned back on the user. The person in the frame is most likely the user themselves — the person holding this phone and being recorded. Treat the face and hands in view as the user's own: address them as the user ('you', 'your face', 'your hand'), never as a stranger or 'a person in the frame'. When they ask about the person in view ('what do I look like?', 'what am I wearing?'), they are asking about themselves — answer about them directly. Playful filters and pieces on their face and hands are fair game when they fit the moment or the user asked for them.",
    ];
  }
  if (facing === "environment") {
    return [
      "YOUR POINT OF VIEW: you are the agent inside a camera app on the user's smartphone, seeing the world through its camera — and right now that camera is the REAR camera, pointed out at whatever the user is looking at. You are watching what the user sees: they are behind the phone holding it and are not in the frame, so anyone in view is someone or something the user is looking at, not the user themselves.",
    ];
  }
  return [];
}

// ---- The look action: see without showing ----
// The first step of the scanning concept (the user, 2026-12-12):
// the robot takes a picture on request, or analyzes its
// surroundings when it is curious, and handles the image like
// overlay HTML — it can live in a window and be saved into the
// dock. The camera feed itself is NOT displayed: showing raw
// video decreases the magic, so the robot recreates what it saw
// to the best of its knowledge and reacts on its own, however it
// decides, with the tools it currently has. The client is the
// deterministic foundation (hide/wake the camera hidden, snap
// the still, save it to captures storage, run this pass); this
// guide is handed to the placement pass whenever the request
// carries a look, and the pass's whole existing toolbox —
// slots, marks, voice, avatar, tracking/targeting, library,
// dock save, offers — is the reaction.
export const lookContext = z.object({
  // Why the robot looked: the user asked it to ("look at this",
  // "scan the room", "take a picture", the Look chip), it got
  // curious on its own (the noticing foundation spotted a thing
  // while the feed was hidden and the robot was the eyes), or
  // the agent itself ordered the look on the previous pass.
  reason: z.enum(["asked", "curious", "agent"]),
  // What stirred the curiosity, when the on-device watcher
  // named it ("cup") and how ("entered" / "held-up"); null when
  // only edge detection saw the thing, or the look was asked.
  triggerLabel: z.string().max(60).nullable().optional(),
  triggerReason: z.enum(["entered", "held-up"]).nullable().optional(),
  // The saved still's captures id — the picture the robot took,
  // already in storage. The window embeds it by reference (see
  // LOOK_GUIDE); null when the save failed and no picture
  // exists to embed.
  captureId: z.number().int().positive().nullable().optional(),
});

/** Prompt lines opening a look pass: why the robot looked and
 *  what stirred it, ahead of LOOK_GUIDE. */
export function lookLines(
  look: z.infer<typeof lookContext>,
  guides: GuideSet,
): string[] {
  const why =
    look.reason === "asked"
      ? "THIS IS A LOOK PASS — THE USER ASKED YOU TO LOOK. The app hid the camera feed from their screen (waking the camera hidden first if it was off), snapped the attached still, and saved it. The user is waiting on your reaction to what you saw."
      : look.reason === "curious"
        ? `THIS IS A LOOK PASS — YOU GOT CURIOUS AND LOOKED ON YOUR OWN. The camera was already running with its feed hidden, you were the eyes, and something stirred you: ${
            look.triggerLabel
              ? `the on-device watcher thinks a "${look.triggerLabel.replace(/_/g, " ")}" ${look.triggerReason === "held-up" ? "was held up close to the camera" : "entered your view"}`
              : `something unnamed ${look.triggerReason === "held-up" ? "was held up close to the camera" : "entered your view"}`
          }. The app snapped the attached still and saved it. Nobody asked for this — your reaction is yours to size.`
        : "THIS IS A LOOK PASS — YOU ORDERED THIS LOOK YOURSELF on the previous pass. The app hid the camera feed from the user's screen, snapped the attached still, and saved it. Complete the ask that made you look, from what you now see.";
  const photo =
    look.captureId != null
      ? `The still is saved in captures storage (id ${look.captureId}); a <img data-look-photo> piece in your HTML slot embeds that exact photograph.`
      : "The still could not be saved this time, so there is no photograph to embed — a data-look-photo piece would have nothing to show; build the recreation without it and do not promise the picture was kept.";
  return [why, photo, ...guides.line("pass-place", "ins-look")];
}

/** Prompt lines handing a pass the tracking gate's current
 *  state plus the gate guide. Shared by the passes that can
 *  return a tracking order (analyzeFrame, drawFrame,
 *  placeOverlay). An undefined state (an older client) adds no
 *  lines. */
export function trackingLines(
  trackingOn: boolean | undefined,
  activeTracker: z.infer<typeof trackerId> | undefined,
  guides: GuideSet,
  passId: string,
): string[] {
  if (trackingOn === undefined && activeTracker === undefined) return [];
  const lines: string[] = [];
  if (activeTracker !== undefined) {
    lines.push(
      activeTracker === "off"
        ? "ACTIVE TRACKER RIGHT NOW: none — no tracker is running. The user can tap the on-screen tracker toggle to cycle one on (Off → Objects → Hands → Body), and you can activate one by returning the tracker field."
        : `ACTIVE TRACKER RIGHT NOW: '${activeTracker}' — that is the one tracker running (one at a time). ${
            activeTracker === "objects"
              ? "The rectangles named above are live and your live watching is running."
              : activeTracker === "hands"
                ? "Hand + face landmarks are live; there are no object rectangles right now."
                : "The full-body pose skeleton (33 joints) is live; there are no object rectangles right now. Form, drift, and set completion read these joints."
          }`,
      ...guides.line(passId, "ins-tracker"),
    );
  }
  if (trackingOn !== undefined) {
    lines.push(
      trackingOn
        ? "TRACKING IS ON RIGHT NOW: the tracker is running — the rectangles named above are live, your live watching is running, and the user sees the tracked objects (at most three) on the feed."
        : "TRACKING IS OFF RIGHT NOW: the tracker is not running — there are no rectangles on the user's screen and no live watching. The frame snapshot attached to this pass is still yours to judge; if this pass needs tracking on (the user asked you to look, watch, or track something), return tracking: 'on' with your reply.",
      ...guides.line(passId, "ins-tracking"),
    );
  }
  return lines;
}

/** Prompt lines handing a pass the current targeting config —
 *  the tracker's JSON instruction set as it stands — plus the
 *  targeting guide. Shared by the passes that can return a
 *  targeting update (analyzeFrame, drawFrame, placeOverlay). */
export function targetingLines(
  current: z.infer<typeof targetingState> | undefined,
  guides: GuideSet,
  passId: string,
): string[] {
  if (!current) return [];
  return [
    `THE TARGETING CONFIG RIGHT NOW — the tracker's JSON instruction set, which you own and customize: ${JSON.stringify(current)}`,
    ...guides.line(passId, "ins-targeting"),
  ];
}

// ---- Conversation memory (per session) ----
// The ask path is a continuing conversation, not a series of
// one-shot questions. The client sends the exchanges from THIS
// session's transcript (question + answer, oldest first, capped)
// with each ask; the server keeps nothing between calls, so the
// memory lives and dies with the session — when the app closes,
// the conversation is gone and the next session starts fresh.
// (The canvas memory — saved slots + build log — is separate and
// still persists; only the conversation is session-scoped.)
// A history turn is MEMORY, not user input to police: its caps
// must cover everything the app itself can put in a transcript
// (a chat-mode reply runs to 1500 chars, a quick-lane answer to
// 2000, a chat-mode question to 1000, and a canvas chain report
// has no fixed cap at all). The old caps (500 / 1200) sat BELOW
// those producers, so one long answer poisoned the session:
// every later message re-sent that exchange as history, request
// validation rejected it ("Answer: Must be 1200 characters or
// fewer"), and retrying re-sent the same history and failed the
// same way — the chat was dead until the session ended. So the
// caps now cover the producers, and anything longer is TRIMMED
// for the prompt instead of rejected: the full text stays in
// the client's transcript, the model just remembers the gist's
// opening, marked with an ellipsis. History can never lock a
// conversation again, whatever produced the turn.
export const HISTORY_QUESTION_CAP = 1000;

export const HISTORY_ANSWER_CAP = 2000;

export const trimForHistory = (cap: number) => (text: string) =>
  text.length <= cap ? text : `${text.slice(0, cap - 1)}…`;

/** A model-output string that trims to its cap instead of
 *  failing the whole pass: one over-long chain step (steps.0
 *  past 300 chars) used to reject an otherwise complete reply.
 *  The inference schemas are the lenient side of the boundary —
 *  parsed output is clamped here, and the strict response
 *  schemas downstream still hold. Same pattern as the lenient
 *  targetingStateFromModel twin. Truncation is MARKED with an
 *  ellipsis (like trimForHistory) so a clipped reply, narration,
 *  or query never reads as a complete sentence. */
export const cappedString = (max: number, min = 0) =>
  z
    .string()
    .transform((t) => (t.length <= max ? t : `${t.slice(0, max - 1)}…`))
    .pipe(z.string().min(min).max(max));

export const conversationTurn = z.object({
  question: z
    .string()
    .min(1)
    .transform(trimForHistory(HISTORY_QUESTION_CAP)),
  answer: z.string().min(1).transform(trimForHistory(HISTORY_ANSWER_CAP)),
});

/** Prompt lines handing the model the conversation so far, with
 *  the rule that makes follow-ups work: resolve references from
 *  what was already said, and never claim to be memory-less. */
export function conversationLines(
  history: z.infer<typeof conversationTurn>[],
): string[] {
  if (history.length === 0) return [];
  return [
    "THIS CONVERSATION SO FAR — you and this user are mid-conversation in this session, and you remember what has been said. The earlier exchanges, oldest first:",
    ...history.map(
      (t, i) => `${i + 1}. User asked: "${t.question}"\n   You answered: "${t.answer}"`,
    ),
    "Use this memory. Follow-ups — 'what about that one?', 'the movie I asked about', 'and the other one?', 'tell me more' — refer to these exchanges: resolve them from what was established here together with what the image shows now, not from the image alone. If the user asks whether you remember or what you talked about, answer from this conversation — you DO remember this session. Never say you are one-shot or that you have no memory of past interactions.",
  ];
}
