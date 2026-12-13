// Actions for Edge Tracker.
//
// The camera feed and all detection / tracking run on the client
// (an on-device object detector first, edge detection as the
// fallback, plus the MediaPipe hand/face landmarkers).
// The server is involved in two vision paths:
//  - `askAboutRegion`: the user taps a tracked rectangle and asks about
//    it; the client sends a JPEG crop of that region, the action answers
//    with vision inference, stores the crop as a blob, and saves the
//    Q&A to the history table.
//  - `askAboutScene`: the whole-screen counterpart — the user asks
//    "what is that?" without picking a rectangle; the client sends a
//    full-frame snapshot and the action answers about the scene as a
//    whole, saved to the same history table.
//  - Sensing, not just seeing (both ask actions, `placeOverlay`, and
//    instructed `drawFrame` passes): the agent treats the camera as
//    its eyes, not its only source. When a question or request needs
//    facts the frame cannot hold — the weather outside an indoor
//    frame, a price, news, a schedule — the model returns a
//    `lookupQuery` instead of dead-ending at "I can't see that"; the
//    action runs a real web search (`ctx.tool.web_search`) and runs a
//    second pass that composes the answer (or builds the piece) from
//    the results ONLY, with source URLs copied from the results
//    verbatim. The ask actions return those sources with the answer.
//  - `analyzeFrame` (Live AI loop): while live mode is on, the client
//    periodically sends a downscaled full-frame snapshot plus the
//    current track list; the action returns a scene narration, labels
//    with relevance ratings for the tracks it recognizes, and the
//    most relevant track to focus on. Nothing is persisted.
//  - `analyzeSection` (Live AI loop, section mode): the camera chip
//    menu's toggle switches the loop from single frames to recorded
//    SECTIONS of the feed — the client captures a stretch of seconds
//    (10 by default, 15 at most, set by the timer in the app menu
//    beside the chat box), samples
//    stills in order across it, measures its sound on the device
//    (per-second loudness + pitch-band split — measurements only,
//    never heard, never transcribed), and the action returns what
//    happened across the section in the same response shape as
//    `analyzeFrame`, so the client applies it identically. Nothing
//    is persisted.
//  - `saveCapture` / `listCaptures` / `deleteCapture`: stills the user
//    told the scanner to capture from a tracked rectangle, labeled by
//    vision inference and stored as blobs + rows.
//  - `speakReply`: turns reply text into spoken audio in the app's
//    configured text-to-speech voice via the privileged
//    `synthesizeSpeech` contract (in-process against the seam's TTS
//    adapter standalone); the client plays the returned MP3 instead
//    of using the device's speech-synthesis voice. Nothing is
//    persisted.
//  - `chatReply` (chat mode): the app's second page — a plain,
//    scrollable chat with its own instruction set. Read-only
//    toward the canvas: it answers questions about the app and
//    the platform it runs on, with NO connection to the
//    canvas side (it cannot see the camera or change anything
//    there). The client holds the chat and sends the session's
//    exchanges per call; nothing of the conversation is
//    persisted, so every session starts fresh. What chat mode
//    DOES hold is the robot's wiring map (below): when the talk
//    turns to how the robot works, the reply lights up the
//    pieces it means on the diagram docked in the chat page.
//  - The wiring map (`getMap` / `seedMap` / `saveMap` /
//    `resetMap`): the Interface Robot Map, built into chat mode
//    (2026-12-12) after first shipping as its own Space — every
//    instruction set, brain pass, sense, tool, foundation piece
//    and storage table as one diagram, stored as ONE JSON
//    document in `map_doc`. The JSON is the source of truth —
//    and since 2026-12-12 it is the source of truth for the
//    robot's INSTRUCTION SETS too: each instruction piece (and
//    each library tool) carries its actual guide text in the
//    document, the wires from an instruction set into a brain
//    pass decide which passes receive it, and every pass loads
//    its guides from the stored document (see loadGuides).
//    Editing the map — text, wires, deleting a piece — edits
//    what the robot actually runs; the *_GUIDE constants below
//    are only the built-in defaults a piece falls back to when
//    its text was never written into the document.
//    seedMap inserts the extracted map (robotMapSeed.ts) once,
//    only when nothing is stored; it never overwrites edits.
//  - `drawFrame` (drawing passes inside the single tracking
//    mode): like `analyzeFrame`, but instead of auditing the edge
//    tracker's rectangles, the agent freely chooses what to mark anywhere on
//    the whole screen, how many marks, their shapes and colors.
//    Each mark links to zero, one, or several tracked rectangles,
//    or to a body part (face / hand) the client's on-device body
//    tracker is following, and is positioned in a grid relative to
//    its anchor's box, with out-of-range values allowed so a mark
//    can sit outside its anchor. Unanchored marks use the
//    whole-frame grid. The snapshot it receives is a COMPOSITE —
//    the camera frame with the rendered overlay composited on
//    top — so the agent sees its own work, and the request
//    carries its build log (canvas memory, below).
//  - `placeOverlay` (HTML overlay canvas): the user asks in the
//    chat bar to put something on the screen ("put a party hat on
//    my head", "put a score card on the screen"); the action
//    authors the overlay as real code in three slots — HTML, CSS,
//    and JS — and returns one edit per slot (keep it, replace it
//    whole, or patch one exact snippet) alongside the drawn
//    marks. The client renders the HTML into a DOM root over the
//    live camera feed, applies the CSS, and runs the JS against
//    that real DOM with the live tracks and body parts exposed,
//    so pieces can stick to moving things and tools can really
//    work: the feed stays, this is an AR layer on top of it.
//    `drawFrame` passes edit the same three slots, and receive
//    the same composite snapshot (camera + rendered overlay).
//  - Canvas memory (`getCanvasMemory` / `saveCanvasMemory` /
//    `clearCanvasMemory`): the overlay's current slots plus a
//    build log of what the agent created on the canvas persist
//    server-side. The client restores the saved slots when the
//    app opens (the agent's work is still there), saves them
//    again whenever they change — with the pass narration as a
//    log entry when the agent made something — and sends the
//    recent log entries with each drawing/placement pass, so
//    the agent remembers what it built across passes and
//    sessions instead of starting fresh every time.
//  - The wallpapers (`getWallpaper` / `setWallpaper`): the
//    boot-up intro and the blank canvas each wear a customizable
//    wallpaper — raining ones and zeros on the intro, a
//    wireframe 3D space on the blank canvas, by default. The
//    defaults play until the USER asks for a change; only then
//    does an instructed pass return a `wallpaper` order (the
//    same JSON shape as the avatar's idle field: style, count,
//    color, speed), which the client persists through
//    `setWallpaper` so the look survives reopening. No pass
//    restyles a wallpaper on its own.
//  - `identifyItem`: the user points the scanner at one tracked
//    rectangle (or the Live AI focus lands on one) and asks what the
//    thing is worth / what exactly it is. Vision first tries to name
//    the SPECIFIC item (car model, branded product). Only when it
//    genuinely can does the action run a real web search and ground a
//    typical price range, a few facts, and listing/info links in the
//    results — link URLs are copied from the search results verbatim,
//    never invented. When the item is not specifically recognizable,
//    the action returns basic info about the crop instead, which is
//    also what the live labels and narration already provide.
//    Nothing is persisted.
//  - `webSearch` (the wrapper): the user asks in the chat bar or by
//    voice for something that needs the web — weather, news, a
//    score, a fact. The action runs a real web search on the user's
//    words, then designs an interface representing the answer and
//    builds it into the overlay's code slots (usually a card with
//    the headline answer plus a badge with the key figure),
//    returning the slot edits like `placeOverlay` plus the
//    source links, copied from the search results verbatim. The
//    answer lives on the screen as an interface, not as a chat
//    reply. Ephemeral — nothing is persisted.
//  - The grid-object channel: `analyzeFrame`, `drawFrame`, and
//    `placeOverlay` also receive the objects standing on the 3D
//    marker grid (client grid3d.ts) and return the full updated
//    list, so the agent can place, move, and remove points and
//    shapes at real grid coordinates by id — the bridge between
//    the AI modes and the room grid. `webSearch` only echoes the
//    list back unchanged. Icons (saved-interface launchers) are
//    never the agent's to create, move, or remove. Ephemeral.
//  - The hybrid (camera control): the camera is a tool the agent
//    operates, not a requirement for the app to work. `drawFrame`
//    and `placeOverlay` receive the camera's state (feed on/off/
//    photo, torch on/off/supported) and return a `camera` order —
//    on, off, selfie, rear, flashOn, flashOff, or none — which the
//    client carries out on the real hardware, the same functions
//    the buttons and chat commands drive. `placeOverlay` also
//    accepts NO image at all: with the camera off, the pass runs
//    on the conversation, the canvas slots, and the build log
//    alone — the agent still answers (narration + voice slot),
//    builds on the canvas over the blank screen, and looks things
//    up. How the agent works the camera is governed by the CAMERA
//    CHARTER (see the constant below): look when something is
//    happening or when asked, otherwise watch quietly; switch
//    cameras only when the scenario calls for it, saying why out
//    loud; hide the feed in mirror mode or when asked, never
//    silently; ask first before turning the camera on from off,
//    and before building anything unasked.

import { defineAction, z, type ActionsModule, type Ctx } from "./sdk-shim";
import { desc, eq, lt } from "drizzle-orm";
import { privileged } from "./privileged";
import { parse as acornParse } from "acorn";
import * as schema from "./schema";
import { buildSeedMap } from "./robotMapSeed";

// One web source behind an answer: the title and URL are copied
// from the actual search results server-side — the model picks
// results by index and never writes a URL itself.
const askSource = z.object({
  title: z.string(),
  url: z.string(),
  source: z.string(),
});

const askResponse = z.object({
  id: z.number(),
  label: z.string(),
  answer: z.string(),
  // The web sources the answer rests on when the agent looked the
  // question up (empty when the frame itself answered it).
  sources: z.array(askSource),
});

// Media analysis (the Media library app, on request only): the
// client sends stills it grabbed from the file the user opened —
// the photo itself, or frames sampled across a video — plus the
// user's question when they asked one. Nothing is persisted: the
// file is the user's, the analysis is session conversation.
const mediaAnalysisResponse = z.object({
  label: z.string(),
  answer: z.string(),
  sources: z.array(askSource),
});

const mediaFrame = z.object({
  // One JPEG/PNG still, base64-encoded.
  dataBase64: z.string().min(100).max(3_000_000),
  mimeType: z.string(),
});

const historyResponse = z.object({
  entries: z.array(
    z.object({
      id: z.number(),
      question: z.string(),
      answer: z.string(),
      label: z.string(),
      imageUrl: z.string().nullable(),
      createdAt: z.string(),
    }),
  ),
});

const okResponse = z.object({ ok: z.literal(true) });

const speechResponse = z.object({
  audioBase64: z.string(),
  mimeType: z.string(),
});

// Chat mode's reply: one plain-text answer, sized so it can also
// be read aloud whole by the speakReply action (max 1500 chars),
// plus the wiring-map channel: `showMap` opens the diagram docked
// in the chat page and `mapFocus` names the pieces (map node ids)
// the answer is about, which the client lights up and centers.
// The handler filters mapFocus to ids that exist in the stored
// map document, so the diagram only ever lights real pieces.
const chatReplyResponse = z.object({
  reply: z.string().min(1).max(1500),
  showMap: z.boolean(),
  mapFocus: z.array(z.string().trim().min(1).max(64)).max(6),
  // The lit pieces' labels, filled in by the handler from the
  // stored map (never written by the model) so the chat can name
  // them on the reply's "Show on the map" button.
  mapFocusLabels: z.array(z.string().max(80)).max(6),
});

// What the model itself returns; the handler adds the labels.
const chatReplyInference = chatReplyResponse.omit({ mapFocusLabels: true });

// ---- The wiring map (in chat mode) ----
// One JSON document — { version, nodes, edges } — stored in the
// single map_doc row. The diagram in chat and the raw JSON editor
// both read and write that same document, so the JSON really is
// the source of truth behind the picture; chatReply reads it too.
const robotMapNodeSchema = z.object({
  id: z.string().trim().min(1).max(64),
  label: z.string().trim().min(1).max(80),
  kind: z.enum(["instruction", "pass", "tool", "sense", "foundation", "storage"]),
  detail: z.string().max(1200).default(""),
  // The piece's ACTUAL instruction text, for instruction sets
  // and library tools: the map document is where the robot's
  // guides live now, and every pass reads them from here.
  // Missing = the built-in default text; empty = switched off.
  text: z.string().max(20000).optional(),
  x: z.number().min(-4000).max(8000),
  y: z.number().min(-4000).max(8000),
});

const robotMapEdgeSchema = z.object({
  from: z.string().trim().min(1).max(64),
  to: z.string().trim().min(1).max(64),
  label: z.string().max(60).optional(),
});

const robotMapSchema = z
  .object({
    version: z.number().int().min(1).max(99).default(1),
    nodes: z.array(robotMapNodeSchema).max(400),
    edges: z.array(robotMapEdgeSchema).max(900),
  })
  .superRefine((map, ctx) => {
    const ids = new Set<string>();
    for (const node of map.nodes) {
      if (ids.has(node.id)) {
        ctx.addIssue({ code: "custom", message: `Duplicate node id "${node.id}".` });
      }
      ids.add(node.id);
    }
    for (const edge of map.edges) {
      if (!ids.has(edge.from)) {
        ctx.addIssue({ code: "custom", message: `Edge starts at unknown node "${edge.from}".` });
      }
      if (!ids.has(edge.to)) {
        ctx.addIssue({ code: "custom", message: `Edge ends at unknown node "${edge.to}".` });
      }
    }
  });

type RobotMapDoc = z.infer<typeof robotMapSchema>;

const robotMapResponse = z.object({
  map: robotMapSchema.nullable(),
  version: z.number(),
  updatedAt: z.string().nullable(),
});

type RobotMapResponse = z.infer<typeof robotMapResponse>;

async function readRobotMap(ctx: Ctx): Promise<RobotMapResponse> {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.mapDoc).where(eq(schema.mapDoc.id, 1));
  const row = rows[0];
  if (!row) return { map: null, version: 0, updatedAt: null };
  let parsed: ReturnType<typeof robotMapSchema.safeParse> | null = null;
  try {
    parsed = robotMapSchema.safeParse(JSON.parse(row.json));
  } catch {
    parsed = null;
  }
  return {
    map: parsed?.success ? hydrateMapTexts(upgradeMapDoc(parsed.data)) : null,
    version: row.version,
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function writeRobotMap(
  ctx: Ctx,
  map: RobotMapDoc,
): Promise<RobotMapResponse> {
  const db = ctx.db<typeof schema>();
  const existing = await db
    .select()
    .from(schema.mapDoc)
    .where(eq(schema.mapDoc.id, 1));
  const version = (existing[0]?.version ?? 0) + 1;
  const now = new Date();
  const json = JSON.stringify(map);
  if (existing[0]) {
    await db
      .update(schema.mapDoc)
      .set({ json, version, updatedAt: now })
      .where(eq(schema.mapDoc.id, 1));
  } else {
    await db.insert(schema.mapDoc).values({ id: 1, json, version, updatedAt: now });
  }
  ctx.invalidateQueries();
  return {
    map: hydrateMapTexts(upgradeMapDoc(map)),
    version,
    updatedAt: now.toISOString(),
  };
}

/** The map document chatReply answers from: Marco's stored
 *  document when there is one (his edits are the truth), else
 *  the extracted seed in memory — answering never seeds or
 *  writes anything by itself. */
async function robotMapForChat(ctx: Ctx): Promise<RobotMapDoc> {
  const stored = await readRobotMap(ctx);
  return stored.map ?? robotMapSchema.parse(buildSeedMap());
}

/** Prompt lines handing chatReply the wiring map it can light
 *  up: every piece with its id, and every wire, compactly — so
 *  an answer about how the robot works names real pieces and
 *  real connections, and mapFocus ids are copied, never made up. */
function robotMapLines(map: RobotMapDoc): string[] {
  return [
    `YOUR WIRING MAP — the diagram of yourself that lives in this chat page, docked over the conversation. It has ${map.nodes.length} pieces and ${map.edges.length} wires, in six kinds: instruction sets (the actual guides you are handed — their full text lives in this document, and the wires from an instruction set into a brain pass decide which passes receive it), brain passes (the server actions that run inference), senses (the client engines that feed you), tools (the library apps), foundation (the deterministic machinery), and storage (your tables). The pieces, as id | label | kind | what it does:`,
    ...map.nodes.map(
      (n) => `${n.id} | ${n.label} | ${n.kind} | ${n.detail}`,
    ),
    "The wires (from -> to, with the wire's label when it has one) — how the pieces actually connect:",
    ...map.edges.map(
      (e) => `${e.from} -> ${e.to}${e.label ? ` (${e.label})` : ""}`,
    ),
    "LIGHTING THE MAP: set showMap true and mapFocus to the ids of the pieces your answer is about (1 to 6, the most central first, ids copied exactly from the list above) whenever the user asks how you work, what you can do, what a piece is, how two pieces connect, or asks to see the map / diagram / wiring — the app opens the diagram in chat and lights those pieces and their wires while you explain. A broad 'how do you work' lights a handful of landmarks across the kinds, not everything. When the message is not about your workings (small talk, a general question, the platform), set showMap false and mapFocus empty — do not pop the diagram open uninvited. Never mention ids, showMap, or mapFocus in the reply text itself; talk about the pieces by their labels, and when you light the map, say so naturally ('Watch the pieces light up — ...'). The user can also open the map themselves with the Map button in the chat header, tap any piece to read what it does and what it connects to, ask you about a piece from there, and edit the diagram or its JSON right in chat; Editing the map edits YOU for real: changing an instruction set's text, rewiring it into a different pass, or deleting it changes what the robot actually runs on the next pass — say so plainly when it comes up. You cannot edit the map yourself from here — if asked to change it, point them at the map's Edit and JSON buttons (tap an instruction piece in Edit mode to rewrite its text; Reset in the JSON panel restores the extracted originals).",
  ];
}

const drawShape = z.enum([
  "rect",
  "ellipse",
  "circle",
  "cube",
  "line",
  "arrow",
  "point",
  "label",
]);

const drawColor = z.enum(["green", "amber", "cyan", "magenta", "red", "white"]);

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
const cameraAction = z.enum([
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
const trackingOrder = z.enum(["on", "off"]);

// The trackers cycle: exactly ONE tracker runs at a time
// (Marco's call, 2026-12-10). "off" = no tracker; "objects" =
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
const trackerId = z.enum(["off", "objects", "hands", "body"]);
const TRACKER_GUIDE =
  "THE TRACKERS — ONE AT A TIME: this app has three trackers and exactly one runs at a time (never two together). 'objects' is the rectangle tracker — whole objects with detector labels plus the edge fallback, the rectangles and targeting locks. 'hands' is the hand + face landmark tracker — real fingertips, pinch, face box; overlays stick to hands and face. 'body' is the full-body pose tracker (NEW) — a 33-point skeleton (shoulders, elbows, wrists, hips, knees, ankles) drawn over the person; it is the tracker for form work: drift detection and set completion read these joints. 'off' is no tracker. The user cycles them by tapping the on-screen tracker toggle (Off → Objects → Hands → Body → Off). YOU activate one at a time too: return the `tracker` field of your pass with the tracker you need — 'body' when the user asks for body/form/posture tracking or a workout check, 'hands' for hand/face work, 'objects' for object tracking, 'off' when the tracking is done — and say in the narration which tracker you switched to. The request's activeTracker field tells you which tracker is running right now; leave `tracker` null when it should stay as it is. Switching trackers replaces the running one — the previous tracker's overlays clear. The legacy tracking:'on' still means tracker:'objects' and tracking:'off' means tracker:'off'; prefer the `tracker` field when a specific tracker other than objects is wanted.";

const cameraState = z.object({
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
const stageSize = z.object({
  w: z.number().int().min(0).max(10_000),
  h: z.number().int().min(0).max(10_000),
});

// ---- The grid-object channel ----
// Objects standing on the 3D marker grid (see client grid3d.ts):
// besides the user's own fixed-slot placements, the drawing and
// live-AI actions can now place, move, and remove objects by id,
// at REAL grid coordinates. The grid lives in the anchor marker's
// plane: the paper itself is 1 unit wide, centered at (0, 0), and
// the grid runs from -2.5 to 2.5 on both axes — gx from the
// paper's left to its right as the user faces it, gy from the
// near/bottom edge to the far/top edge. gz is height above the
// paper: 0 rests on it, up to 1.5 floats. 'point' is a small
// glowing dot that marks one exact spot; 'icon' objects are the
// user's saved-interface launchers and are never the agent's to
// create, move, or remove.
const worldObjectKind = z.enum(["cube", "sphere", "pyramid", "point", "icon"]);

const worldObject = z.object({
  id: z.string().min(1).max(40),
  kind: worldObjectKind,
  color: drawColor,
  gx: z.number().min(-2.5).max(2.5),
  gy: z.number().min(-2.5).max(2.5),
  gz: z.number().min(0).max(1.5).default(0),
  label: z.string().max(40).optional(),
});

// The world-object shape as the model returns it (looser: gz and
// label get their defaults in cleanWorldObjects).
const drawResultWorldObject = z.object({
  id: z.string().min(1).max(40),
  kind: worldObjectKind,
  color: drawColor,
  gx: z.number().min(-2.5).max(2.5),
  gy: z.number().min(-2.5).max(2.5),
  gz: z.number().min(0).max(1.5).optional(),
  label: z.string().max(40).optional(),
});

// Never let two grid objects share an id.
function cleanWorldObjects(
  list: z.infer<typeof drawResultWorldObject>[],
): z.infer<typeof worldObject>[] {
  const seen = new Set<string>();
  return list
    .filter((w) => {
      if (seen.has(w.id)) return false;
      seen.add(w.id);
      return true;
    })
    .map((w) => ({
      id: w.id,
      kind: w.kind,
      color: w.color,
      gx: w.gx,
      gy: w.gy,
      gz: w.gz ?? 0,
      ...(w.label ? { label: w.label } : {}),
    }));
}

const GRID_GUIDE =
  "THE 3D GRID — a second canvas besides the screen: a physical grid standing in the room, hung off a paper marker the camera tracks. Objects on it are real 3D things the user sees standing on the marker's paper; they stay put in the room when the user walks around, freeze in place when the marker leaves view, and re-appear when it returns. You can place, move, and remove these objects: return the FULL worldObjects list every pass — keep an id to keep an object (change its gx/gy/gz to move it), drop an id to remove it, invent a new short id (like 'p1' or 'cube2') for a new one. Coordinates are in grid units on the paper plane: the paper itself is 1 unit wide, centered at (0, 0); the grid runs from -2.5 to 2.5 on both axes. gx goes from the paper's left (-2.5) to its right (2.5) as the user faces the paper; gy from the near/bottom edge (-2.5) to the far/top edge (2.5); gz is height above the paper — 0 rests on the paper, up to 1.5 floats above it. Kinds: 'point' is a small glowing dot that marks one exact spot — use it to pin a location ('the keys are here'); 'cube', 'sphere', and 'pyramid' are small standing shapes. Give a point a short label when it marks something specific. 'icon' objects are launchers for the user's saved interfaces: NEVER create, move, or remove an icon — always return icons exactly as given. Colors: green, amber, cyan, magenta, red, white. Place objects when the user asks for something on the grid, or when marking a spot in the room genuinely helps; otherwise return the list unchanged — do not scatter objects unprompted. At most 10 objects besides icons.";

/** Prompt lines describing the grid's state and its current objects. */
function gridContextLines(
  objects: z.infer<typeof worldObject>[],
  gridState: string | undefined,
  guides: GuideSet,
  passId: string,
): string[] {
  const stateLine =
    gridState === "attached"
      ? "Grid state right now: ATTACHED — a marker is in view, so the objects are visible standing in the room."
      : gridState === "frozen"
        ? "Grid state right now: FROZEN — no marker is in view; the grid holds its last pose and the objects come back when a marker returns. Placing or moving objects is still fine."
        : "Grid state right now: SEARCHING — no marker has been seen yet, so placed objects wait for the first marker. Placing them is still fine.";
  const list =
    objects.length > 0
      ? objects
          .map(
            (w) =>
              `${w.id}: kind=${w.kind} color=${w.color} at gx=${w.gx.toFixed(2)}, gy=${w.gy.toFixed(2)}, gz=${(w.gz ?? 0).toFixed(2)}${w.label ? ` label="${w.label}"` : ""}`,
          )
          .join("\n")
      : "(no objects on the grid yet)";
  return [stateLine, "Objects currently on the 3D grid:", list, ...guides.line(passId, "ins-grid")];
}

// One AI-drawn mark. Coordinates are relative to the mark's anchor
// region (see drawFrame): x/y = position, w/h = size — or, for line
// and arrow, the offset from the start point to the end point. The
// ranges deliberately extend past 0-1000 so a mark can sit outside
// its anchor box. A mark anchors to tracked rectangles
// (anchorTrackIds), to a body part (bodyPart — "face", or "hand" with
// bodyIndex picking which hand), or to nothing, in which case its
// grid covers the whole frame: the whole screen is the canvas.
const drawAnnotation = z.object({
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
const overlaySlots = z.object({
  html: z.string().max(24_000),
  css: z.string().max(16_000),
  js: z.string().max(24_000),
});

// One edit to one slot, as returned to the client.
const slotEdit = z.object({
  mode: z.enum(["keep", "replace", "patch"]),
  code: z.string(),
  find: z.string(),
});

const slotEdits = z.object({
  html: slotEdit,
  css: slotEdit,
  js: slotEdit,
});

// The slot edits as the model returns them (defaults filled in
// by cleanSlotEdits).
const slotEditResult = z.object({
  mode: z.enum(["keep", "replace", "patch"]).default("keep"),
  code: z.string().max(24_000).default(""),
  find: z.string().max(6_000).default(""),
});

const slotEditsResult = z.object({
  html: slotEditResult,
  css: slotEditResult,
  js: slotEditResult,
});

// A rectangle in the 0-1000 frame grid, used for tracked rectangles
// and for the body parts the on-device tracker is following.
const gridBox = z.object({
  x: z.number().min(0).max(1000),
  y: z.number().min(0).max(1000),
  w: z.number().min(0).max(1000),
  h: z.number().min(0).max(1000),
});

const gridPoint = z.object({
  x: z.number().min(0).max(1000),
  y: z.number().min(0).max(1000),
});

// A tracked hand: its box plus the real fingertip positions from
// the on-device hand-landmark model (thumb → pinky) and whether the
// user is pinching (thumb tip touching index fingertip) right now.
const gridHand = gridBox.extend({
  fingertips: z.array(gridPoint).max(5).optional(),
  pinching: z.boolean().optional(),
});

// A full-body pose from the Body tracker: its box plus the
// named joints (0-1000 grid) drift / form work reads.
const gridPose = gridBox.extend({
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
const scenarioOffer = z.object({
  scenario: z.string().min(1).max(160),
  tool: z.string().min(1).max(80),
  instruction: z.string().min(1).max(300),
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
const targetingTarget = z.object({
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

const targetingState = z.object({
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
const targetingStateFromModel = z.object({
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

// ---- Avatar takeovers: the agent takes the stage ----
// Besides answering on the canvas, the agent can sometimes
// answer AS an avatar: it returns this spec and the app
// transitions the whole screen to a big animated avatar of the
// agent's choosing, which delivers the reply (the narration
// line is its speech bubble; the voice slot is its spoken
// voice). The agent picks the avatar to fit the moment — the
// circumstances and the emotion of the reply: `form` is the
// shape (the orb is the default placeholder self; robot, blob,
// star, ghost, and heart are the other shapes it can wear, and
// `intro` is the interface robot from the app's boot-up intro —
// its true self, the very robot that greets the user when the
// app opens), `color` its coloration, `mood` the face it
// makes. `bubbles`
// are up to 3 extra short chat bubbles that pop in around it —
// a joke's second beat, a PS, a little aside. `dodge` is play:
// when true, the avatar hops away from the user's first few
// taps ("hey, look what I can do!") before settling and
// letting itself be tapped — the client caps the hops, so the
// tap that sends it away always lands eventually; the avatar
// can never block the user's way back. Null = no takeover
// (the common case — most replies stay on the canvas).
//
// THE STATE MACHINE (`machine`, optional): every avatar runs
// a little state machine — named states (each a face + a
// motion + an optional bubble line of its own) and transitions
// that move between them when a trigger fires: the user taps
// the avatar ("tap"), time passes in a state ("timer", with
// `seconds`), the reply's own mood matches ("mood", with the
// `mood` to match), the spoken line finishes playing
// ("speechEnd"), the user pinches thumb-to-finger in front
// of the camera ("pinch"), or the user's hands get physical
// with the avatar: they drag it around the stage and drop it
// ("drag"), shake it mid-drag with a fast back-and-forth
// ("shake"), or tap it over and over in a burst ("tapFrenzy").
// The agent may program the machine
// for a takeover — custom states and rules fitted to the
// moment (idle → wave on tap → dance on a happy reply →
// sleepy after ten quiet seconds) — or leave `machine` null
// and the avatar runs its built-in default: one state wearing
// the spec's mood, bobbing, tap to go back, exactly as it
// always behaved. The client guarantees the way back whatever
// the machine says: dodge hops still play first when `dodge`
// is set, a tap in a state with no tap transition sends the
// avatar away as usual, and tap-driven moves are capped, so a
// looping machine can never trap the user on the stage.
// The physical play is built into the two avatars the user
// can grab — the idle intro robot on its perch and the
// takeover avatar: both follow the finger when dragged and
// stay where dropped, a shake makes them dizzy (swirly eyes,
// a wobble, a dizzy bubble line, then recovery to idle), and a
// burst of taps makes them angry (angry face, an annoyed line)
// and hop away to a new spot before calming down. The idle
// robot's built-in machine carries those as real states
// (drag / dizzy / angry); on a takeover they play as built-in
// reactions whenever the programmed machine does not claim
// the "shake" / "tapFrenzy" trigger itself.
//
// THE HOVER (`idle`, optional): the avatar floats — little
// particles drift underneath it on its own field, and its
// at-rest bob is a hover, not a bounce. The default look
// (the cartoon hover cone — soft motes plus little
// unconnected rings tapering smaller downward, in the
// avatar's own color, a gentle hover) is
// set out of the box and is what plays whenever `idle` is
// null; the agent customizes it only when the moment calls
// for a different field — sparks and a bouncier hover for a
// celebration, slow bubbles for a sleepy state, no particles
// and a still hover for something serious. It can be set on
// the whole spec (the avatar's field wherever it appears) or
// on a single state (that state's field while it sits there,
// overriding the spec's), so an idle state can carry its own
// look inside a machine.
//
// THINKING IS A STATE TOO: while a pass is working on the
// user's ask, the avatar on screen (the idle robot, a
// takeover, a placed piece) visibly thinks — it wears its
// thinking state: the "thinking" face and a "…" bubble —
// and the green Thinking chip over the stage appears only
// when NO avatar is on screen to think with. The app drives
// it, not a transition: if the machine defines a state named
// "thinking", that state is the look worn while the app
// works; otherwise a built-in thinking look (thinking face,
// the "look" motion, a "…" line) plays over the machine's
// current state, and the machine resumes untouched when the
// reply lands — a takeover then delivers (speaks) the reply
// as it always has.
const avatarFace = z.enum([
  "happy",
  "excited",
  "silly",
  "proud",
  "sleepy",
  "calm",
  "curious",
  // Two faces a state wears that a plain reply mood never
  // needed: the neutral at-rest face, and the dancing face
  // (closed happy eyes, open grin, music notes).
  "idle",
  "dancing",
  // The playful-physical faces: dizzy (spiral eyes, wavy
  // mouth — the shake reaction) and angry (slanted brows, a
  // frown — the tapped-too-many-times reaction).
  "dizzy",
  "angry",
  // The thinking face: eyes cast up, a hand-on-chin thinker
  // look. The app wears it itself — while a pass is working
  // on the user's ask, the avatar on screen shows its
  // thinking state (this face, a "…" bubble) instead of the
  // green Thinking chip; a machine may also name it, and a
  // machine state NAMED "thinking" is the look the app wears
  // while it works.
  "thinking",
]);

// The hover field under the avatar (see the note above):
// what drifts underneath it, how much of it, in what color,
// and how the at-rest bob feels. Null anywhere it appears =
// the default look: the cone, a dozen motes over its rings,
// the avatar's own color, a gentle hover.
const avatarIdle = z.object({
  // "cone" the cartoon hover (the default): soft motes over
  // little unconnected rings that taper smaller downward,
  // sketching a wireframe cone; "motes" the soft glowing
  // dots alone, "sparks" little four-point glints, "rings"
  // expanding ripples on the field, "bubbles" slow hollow
  // circles rising, "none" no particles at all.
  style: z.enum(["cone", "motes", "sparks", "rings", "bubbles", "none"]),
  // How many particles drift under it (0 = no particles;
  // the cone's rings stay, so cone at 0 is the bare cone).
  count: z.number().int().min(0).max(24),
  // The particles' coloration; null = the avatar's own color.
  color: drawColor.nullable(),
  // The hover feel of the at-rest bob: "gentle" (the
  // default), "floaty" (slow, high, drifting), "bouncy"
  // (springy, playful), "still" (no bob — it hangs there).
  hover: z.enum(["gentle", "floaty", "bouncy", "still"]),
});

const avatarStateDef = z.object({
  name: z.string().min(1).max(24),
  face: avatarFace,
  motion: z.enum([
    "bob",
    "bounce",
    "dance",
    "wave",
    "sway",
    "spin",
    "pulse",
    "blink",
    "still",
    // The playful-physical motions: "wobble" is the woozy
    // dizzy rock; "tremble" is the fast, tight angry shake.
    "wobble",
    "tremble",
    // The thinking motion: a slow side-to-side look, like
    // the avatar is turning the question over.
    "look",
  ]),
  // A line of its own for the speech bubble while the avatar
  // is in this state; null = the reply's line stays up.
  line: z.string().min(1).max(120).nullable(),
  // This state's own hover field (see avatarIdle), worn
  // while the avatar sits in this state and overriding the
  // spec's. Null = the spec's field, or the default look.
  idle: avatarIdle.nullable().default(null),
});

const avatarTransitionDef = z.object({
  from: z.string().min(1).max(24),
  to: z.string().min(1).max(24),
  // "drag" / "shake" / "tapFrenzy" are the physical triggers:
  // the user dragged the avatar and dropped it somewhere new,
  // shook it mid-drag, or tapped it in a fast burst. They fire
  // on the avatars the user can grab (the idle robot and
  // takeovers); a placed piece can be tap-frenzied but not
  // dragged, so "drag" / "shake" simply never fire there.
  on: z.enum([
    "tap",
    "timer",
    "speechEnd",
    "pinch",
    "mood",
    "drag",
    "shake",
    "tapFrenzy",
  ]),
  // For "timer": how long the avatar sits in `from` before
  // moving on. Null on every other trigger.
  seconds: z.number().int().min(1).max(120).nullable(),
  // For "mood": the reply mood that fires the move. Null on
  // every other trigger.
  mood: avatarFace.nullable(),
});

const avatarMachine = z.object({
  start: z.string().min(1).max(24),
  states: z.array(avatarStateDef).min(1).max(10),
  transitions: z.array(avatarTransitionDef).max(16),
});

const avatarSpec = z.object({
  form: z.enum(["orb", "robot", "blob", "star", "ghost", "heart", "intro"]),
  color: drawColor,
  mood: avatarFace,
  bubbles: z.array(z.string().min(1).max(120)).max(3),
  dodge: z.boolean(),
  machine: avatarMachine.nullable(),
  // The avatar's hover field (see avatarIdle): the particles
  // drifting underneath it and the feel of its at-rest bob.
  // Null = the default look, set out of the box; a state's
  // own `idle` overrides this while that state plays.
  idle: avatarIdle.nullable().default(null),
});

// ---- The wallpapers: intro + blank canvas ----
// Two surfaces wear a wallpaper: the boot-up intro's backdrop
// and the blank canvas (the stage with no feed picture and no
// window up). Each has a DEFAULT set out of the box — raining
// ones and zeros on the intro, a wireframe 3D space on the
// blank canvas — and the defaults play until the USER asks
// for a change. The agent restyles a surface only on that
// ask, through the `wallpaper` order an instructed pass
// returns (see WALLPAPER_GUIDE): the same JSON shape as the
// avatar's idle field — what plays, how much of it, in what
// color, and how fast it moves. The client persists the order
// through setWallpaper (wallpaper_state), so a restyle
// survives the app closing; a surface with nothing stored is
// on its default, and "default" in an order clears a surface
// back to it. Nothing restyles a wallpaper automatically —
// not a mood, not a build's theme, not an automatic pass.
const wallpaperSpec = z.object({
  // "binary-rain" columns of falling ones and zeros (the
  // intro default); "wireframe" a wireframe 3D space —
  // perspective grid planes and floating wireframe shapes
  // receding to a vanishing point (the blank-canvas default);
  // "starfield" drifting stars; "grid" a flat perspective
  // floor grid under a horizon glow; "motes" soft glowing
  // dots drifting up; "waves" layered flowing lines; "none"
  // no wallpaper at all — the plain dark stage.
  style: z.enum([
    "wireframe",
    "binary-rain",
    "starfield",
    "grid",
    "motes",
    "waves",
    "none",
  ]),
  // How much of it plays — the density knob each style reads
  // its own way (rain columns, grid density and floating
  // shapes, stars, motes, wave lines). 0 = the barest form
  // of the style; the defaults sit mid-range.
  count: z.number().int().min(0).max(48),
  // The wallpaper's coloration; null = the app's neon green.
  color: drawColor.nullable(),
  // How fast it moves: "still" (a frozen frame), "slow",
  // "steady" (the defaults' pace), "fast".
  speed: z.enum(["still", "slow", "steady", "fast"]),
});

// One surface's order inside a pass's `wallpaper` field: a
// full new config, "default" to clear the surface back to
// its default, or null to leave it exactly as it stands.
const wallpaperSurfaceOrder = z
  .union([wallpaperSpec, z.literal("default")])
  .nullable();

const wallpaperOrder = z.object({
  intro: wallpaperSurfaceOrder,
  canvas: wallpaperSurfaceOrder,
});

// The stored wallpapers as getWallpaper / setWallpaper return
// them: each surface's saved config, or null while that
// surface is on its default.
const wallpaperStateResponse = z.object({
  intro: wallpaperSpec.nullable(),
  canvas: wallpaperSpec.nullable(),
});

// The defaults, named for the prompt lines below (the client
// holds the same defaults as renderable configs).
const WALLPAPER_DEFAULTS =
  "the intro's default is raining ones and zeros (binary-rain, count 30, green, steady); the blank canvas's default is a wireframe 3D space (wireframe, count 18, green, slow)";

/** Read the persisted wallpapers (null per surface = default). */
async function loadWallpaper(
  ctx: Ctx,
): Promise<z.infer<typeof wallpaperStateResponse>> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.wallpaperState)
    .where(eq(schema.wallpaperState.id, 1))
    .limit(1);
  const row = rows[0];
  const parse = (json: string | null | undefined) => {
    if (!json) return null;
    try {
      const checked = wallpaperSpec.safeParse(JSON.parse(json));
      return checked.success ? checked.data : null;
    } catch {
      return null;
    }
  };
  return { intro: parse(row?.introJson), canvas: parse(row?.canvasJson) };
}

/** Prompt lines naming the wallpapers as they stand, so a
 *  tweak the user asks for ("make it blue", "slow it down")
 *  keeps the parts they didn't name. */
function wallpaperLines(
  state: z.infer<typeof wallpaperStateResponse>,
): string[] {
  const name = (
    surface: string,
    spec: z.infer<typeof wallpaperSpec> | null,
  ) =>
    spec
      ? `${surface}: ${spec.style}, count ${spec.count}, color ${spec.color ?? "green (default)"}, speed ${spec.speed}`
      : `${surface}: on its default`;
  return [
    `THE WALLPAPERS AS THEY STAND — ${name("intro", state.intro)}; ${name("blank canvas", state.canvas)} (${WALLPAPER_DEFAULTS}).`,
  ];
}

const WALLPAPER_GUIDE =
  "THE WALLPAPERS — ONLY WHEN THE USER ASKS: the boot-up intro and the blank canvas (the stage with no camera picture and no window up) each wear a wallpaper behind everything. They stay exactly as they stand — on their defaults until the user first asks otherwise — and you NEVER restyle one on your own: not to match a reply's mood, not to theme a build, not because a moment feels like it wants a new backdrop. The user asking is the only trigger. When they DO ask — 'change the wallpaper to stars', 'make the intro background blue', 'put the canvas wallpaper back to default', 'no wallpaper, just black' — return the `wallpaper` order: { intro, canvas }, each surface a full config { style, count, color, speed }, the string 'default' to clear that surface back to its default, or null to leave that surface exactly as it stands. A plain 'the wallpaper' with no surface named means the BLANK CANVAS (the one they are looking at); 'intro wallpaper' / 'boot wallpaper' / 'the background when you start up' means the intro; 'both' sets both. Styles: 'wireframe' (a wireframe 3D space — perspective grids and floating wireframe shapes; the canvas default), 'binary-rain' (falling ones and zeros; the intro default), 'starfield' (drifting stars), 'grid' (a perspective floor grid under a horizon glow), 'motes' (soft glowing dots drifting up), 'waves' (layered flowing lines), 'none' (plain dark, no wallpaper). count 0–48 is the density (rain columns, stars, motes, grid density — each style reads it its own way; the defaults sit at 18–30, so a quieter look goes lower, a busier one higher); color is a coloration name or null for the app's neon green; speed is 'still', 'slow', 'steady', or 'fast'. Change the parts they named and keep the surface's current values (named in THE WALLPAPERS AS THEY STAND above; a surface on its default keeps its default's values) for the parts they didn't — 'make it blue' changes only the color. A wallpaper change is worked through this field ALONE: keep all three slots and the marks exactly as they are, never build a wallpaper lookalike in the slots, and confirm it in the narration — an intro change shows at the next boot-up, a canvas change shows whenever the canvas is blank (say so when a window or the camera picture is covering it). On every pass where the user did not ask about the wallpaper, return wallpaper null.";

// ---- The show response: an intro, then the work ----
// A placement reply may open as a little show (see SHOW_GUIDE):
// the agent returns this intro — a SHORT line plus an avatar
// carrying a MOVEMENT PLAN (its state machine, choreographed
// fresh for the ask) — and the app performs the intro FIRST:
// the avatar runs its plan and says the line (spoken aloud;
// the line is also the short answer that lands in the chat
// bubble at once). HOW FAR the performance travels is the
// intro's `mode`, chosen fresh each time: "stay" — the robot
// performs right where it sits, no travel at all; "drift" —
// it inches a little way from its spot, grows a touch, and
// lingers there while it performs, then settles back; "stage"
// — the full trip to the middle of the screen at full size,
// now a slow, lingering glide rather than a quick jump. The
// intro is its OWN task: an intro pass carries nothing of the
// job itself — the job goes back in the pass's `steps`, and
// the moment the intro wraps up (the user taps the avatar
// away, the plan reaches its final state — a state with no
// outgoing transitions — and the avatar steps aside on its
// own, or a hard cap ends a looping plan) the app runs the
// job as a separate pass, its own inquiry, and the build
// lands from THAT pass. Null = no intro (the common case):
// the reply lands all at once, exactly as it always has. An
// intro is an alternative to an avatar takeover on the same
// pass, never a companion to one — the intro is the everyday
// opening bow; the takeover stays the rare in-person moment.
const introSpec = z.object({
  // The easy short response: what the agent heard and what's
  // coming, one or two short sentences, written to be spoken.
  line: z.string().min(1).max(240),
  // How far the performance travels (see SHOW_GUIDE): "stay"
  // performs in place, "drift" inches over and lingers,
  // "stage" takes the full trip to the middle of the screen.
  // Defaults to "stage" when left out, so a plan written
  // without it still lands the way intros always have.
  mode: z.enum(["stay", "drift", "stage"]).default("stage"),
  // The avatar performing the intro, with the movement plan
  // in its machine: two to four states chained by timers,
  // ending in a state with no outgoing transitions.
  avatar: avatarSpec,
});

// ---- The show response's closing: the avatar answers again ----
// When the job an intro opened completes, the completing pass
// returns this closing — a SHORT line plus a TINY avatar plan —
// and the app has the robot perform it IN PLACE, wherever it
// sits, the moment the build lands, speaking the line aloud:
// the intro opens the interaction, the build delivers it, the
// closing answers it. A LOOK seals the same way (2026-12-12,
// Marco: the recreation landed but the avatar never hosted
// it — it sat idle while the window appeared): the app plays
// a small opening reaction while it looks, and the look pass
// returns a closing presenting what it saw. The handler only
// lets a closing through where a host beat is owed — the
// final step of a chain that opened with an intro (or with a
// look), or a look pass that completes its ask — and when
// the agent forgets one there, the handler supplies the
// small fallback below, so the seal happens either way: the
// host reaction is foundation, not the agent's choice to skip.
const closingSpec = z.object({
  // The closing line: "here it is", in one or two short
  // sentences, written to be spoken.
  line: z.string().min(1).max(240),
  // The avatar performing the closing, with a tiny plan in
  // its machine: one or two states (a bounce, a wave, a proud
  // present), ending in a state with no outgoing transitions.
  avatar: avatarSpec,
});

/** The foundation's own closing, supplied by the handler when
 *  a host beat is owed (an intro-opened job completing, a
 *  look landing) and the agent returned none: the intro
 *  robot, in place, a proud wave settling to a happy bob,
 *  saying the agent's own spoken line (its voice slot, else
 *  its narration) so nothing it meant to say is lost — only
 *  the presenting was missing, and this supplies exactly
 *  that. Small on purpose: a seal, not a second show. */
function fallbackClosing(
  voice: string | undefined,
  narration: string,
): z.infer<typeof closingSpec> {
  const raw = (voice?.trim() || narration.trim() || "Here it is!")
    .replace(/\s+/g, " ")
    .trim();
  const line =
    raw.length <= 240
      ? raw
      : `${raw.slice(0, 237).replace(/\s+\S*$/, "")}…`;
  return {
    line,
    avatar: {
      form: "intro",
      color: "green",
      mood: "proud",
      bubbles: [],
      dodge: false,
      idle: null,
      machine: {
        start: "present",
        states: [
          { name: "present", face: "proud", motion: "wave", line: null, idle: null },
          { name: "settle", face: "happy", motion: "bob", line: null, idle: null },
        ],
        transitions: [
          { from: "present", to: "settle", on: "timer", seconds: 1, mood: null },
        ],
      },
    },
  };
}

// The fast lane's reply (see the quickReply action): a simple
// conversational message answered in ONE pass — the answer
// itself, at whatever length the agent judges the moment
// honestly needs, plus the SAME intro a show response opens
// with (introSpec above): the app performs the intro as the
// reply lands — the avatar moves and says the intro line, the
// short form of the answer — and that performance is the
// WHOLE response: no second inquiry follows it, no job, no
// closing. (Changed 2026-12-11 at the user's word: a fast-lane
// reply that arrived as audio alone, the avatar never moving,
// felt like a regression next to the show responses — so the
// simple response gets the same intro, and that's the whole
// thing.)
const quickReplyResponse = z.object({
  answer: z.string().min(1).max(2000),
  intro: introSpec,
});

const analyzeResponse = z.object({
  narration: z.string(),
  focusTrackId: z.number().nullable(),
  // The next-step offer for this pass, or null (see scenarioOffer).
  offer: scenarioOffer.nullable(),
  // The tracking gate after this pass (see trackingOrder above):
  // "on" / "off" when the agent switched tracking, null when it
  // left the gate exactly as it stands.
  tracking: trackingOrder.nullable(),
  // The active tracker after this pass (see trackerId above):
  // which tracker runs now, or null for no change.
  tracker: trackerId.nullable(),
  // The targeting system after this pass (see the targeting
  // schemas above): the full updated config with its locks
  // bound to live tracks, or null when the agent left the
  // system exactly as it stands.
  targeting: targetingState.nullable(),
  labels: z.array(
    z.object({
      trackId: z.number(),
      label: z.string(),
      note: z.string(),
      relevance: z.enum(["high", "medium", "low"]),
    }),
  ),
  // The full 3D-grid object list after this pass (see the
  // grid-object channel above): the agent may place, move, or
  // remove objects by id at real grid coordinates.
  worldObjects: z.array(worldObject).max(12),
});

// A saved dock window's thumbnail, as the agent may set it when
// the user asks for a thumbnail change: the window's id, one
// glyph (an emoji or a letter), one hex color, one animation
// name. The parts are sanitized against the window's current
// thumbnail before they reach the client (see cleanDockResult).
const DOCK_ANIM_NAMES: readonly string[] = [
  "none",
  "bob",
  "spin",
  "pulse",
  "sway",
  "blink",
  "drift",
  "bounce",
  "dance",
  "wave",
  "wobble",
];
const dockThumbChange = z.object({
  id: z.number(),
  glyph: z.string(),
  color: z.string(),
  anim: z.string(),
});

// A save-the-current-window order (see DOCK_GUIDE, job 3): the
// user asked the agent to file the window currently on the
// canvas into one of the dock's two lists — "windows" for
// "save this to the dock", "library" for "save this to the
// tools" / "save this to the tool library". The client carries
// it out through the same saveDockWindow path the manual
// drag-into-the-orb / drag-into-the-tool save uses.
const dockSaveRequest = z.object({
  list: z.enum(["windows", "library"]),
});

// The JSON controls layer for chains: a predetermined chain
// the agent scripts AHEAD of time — the steps and the metadata
// (the purpose, what to write, the proof photo and which
// camera takes it) in JSON, written before anything runs. The
// deterministic foundation executes exactly what was scripted;
// the chain stays the same every time, only the metadata
// changes. The agent directs, the foundation delivers. The
// steps the foundation knows, in order: timer/start (seconds),
// camera/proof (camera: 'selfie' | 'rear' | 'current' | 'off'),
// notes/append (text: the exact line to write down),
// notify/show (text: the line spoken when the job lands).
// cleanChainScript below validates and normalizes a script
// before it ever reaches the client, so a script the
// foundation cannot execute is never registered as a promise.
const chainStep = z.object({
  app: z.enum(["timer", "camera", "notes", "notify"]),
  op: z.string().max(40),
  seconds: z.number().optional(),
  text: z.string().max(500).optional(),
  camera: z.enum(["selfie", "rear", "current", "off"]).optional(),
});
const chainScript = z.object({
  version: z.literal(1).optional(),
  purpose: z.string().max(200).optional(),
  steps: z.array(chainStep).min(1).max(6),
});

// A library action (see the library catalog below): the agent
// operating one of the general-purpose library apps — the app
// it names, the operation, and the operation's fields.
const libraryAction = z.object({
  appId: z.string(),
  op: z.string(),
  expression: z.string().optional(),
  text: z.string().optional(),
  seconds: z.number().optional(),
  url: z.string().optional(),
  // Autonomous tab chain delegation (see libraryLines): when
  // this app's little task completes, its tab minimizes itself
  // and hands the result to the named app's tab, which opens
  // on its own and does its part — nobody carries the message.
  // `chain` is the direction: the whole predetermined chain
  // scripted in JSON ahead of time (see chainScript above).
  // chainTo/chainText are the legacy shorthand — timer ->
  // notes with the user's own words — which the foundation
  // expands into a default script when no script was written.
  chain: chainScript.optional(),
  chainTo: z.string().optional(),
  chainText: z.string().optional(),
});

const drawResponse = z.object({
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
  // The wallpapers (see wallpaperOrder above): a restyle order
  // for the intro and/or blank-canvas wallpaper, returned ONLY
  // when the user asked for a wallpaper change on this pass —
  // the client persists it through setWallpaper. Null on every
  // other pass; the defaults (or the last restyle the user
  // asked for) stand until the user asks again.
  wallpaper: wallpaperOrder.nullable(),
  annotations: z.array(drawAnnotation).max(12),
  slots: slotEdits,
  // The full 3D-grid object list after this pass (see the
  // grid-object channel above).
  worldObjects: z.array(worldObject).max(12),
});

const itemInfoResponse = z.object({
  identified: z.boolean(),
  name: z.string(),
  category: z.string(),
  detail: z.string(),
  priceRange: z.string().nullable(),
  facts: z.array(z.string()),
  links: z.array(
    z.object({
      title: z.string(),
      url: z.string(),
      source: z.string(),
    }),
  ),
});

// The reaction foundation (step 1 of the scanner build,
// 2026-12-11): when the camera notices anything — a thing
// entering the feed or held up to it — the avatar is prompted
// to react. The client notices on-device (notice.ts: baseline
// scene, persistence, cooldowns) and reacts instantly with a
// local line; this pass is the naming half — it reads a crop
// of the noticed thing and returns what it is plus the
// robot's one-line reaction, which replaces the local line in
// the bubble (and is spoken, when voice is on). No scanner
// app, no tab, no label on the feed yet: noticing and
// reacting is the foundation the later steps build on.
const reactResponse = z.object({
  // What the thing is, in a few words ("hex nut", "coffee
  // mug", "a person"). Null when the crop honestly can't be
  // named — the line then admits it instead of guessing.
  name: z.string().min(1).max(60).nullable(),
  // The robot's reaction line for its speech bubble: one
  // short spoken-style sentence that names the thing.
  line: z.string().min(1).max(160),
  // The face the avatar wears for the named reaction.
  face: z.enum(["curious", "excited", "happy", "silly", "proud", "calm"]),
});

const webSearchResponse = drawResponse.extend({
  query: z.string(),
  sources: z.array(
    z.object({
      title: z.string(),
      url: z.string(),
      source: z.string(),
    }),
  ),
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
const placeResponse = drawResponse.extend({
  chainSteps: z.array(z.string().min(1).max(300)).max(6),
  stepFailed: z.boolean(),
  // The show response's intro (see introSpec above): when set,
  // the app performs it first; the pass's job rides its chain
  // steps and runs as a separate pass when the intro ends.
  // Only placeOverlay carries one — drawing passes and
  // web-search builds land directly.
  intro: introSpec.nullable(),
  // The show response's closing (see closingSpec above): the
  // avatar's answering performance when an intro-opened job
  // completes, or null.
  closing: closingSpec.nullable(),
});

const captureResponse = z.object({
  id: z.number(),
  label: z.string(),
  note: z.string(),
  imageUrl: z.string().nullable(),
});

const captureListResponse = z.object({
  entries: z.array(
    z.object({
      id: z.number(),
      label: z.string(),
      note: z.string(),
      imageUrl: z.string().nullable(),
      createdAt: z.string(),
    }),
  ),
});

// The agent's canvas memory: the overlay slots as it last left
// them (null when nothing was ever saved) plus its build log —
// one short entry per thing it created or changed on the canvas,
// newest first. dockWindowId is the canvas window's dock link:
// the orb dock row the window on the canvas was restored from
// (and which its edits keep updating), or null when the window
// was never saved to the dock. It rides along with the slots so
// the link survives the app closing and reopening, exactly like
// the slots themselves do.
const canvasMemoryResponse = z.object({
  slots: z
    .object({
      html: z.string(),
      css: z.string(),
      js: z.string(),
    })
    .nullable(),
  dockWindowId: z.number().nullable(),
  creations: z.array(
    z.object({
      id: z.number(),
      summary: z.string(),
      createdAt: z.string(),
    }),
  ),
});

// The result of a saved-script repair sweep: whether the live
// canvas's saved script was repaired, and the names of any dock
// windows whose saved script was repaired.
const repairSavedScriptsResponse = z.object({
  ok: z.literal(true),
  repairedCanvas: z.boolean(),
  repairedWindows: z.array(z.string()),
});

/** Read the persisted canvas memory (saved slots + build log). */
async function loadCanvasMemory(
  ctx: Ctx,
): Promise<z.infer<typeof canvasMemoryResponse>> {
  const db = ctx.db<typeof schema>();
  const stateRows = await db
    .select()
    .from(schema.canvasState)
    .where(eq(schema.canvasState.id, 1))
    .limit(1);
  const st = stateRows[0];
  const rows = await db
    .select()
    .from(schema.canvasCreations)
    .orderBy(desc(schema.canvasCreations.id))
    .limit(30);
  return {
    slots: st ? { html: st.html, css: st.css, js: st.js } : null,
    dockWindowId: st?.dockWindowId ?? null,
    creations: rows.map((r) => ({
      id: r.id,
      summary: r.summary,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

// One open tab on the tab strip: a window the user has open —
// its own three overlay code slots, the dock row it was
// restored from (its edits keep updating that row while it is
// the active tab), and the library app it is (when the tab is
// a library app opened from the tool library).
const canvasTab = z.object({
  id: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(80),
  slots: overlaySlots,
  dockWindowId: z.number().int().positive().nullable(),
  libraryId: z.string().min(1).max(64).nullable(),
});

const canvasTabsResponse = z.object({
  tabs: z.array(canvasTab),
  activeTabId: z.string().nullable(),
});

/** Read the persisted tab strip: every open tab (with its
 *  window's slots) and which tab is active. Tabs whose dock
 *  link names a dock row that no longer exists come back with
 *  the link dropped — the window simply becomes an unsaved one
 *  again, exactly as a stale canvas-memory link is dropped. */
async function loadCanvasTabs(
  ctx: Ctx,
): Promise<z.infer<typeof canvasTabsResponse>> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.canvasTabs)
    .where(eq(schema.canvasTabs.id, 1))
    .limit(1);
  const row = rows[0];
  if (!row) return { tabs: [], activeTabId: null };
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.tabsJson);
  } catch {
    return { tabs: [], activeTabId: null };
  }
  const checked = z.array(canvasTab).safeParse(parsed);
  if (!checked.success) return { tabs: [], activeTabId: null };
  const tabs = checked.data;
  if (tabs.some((t) => t.dockWindowId != null)) {
    const wins = await db
      .select({ id: schema.dockWindows.id })
      .from(schema.dockWindows);
    const alive = new Set(wins.map((w) => w.id));
    for (const t of tabs) {
      if (t.dockWindowId != null && !alive.has(t.dockWindowId)) {
        t.dockWindowId = null;
      }
    }
  }
  const activeTabId =
    row.activeTabId != null &&
    tabs.some((t) => t.id === row.activeTabId)
      ? row.activeTabId
      : (tabs[tabs.length - 1]?.id ?? null);
  return { tabs, activeTabId };
}

/** Prompt lines handing the agent its build log — its memory of
 *  what it created on the canvas in earlier passes and sessions. */
function memoryLines(memory: string[]): string[] {
  if (memory.length === 0) return [];
  return [
    "YOUR MEMORY — your build log: what you have created or changed on this canvas in earlier passes, most recent first. It is kept for you across passes and across the app being closed and reopened, so you never start from nothing. The slot code above is what is on screen right now; this log is what you made and why — including pieces that may have been cleared since. Build on it: keep and improve what you already made instead of starting over or building a duplicate, and when the user refers to something you built earlier ('the robot', 'that timer'), this log is how you remember it:",
    ...memory.map((m) => `- ${m}`),
  ];
}

// How the agent works with the orb dock, told to the model in
// the drawing / placement passes alongside the dock list
// itself: it may READ every saved window (title, thumbnail,
// saved JSON), and — only when the user asks — change a saved
// window's thumbnail (through dockThumb), open a saved window
// by its thumbnail title (through dockOpenId), or save the
// window currently on the canvas into one of the dock's two
// lists (through dockSave).
const DOCK_GUIDE =
  "WORKING WITH THE DOCK: the dock list above is everything the user has put away — you can read every saved window: its title, its thumbnail, and its saved JSON. Each window is filed in one of the dock's two lists, marked on its line: the saved-windows list (dropped on the orb) or the tool library (dropped on the tool, the orb's tool form — the user reaches it by swiping up on the displayed orb, which only turns the orb into the tool, then tapping the tool to open the library; library-filed windows ride the library feed beside the built-in apps). Three things the user may ask of you about it, and only when they ask: " +
  "(1) CHANGE A SAVED WINDOW'S THUMBNAIL — 'change the thumbnail on that window', 'give the Snake game a frog icon', 'make that window's thumbnail blue and bouncy': return dockThumb with that window's id and its COMPLETE new thumbnail — glyph: ONE emoji or ONE letter; color: one hex color like #ffb02e; anim: one of none, bob, spin, pulse, sway, blink, drift, bounce, dance, wave, wobble. Change the parts they named and keep the window's current thumbnail values for the parts they didn't. A thumbnail always shows the window's OWN content — its lead emoji or first letter, its signature color, its own motion — never status words: never the word 'restored', never the window's title spelled out as its glyph, never anything about saving or restoring. " +
  "(2) OPEN A SAVED WINDOW BY ITS TITLE — 'open the Snake game', 'bring back the race timer': return dockOpenId with that window's id and leave the marks and all three slots exactly as they are — the app restores the window's exact saved JSON onto the canvas itself; never rebuild a saved window in the slots when you were asked to open it. If the title they name is not in the dock list, say so plainly in the narration and return dockOpenId null. " +
  "(3) SAVE THE CURRENT WINDOW — 'save this to the dock', 'save this to the tools', 'save this to the tool library': return dockSave naming the list to file the window currently on the canvas into, and leave the marks and all three slots exactly as they are — the app saves the window itself, through the same save the user's drag into the orb or the tool uses. The mapping is exact: 'save this to the dock' files the window in the saved-windows list — return dockSave { list: 'windows' }. 'Save this to the tools' / 'save this to the tool library' files the window in the tool library — return dockSave { list: 'library' }. The window being saved is the one on the canvas right now; it is not in the dock list above until this save lands, and this job is never about a window already saved. If the canvas is empty there is nothing to save — say so plainly in the narration and return dockSave null. " +
  "When nobody asked about the dock, leave dockThumb, dockOpenId and dockSave null — reading the dock never changes it, and the current canvas window's own thumbnail needs nothing from you: the app derives it from the window's code automatically.";

/** A saved dock window's title with the dock status wrappers
 *  peeled off. A window named from a dock status line ("Restored
 *  “<title>” from the orb dock.") could nest the wrapper again
 *  and again until its stored title read as little but
 *  "restored, restored, restored" — and every retrieve then said
 *  that title back, wrappers and all, in the restore notice and
 *  the spoken line. The client peels the same wrappers for
 *  display (see cleanWindowName in App.tsx); the server peels
 *  them here too, so a wrapped title is never stored again and
 *  never handed to a pass as the window's name. */
function cleanDockWindowName(name: string): string {
  let n = name.trim();
  // Peel one wrapper layer per pass — the opening "Restored “"
  // from the front, the closing "” from the orb dock." from the
  // tail — until none is left. (A name cut at the length cap
  // may have lost its closing wrapper entirely; peeling from
  // both ends handles that too.)
  for (;;) {
    const before = n;
    n = n.replace(/^Restored\s+“/, "").trim();
    n = n.replace(/\s*”\s+from the orb dock\.?$/, "").trim();
    if (n === before) break;
  }
  return n;
}

/** Validate a dock window's serialized slots — the exact checks
 *  saveDockWindow and updateDockWindow both apply before a
 *  window's JSON may enter (or re-enter) the dock: it must parse
 *  as a JSON object whose html/css/js are strings within the
 *  slot size caps — the same caps the canvas itself enforces —
 *  and it must not be an empty canvas. Throws the honest error
 *  the user sees when it isn't. */
function assertDockWindowSlots(slotsJson: string): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(slotsJson);
  } catch {
    throw new Error(
      "That window's data isn't valid JSON — nothing was saved to the dock.",
    );
  }
  const slots = parsed as
    | { html?: unknown; css?: unknown; js?: unknown }
    | null;
  if (
    !slots ||
    typeof slots !== "object" ||
    typeof slots.html !== "string" ||
    typeof slots.css !== "string" ||
    typeof slots.js !== "string"
  ) {
    throw new Error(
      "That window's data isn't a window snapshot — nothing was saved to the dock.",
    );
  }
  if (
    slots.html.length > 24_000 ||
    slots.css.length > 16_000 ||
    slots.js.length > 24_000
  ) {
    throw new Error("That window is too big to fit in the dock.");
  }
  if (!slots.html && !slots.css && !slots.js) {
    throw new Error(
      "The canvas is empty — there's no window to put away yet.",
    );
  }
}

/** Prompt lines handing the agent the orb dock's contents: each
 *  saved window's id, its thumbnail title (the name the user
 *  asks for it by), its thumbnail (glyph, color, animation), and
 *  its saved JSON (shortened when long) — plus the guide for the
 *  three dock jobs it can be asked to do. */
function dockLines(
  dock: {
    id: number;
    name: string;
    slotsJson: string;
    thumbGlyph: string;
    thumbColor: string;
    thumbAnim: string;
    list: string;
  }[],
  guides: GuideSet,
  passId: string,
): string[] {
  if (dock.length === 0) {
    return [
      "THE ORB DOCK: the user's dock (the slot machine) holds no saved windows right now — there is nothing saved to open or re-thumbnail. The guide below still applies: its save job files the window currently on the canvas, which needs nothing saved first.",
      ...guides.line(passId, "ins-dock"),
    ];
  }
  const lines = [
    "THE ORB DOCK — the windows the user has saved into the dock (the slot machine), newest first. Each window's TITLE is the name under its thumbnail — the name the user knows it by and asks for it by. Each line also says which of the dock's two lists the window is filed in: the saved-windows list, or the tool library. Its saved JSON is the exact code it restores from (shortened here when long):",
  ];
  for (const w of dock) {
    const json =
      w.slotsJson.length > 1500
        ? `${w.slotsJson.slice(0, 1500)} …(shortened)`
        : w.slotsJson;
    lines.push(
      `- id ${w.id} · title "${cleanDockWindowName(w.name)}" · filed in: ${w.list === "library" ? "the tool library" : "the saved-windows list"} · thumbnail: glyph "${w.thumbGlyph}", color ${w.thumbColor}, animation ${w.thumbAnim} · saved JSON: ${json}`,
    );
  }
  lines.push(...guides.line(passId, "ins-dock"));
  return lines;
}

/** Load the dock's saved windows for an agent pass: newest
 *  first, capped so the pass prompt stays a sane size. The dock
 *  is server-persisted state, so the pass reads it directly —
 *  always the dock as it actually stands. */
async function loadDockForPass(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  return db
    .select()
    .from(schema.dockWindows)
    .orderBy(desc(schema.dockWindows.id))
    .limit(12);
}

/** Validate a pass's dock answers against the dock list the
 *  pass was actually shown: a thumbnail change or an open
 *  request naming a window that isn't saved is dropped, and a
 *  thumbnail's parts are sanitized — an empty glyph, a malformed
 *  color, or an unknown animation falls back to that window's
 *  current value, so a change only ever lands as a complete,
 *  valid thumbnail drawn from the window's own content. The
 *  save order needs no saved window to validate against — it
 *  files the CURRENT canvas window — so only its list name is
 *  checked: anything but the dock's two real lists is dropped. */
function cleanDockResult(
  dock: {
    id: number;
    thumbGlyph: string;
    thumbColor: string;
    thumbAnim: string;
  }[],
  thumb:
    | { id: number; glyph: string; color: string; anim: string }
    | null
    | undefined,
  openId: number | null | undefined,
  save: { list: string } | null | undefined,
): {
  dockThumb: z.infer<typeof dockThumbChange> | null;
  dockOpenId: number | null;
  dockSave: z.infer<typeof dockSaveRequest> | null;
} {
  let dockThumb: z.infer<typeof dockThumbChange> | null = null;
  if (thumb) {
    const cur = dock.find((d) => d.id === thumb.id);
    if (cur) {
      const glyph = thumb.glyph.trim().slice(0, 8);
      dockThumb = {
        id: cur.id,
        glyph: glyph || cur.thumbGlyph,
        color: /^#[0-9a-fA-F]{6}$/.test(thumb.color.trim())
          ? thumb.color.trim()
          : cur.thumbColor,
        anim: DOCK_ANIM_NAMES.includes(thumb.anim)
          ? thumb.anim
          : cur.thumbAnim,
      };
    }
  }
  const dockOpenId =
    openId != null && dock.some((d) => d.id === openId) ? openId : null;
  const dockSave: z.infer<typeof dockSaveRequest> | null =
    save && (save.list === "windows" || save.list === "library")
      ? { list: save.list }
      : null;
  return { dockThumb, dockOpenId, dockSave };
}

// ---- The general-purpose library: apps the agent can operate ----
// The dock's second list holds built-in general-purpose apps
// (authored client-side as overlay slots in client/src/library.ts).
// They are not just windows to display: each app registers a
// control surface and the agent OPERATES it on the user's behalf
// through this channel — libraryOpenId opens an app by id, and
// libraryAction works the open app (the client opens it first
// when it isn't up). This mirrors the dock channel above.
//
// INSTRUCTION SETS, POINTER-STYLE: the main instruction set
// carries only a one-line POINTER per app below (id, name, its
// operation names) so the standing prompt stays uncluttered.
// Each app's FULL instruction set rides along only when it is
// relevant: while the app is displayed on the canvas (detected
// from the data-lib-app marker in the current slots), or when
// the user's instruction names the app — above all when they
// ASK about it ("how do I use the timer?", "what does the
// weather app do?"), so the set is hidden by default but always
// findable on ask, never sealed away. libraryLines() below
// makes that call per pass.
interface LibraryCatalogEntry {
  id: string;
  name: string;
  /** The one-line pointer the main instruction set carries. */
  pointer: string;
  /** Words in a user instruction that name this app. */
  names: string[];
  /** The app's operation names (validated in cleanLibraryResult). */
  ops: string[];
  /** The app's full instruction set — surfaced only while the
   *  app is displayed or the user names/asks about it. */
  instructions: string;
}

const LIBRARY_CATALOG: LibraryCatalogEntry[] = [
  {
    id: "calculator",
    name: "Calculator",
    pointer:
      "calculator — a working calculator. Ops: calculate (expression), clear.",
    names: ["calculator", "calculate", "calculation", "math"],
    ops: ["calculate", "clear"],
    instructions:
      "CALCULATOR — FULL INSTRUCTIONS (this app is in play): the calculator is a real four-function calculator on the canvas; the user can tap its keys, and you can work it for them. To compute something, return libraryAction { appId: 'calculator', op: 'calculate', expression: '<the arithmetic>' } — write the expression in plain calculator characters (digits, + - * / % . and parentheses; convert their words first: 'twelve times eight' becomes '12*8', 'half of 90' becomes '90/2', '15% of 240' becomes '240*0.15'). The app evaluates it and shows the expression and the result on its display; your narration and voice should state the result plainly ('12 × 8 = 96'). Use the calculator for any arithmetic beyond the trivial — never do long math in your head and never invent a result: if it isn't worth opening the calculator for, it isn't worth answering with a number. op 'clear' resets it. Do NOT rebuild a calculator in the slots — this one is the calculator.",
  },
  {
    id: "notes",
    name: "Notes",
    pointer:
      "notes — the user's notepad, saved on the phone. Ops: append (text), replace (text), read, clear.",
    names: ["notes", "note", "notepad"],
    ops: ["append", "note", "replace", "read", "clear"],
    instructions:
      "NOTES — FULL INSTRUCTIONS (this app is in play): Notes is the user's notepad; whatever is in it persists on the phone across sessions, and the user can type in it directly. To take a note for them ('take a note: …', 'write down …', 'remember this in my notes'), return libraryAction { appId: 'notes', op: 'append', text: '<the note, in the user's own words>' } — append is the default: it adds to the notes without touching what is already there. op 'replace' (text) rewrites the whole pad — only when the user explicitly asks to replace or rewrite everything. op 'read' makes the app report what the notes currently say, so you can answer 'what's in my notes?' from its real content — never recite notes from memory or guess at them. op 'clear' empties the pad and unpins any proof photos — only on an explicit ask. PROOF PINS: when a chained timer finishes, the app snaps one camera photo as evidence and pins it above the pad under a “here's the proof” link, beside the note it proves (the photo also lands in Saved captures storage); the user can tap that link to minimize the photo into the row or unpin it. You never pin, unpin, or describe a proof photo you have not actually seen — op 'read' reports how many are pinned. The user's typing in the pad is sacred (see the slot guide): never rebuild the notes app in the slots or patch around its text.",
  },
  {
    id: "timer",
    name: "Timer",
    pointer:
      "timer — countdown timer and stopwatch. Ops: start (seconds), set (seconds), stopwatch, pause, reset, read.",
    names: ["timer", "stopwatch", "countdown", "proof", "evidence"],
    ops: ["start", "set", "stopwatch", "pause", "reset", "read"],
    instructions:
      "TIMER — FULL INSTRUCTIONS (this app is in play): the timer is a real countdown timer and stopwatch on the canvas. To set a countdown, return libraryAction { appId: 'timer', op: 'start', seconds: <the length in SECONDS> } — always convert what the user said into seconds yourself ('5 minutes' is 300, 'a minute and a half' is 90, 'an hour' is 3600) and say the length back in human words in the narration ('Timer set for 5 minutes and running'). op 'start' sets AND starts it — that is what 'set a timer for…' means. op 'set' (seconds) loads a length without starting. op 'stopwatch' starts a count-up stopwatch (races, workouts). op 'pause' / 'reset' work the showing timer; op 'read' reports the time currently on it. While it runs the timer shrinks itself to a small widget in the corner — counting down does not need the whole screen — and the full card comes back when it finishes. When it finishes, the app flashes TIME! and beeps by itself — you don't need to watch it. THE CHAIN — YOU SCRIPT IT AHEAD OF TIME: the note and the proof photo go together, so whenever the user sets a timer with a purpose — 'set a timer for 5 minutes, I'm about to boil the eggs', 'timer for my workout set', 'when it finishes, note that the eggs are done', 'take a picture when it's done' — you direct the whole job by scripting the predetermined chain in JSON BEFORE anything runs, in the libraryAction's `chain` field: { version: 1, purpose: '<what the job is for, in the user's terms — \'the eggs\', \'workout set 3\'>', steps: [ { app: 'timer', op: 'start', seconds }, { app: 'camera', op: 'proof', camera: 'selfie' }, { app: 'notes', op: 'append', text: '<the exact line Notes will write when it lands>' }, { app: 'notify', op: 'show', text: '<the line spoken when the job lands>' } ] } with libraryAction { appId: 'timer', op: 'start', seconds, chain: <that script> }. The chain is the same every time — timer, proof, note, notification — only the metadata changes, and you write the metadata: the purpose from what they said they're about to do, the note line as the finished record of it ('⏱️ Eggs done — 5 minute timer finished.' — write it as it should read AFTER the job, in their words where they gave words; the foundation writes it exactly as scripted, so never script a line you wouldn't want read back), and the proof camera: 'selfie' is the default (proof of the user doing the thing), 'rear' when the proof is the thing in front of them (the pan, the finished work), 'current' when they said to use the camera as it stands, 'off' only when they said no photo. Scripting a lens directs it ahead of time: if the live camera is on the other lens the app flips it as the timer starts, and if the camera is off it wakes on the scripted lens for the snap — say which camera will take the proof in your narration, so it never feels like it switched itself. Then the foundation delivers exactly what you scripted: the Timer counts down as a widget showing the purpose, minimizes itself into the tab strip when it finishes, the scripted camera snaps ONE photo at that moment as evidence (a picked photo/video feed is never hijacked, and if no photo can be taken the note honestly says so), Notes opens on its own and writes your scripted line with the proof pinned to it — note and image delivered together like a notification, the photo saved into storage behind a “here's the proof” link. Nobody carries the message, and you do NOT append the note yourself, take the photo yourself, or plan it as chain steps. A plain timer with no purpose and no when-it-finishes ask is a plain timer — no chain. Do NOT build a timer in the slots when this app serves — offer or open this one instead.",
  },
  {
    id: "weather",
    name: "Weather",
    pointer:
      "weather — live weather for Springdale, Arkansas. Ops: check, refresh, read.",
    names: ["weather", "temperature", "forecast", "rain", "sunny", "cold", "hot"],
    ops: ["check", "refresh", "read"],
    instructions:
      "WEATHER — FULL INSTRUCTIONS (this app is in play): the weather app shows the LIVE weather for the user's home, Springdale, Arkansas — current conditions, feels-like, humidity, wind, and the next four days — fetched by the app itself from Open-Meteo when it opens and when refreshed. To answer 'what's the weather?' / 'will it rain?' / 'how cold is it?', return libraryAction { appId: 'weather', op: 'check' } (op 'refresh' is the same) and let the app show the real numbers; your narration can say the app is showing Springdale's weather, and on a following pass you can read what's on it from the snapshot, or use op 'read' to have the app report the conditions it is currently showing. Never state a temperature or condition you haven't seen — not from memory, not from the season. The app's place is fixed to Springdale; if the user asks about another place, say the library's weather app covers Springdale and use a web lookup for the other place instead.",
  },
  {
    id: "media",
    name: "Media",
    pointer:
      "media — Media: opens the user's own files (image, video, audio) and plays YouTube/Vimeo links; analyzes an opened file on request. Ops: load (url), open, stop, analyze, ask (text), read.",
    names: ["media", "video player", "video", "player", "audio", "music", "photo", "picture"],
    ops: ["load", "open", "stop", "analyze", "ask", "read"],
    instructions:
      "MEDIA — FULL INSTRUCTIONS (this app is in play): Media (it used to be called the Video player) is the library's media app. Its main job is the user's OWN files: the Open file button opens the device's file picker, and Media displays an image, plays a video file, or plays an audio file (mp3 and the other formats the browser plays) right in its stage, with real playback controls. You cannot pick a file for the user — no agent can reach into their files — so when they ask to show a photo, play a video file, or play a song/audio file from their device, open Media and use libraryAction { appId: 'media', op: 'open' } to pop the file picker, and tell them to pick the file; the app does the rest once they choose. Media also still plays links: to play a video IN MEDIA from a link, return libraryAction { appId: 'media', op: 'load', url: '<the link>' } — the link may ONLY be one the user themselves pasted or named in their request, copied character-for-character, or an embed URL the app handed you in a video follow-up (see the video guide); never a URL you constructed, remembered, or guessed — Media itself rejects anything that isn't a YouTube or Vimeo video. When the user asks to WATCH something they haven't given a link for ('play a video about X', a how-to, a trailer), that is still the video channel: set videoQuery and let the app find the embeddable video; on the follow-up you may either build the player piece as usual or load the handed embed URL into Media with op 'load'. There is no demo clip anymore — it was removed when the app became Media; if the user asks for it, say the demo clip is gone and Media now opens their own files instead. op 'stop' clears Media. The user's own channel rule is unchanged: his videos are a channel card, not a player load. MEDIA ANALYSIS — ON REQUEST ONLY, never automatic: Media can analyze the file the user has opened, but only when the user asks — opening a file never triggers it. When they ask you to analyze / describe / say what's in the opened file ('analyze this', 'what's in this photo?', 'what happens in this video?'), return libraryAction { appId: 'media', op: 'analyze' }: the app itself grabs the stills (the photo itself, or frames sampled across the video) and runs the analysis, and the write-up lands in Media's analysis panel — your narration should just say the analysis is running and will land there, never state findings you haven't seen. Follow-up questions about that same file ('what's the red thing?', 'how many people are in it?') go through op 'ask' with text = their question in their own words; the app answers in the panel. op 'read' makes the app report its latest analysis text, so you can speak or quote it on a later pass. Honest limits, which the app itself states in the panel: analysis works on the user's OWN opened files — a YouTube/Vimeo LINK playing in the embed cannot be analyzed (no stills can be pulled out of an embed), and audio files cannot be listened to yet (the app says so plainly and reports the file's length and format instead) — never claim you heard, transcribed, or analyzed the content of an audio file, and never invent an analysis of a file that isn't open.",
  },
];

/** The library app currently displayed on the canvas, if any:
 *  every library app's HTML carries a data-lib-app marker, so
 *  the app in play is read straight off the current slots. */
function openLibraryAppId(slotsHtml: string): string | null {
  const m = /data-lib-app="([a-z]+)"/.exec(slotsHtml);
  if (!m) return null;
  const raw = m[1] as string;
  // Media used to be the Video player: slots saved before the
  // rename still carry the old "video" marker.
  const id = raw === "video" ? "media" : raw;
  return LIBRARY_CATALOG.some((a) => a.id === id) ? id : null;
}

// The library channel guide — the framing text around the
// per-app pointers. This is the ins-library instruction set:
// its text lives in the map document (this constant is the
// built-in default), and the `{{app pointers}}` line is where
// the catalog's one-line pointers are spliced in at pass time.
const LIBRARY_GUIDE = [
  "THE GENERAL-PURPOSE LIBRARY — built-in apps living in the dock's tool library, each one a real working app you can open AND operate on the user's behalf (they are tools, not pictures of tools). The main set carries only a pointer per app; an app's full instruction set arrives with the pass when that app is displayed or the user names or asks about it:",
  "{{app pointers}}",
  "WORKING THE LIBRARY: (1) OPEN AN APP BY NAME — 'open the calculator', 'show my notes': return libraryOpenId with the app's id and keep the slots and marks as they are — the app puts the app on the canvas itself; never rebuild a library app in the slots. (2) OPERATE AN APP — 'calculate 12×8', 'set a timer for 5 minutes', 'take a note: call mom', 'what's the weather?', 'play this video: <link>': return libraryAction with the app's id, the op, and its fields; the client opens the app first if it isn't up, then the app itself does the work on screen and reports what it did. When you operate an app, keep all three slot edits on 'keep' and the marks unchanged — the action, not slot code, is the work — and write the narration/voice as the result the app will show (state a calculation's answer, a timer's length, that the note was added). (3) ANSWERING ABOUT AN APP — when the user asks how an app works or what it does, its full instruction set is included below whenever they name it: explain it from that set, plainly and briefly, and offer to open it. When nobody is using or asking about the library, leave libraryOpenId and libraryAction null.",
  "AUTONOMOUS TAB CHAINS — YOU SCRIPT, THE FOUNDATION DELIVERS: apps open and close on their own as a chain needs them. A chain is a predetermined job you script in JSON ahead of time — the steps and the metadata (purpose, what to write, the proof photo) written before anything runs — and the deterministic foundation executes exactly what you scripted. The user just tells you 'set a timer, I'm about to do this or that' and the note and the image happen automatically: the chain stays the same every time, only the metadata changes, and the metadata is yours to write. You delegate by returning the worker app's libraryAction carrying `chain`: { version: 1, purpose, steps } — the steps the foundation knows, in order: timer/start (seconds), camera/proof (camera: 'selfie' | 'rear' | 'current' | 'off'), notes/append (text: the exact line to write), notify/show (text: the spoken done-line). The one chain that runs today is timer -> proof -> notes -> notify (the Timer instruction set spells out the script); other chains do not exist yet — if the user asks for one, say the timer chain is the one that runs today and offer that shape instead of pretending. A script the foundation cannot execute (a missing timer or note step, a step it doesn't know) is dropped before anything runs, so script only the known steps, in order. Nobody carries the message in between, including you: never append the result yourself, never plan the handoff as chain steps, and never claim a chain you did not script. Delegate when the user gives the timer a purpose or asks for the when-it-finishes handoff — a plain timer with neither is a plain timer, with no chain.",
  "ONE WORDING TRAP — 'TOOLS' NAMES TWO DIFFERENT THINGS: the built-in apps above are tools you OPEN and OPERATE through this library channel. But 'save this to the tools' / 'save this to the tool library' is NOT a library job: it means filing the CURRENT canvas window into the dock's tool library list — that is the dock's save job (see WORKING WITH THE DOCK above): return dockSave with list 'library' and leave libraryOpenId and libraryAction null.",
].join("\n");

/** Prompt lines for the library: the pointer list always (one
 *  line per app — the main set stays uncluttered), the open
 *  channel guide, and then the FULL instruction set of each app
 *  that is in play this pass — displayed on the canvas, or named
 *  in the user's instruction (which includes asking about it:
 *  "how do I use the timer?" surfaces the timer's set, so the
 *  agent can explain the app from its own instructions). */
function libraryLines(opts: {
  slotsHtml: string;
  instruction?: string;
  guides: GuideSet;
  passId: string;
}): string[] {
  const guideText = opts.guides.wired(opts.passId, "ins-library")
    ? opts.guides.text("ins-library")
    : null;
  if (!guideText) return [];
  const pointers = LIBRARY_CATALOG.map((a) => `- ${a.pointer}`).join("\n");
  const lines = [guideText.replace("{{app pointers}}", pointers)];
  const inPlay = new Set<string>();
  const openId = openLibraryAppId(opts.slotsHtml);
  if (openId) inPlay.add(openId);
  const text = (opts.instruction ?? "").toLowerCase();
  if (text) {
    for (const a of LIBRARY_CATALOG) {
      if (a.names.some((n) => text.includes(n))) inPlay.add(a.id);
    }
  }
  for (const a of LIBRARY_CATALOG) {
    if (inPlay.has(a.id)) {
      const appText = opts.guides.text(`tool-${a.id}`);
      if (appText) lines.push(appText);
    }
  }
  return lines;
}

/** Validate and normalize a chain script the agent wrote,
 *  before anything runs: the foundation executes exactly what
 *  was scripted, so the script is checked against the steps
 *  the foundation actually knows — timer/start, an optional
 *  camera/proof, notes/append, an optional notify/show — and
 *  rebuilt in that canonical order with capped metadata. A
 *  script missing its timer or its note, or naming steps the
 *  foundation cannot execute, comes back null: the delegation
 *  is dropped rather than registered as a promise nothing can
 *  keep. The legacy chainTo/chainText shorthand expands into
 *  the default script (current camera, the user's own words
 *  composed into the note line), so every chain that runs —
 *  scripted or shorthand — runs through the one script path. */
function cleanChainScript(
  action: z.infer<typeof libraryAction>,
): z.infer<typeof chainScript> | null {
  const capSeconds = (n: number | undefined): number | null =>
    typeof n === "number" && isFinite(n) && n > 0
      ? Math.min(Math.round(n), 359_999)
      : null;
  if (action.chain) {
    const steps = action.chain.steps;
    const timer = steps.find((s) => s.app === "timer");
    const notes = steps.find((s) => s.app === "notes");
    const proof = steps.find((s) => s.app === "camera");
    const notify = steps.find((s) => s.app === "notify");
    const known = steps.every(
      (s) =>
        (s.app === "timer" && s.op === "start") ||
        (s.app === "camera" && s.op === "proof") ||
        (s.app === "notes" && s.op === "append") ||
        (s.app === "notify" && s.op === "show"),
    );
    const seconds = capSeconds(timer?.seconds ?? action.seconds);
    if (!known || !timer || !notes || seconds == null) return null;
    const purpose = action.chain.purpose?.trim().slice(0, 200);
    const noteText = notes.text?.trim().slice(0, 500);
    const notifyText = notify?.text?.trim().slice(0, 300);
    return {
      version: 1,
      ...(purpose ? { purpose } : {}),
      steps: [
        { app: "timer", op: "start", seconds },
        ...(proof
          ? [
              {
                app: "camera" as const,
                op: "proof",
                camera: proof.camera ?? ("current" as const),
              },
            ]
          : []),
        {
          app: "notes",
          op: "append",
          ...(noteText ? { text: noteText } : {}),
        },
        ...(notify
          ? [
              {
                app: "notify" as const,
                op: "show",
                ...(notifyText ? { text: notifyText } : {}),
              },
            ]
          : []),
      ],
    };
  }
  if (action.chainTo === "notes") {
    const seconds = capSeconds(action.seconds);
    if (seconds == null) return null;
    const words = action.chainText?.trim().slice(0, 500);
    return {
      version: 1,
      steps: [
        { app: "timer", op: "start", seconds },
        { app: "camera", op: "proof", camera: "current" },
        {
          app: "notes",
          op: "append",
          ...(words
            ? { text: `⏱️ Timer done — ${words.replace(/\.+$/, "")}.` }
            : {}),
        },
        { app: "notify", op: "show" },
      ],
    };
  }
  return null;
}

/** Validate a pass's library answers against the catalog: an
 *  open or action naming an app that doesn't exist is dropped,
 *  an unknown op is dropped, and an action's fields are capped
 *  to sane sizes (a video URL must at least look like a link —
 *  the player itself enforces YouTube/Vimeo). */
function cleanLibraryResult(
  openId: string | null | undefined,
  action: z.infer<typeof libraryAction> | null | undefined,
): {
  libraryOpenId: string | null;
  libraryAction: z.infer<typeof libraryAction> | null;
} {
  const libraryOpenId =
    openId != null && LIBRARY_CATALOG.some((a) => a.id === openId)
      ? openId
      : // Media's old id, from before the rename.
        openId === "video"
        ? "media"
        : null;
  let cleanedAction: z.infer<typeof libraryAction> | null = null;
  if (action) {
    const app = LIBRARY_CATALOG.find(
      (a) => a.id === (action.appId === "video" ? "media" : action.appId),
    );
    if (app && app.ops.includes(action.op)) {
      // The chain script, validated before anything runs (see
      // cleanChainScript): only a timer start can carry one,
      // and only a script the foundation can execute survives
      // — anything else is dropped here, so the client never
      // registers a promise nothing can keep (the guide tells
      // the agent the same, so its narration stays honest).
      const script =
        app.id === "timer" && action.op === "start"
          ? cleanChainScript(action)
          : null;
      const scriptSeconds = script?.steps.find(
        (s) => s.app === "timer",
      )?.seconds;
      cleanedAction = {
        appId: app.id,
        op: action.op,
        ...(action.expression
          ? { expression: action.expression.slice(0, 120) }
          : {}),
        ...(action.text ? { text: action.text.slice(0, 2000) } : {}),
        // The script's timer step is authoritative for the
        // length: what was scripted is what counts down.
        ...(scriptSeconds != null
          ? { seconds: scriptSeconds }
          : typeof action.seconds === "number" &&
              isFinite(action.seconds) &&
              action.seconds > 0
            ? { seconds: Math.min(Math.round(action.seconds), 359_999) }
            : {}),
        ...(action.url && /^https?:\/\/\S+$/.test(action.url.trim())
          ? { url: action.url.trim().slice(0, 500) }
          : {}),
        ...(script
          ? {
              chain: script,
              // The shorthand rides along so the Timer card's
              // arm shows exactly as it always has.
              chainTo: "notes",
              ...(action.chainText
                ? { chainText: action.chainText.slice(0, 500) }
                : {}),
            }
          : {}),
      };
    }
  }
  return { libraryOpenId, libraryAction: cleanedAction };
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
function facingLines(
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

/** Prompt lines telling the agent the camera's current state and
 *  that the camera is ITS tool to operate: the app is a hybrid —
 *  the chat, the canvas, and the voice slot all work with the
 *  camera off, and the agent turns the camera on when it needs to
 *  see, flips lenses, and works the flashlight, by returning a
 *  `camera` order with its response. Shared by the passes that
 *  return a camera order (drawFrame, placeOverlay). */
function cameraStateLines(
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
 *  passes that author the slots (drawFrame, placeOverlay,
 *  webSearch). */
function stageLines(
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
function focusNumNote(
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
function sceneContext(input: {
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
  // The objects currently standing on the 3D marker grid, and the
  // grid's live state — the grid-object channel's shared context.
  worldObjects?: z.infer<typeof worldObject>[] | undefined;
  gridState?: "searching" | "attached" | "frozen" | undefined;
  // The map-loaded instruction sets, and which pass is asking —
  // the grid guide rides only where the map wires it.
  guides: GuideSet;
  passId: string;
}): {
  validIds: Set<number>;
  trackList: string;
  currentList: string;
  slotsText: string;
  bodyLines: string[];
  gridLines: string[];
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
  const slotsText = [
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
  const gridLines =
    input.worldObjects !== undefined
      ? gridContextLines(input.worldObjects, input.gridState, input.guides, input.passId)
      : [];
  return { validIds, trackList, currentList, slotsText, bodyLines, gridLines };
}

// How the three overlay slots work, told to the model in the
// drawing / placement / web actions. The overlay is real code —
// HTML, CSS, and JavaScript — and the JS runs against the live
// overlay DOM.
const SLOT_GUIDE =
  "YOU CAN SEE YOUR OWN WORK: the image attached to each pass is a COMPOSITE snapshot — the camera frame with everything on screen composited on top of it exactly as it renders: the tracking boxes, your drawn marks, and your HTML/CSS/JS overlay as the user actually sees it. So judge your pieces by how they LOOK in the snapshot, not just by the code you wrote: if a piece renders too small, sits in the wrong place, overlaps something important, or its text is cut off or unreadable, patch it this pass. What already looks right, leave alone. " +
  "The overlay is real code you author in THREE SLOTS — html, css, and js — and every pass you return ONE EDIT PER SLOT: mode 'keep' (leave the slot exactly as it is), 'replace' (the slot becomes your `code`, whole), or 'patch' (find the exact snippet in `find` — copied character-for-character from the slot's current content shown above — and swap it for `code`). Patch for small adjustments: rewording a line, moving one piece, changing one color. Replace when the overlay is being rebuilt or the slot is still short. Keep is the default: most passes should keep most slots. " +
  "THE APP PARSE-CHECKS YOUR JS BEFORE IT SHIPS — KNOW THIS BEFORE YOU EVER SAY 'FIXED': after your pass, the app applies your js edit and parses the result exactly as the browser will. A script with a syntax error runs NOTHING at all — not one handler binds, every button on the piece is dead, and no try/catch inside the script can save it, because the script never starts (the classic cause is ONE missing closing brace in a long game script). When your js doesn't parse, the app restores missing closing braces it can prove and throws the edit away when it can't — the previous working script stays on screen, untouched. So a fix only counts when the code you return is complete and balanced: count the closing brace of every function you open, above all in a 'replace', and when you repair a game, work from the slot's current full text instead of stacking patches on code you have not re-read. " +
  "THE DOM: the html slot is the innerHTML of a root element, #ov-root, that covers the whole visible feed; the css slot is a <style> element styling it; the js slot is a script that runs against that real DOM. In the js slot you get two arguments: `root` (the #ov-root element — query it, change it, listen on it) and `api`: api.tracks() returns the tracked rectangles right now as [{id, num, label, x, y, w, h}] in the 0-1000 frame grid (num is the rectangle's on-screen number — 1, 2, 3… in the order they appear — the number the user sees on it and uses in commands like 'rectangle two'; id is the internal identity to match a rectangle across ticks; label is what the on-device object detector recognized the thing as, like 'car', or null when it doesn't know the thing), api.body() returns {face, hands} in the same grid (face is {x, y, w, h} or null; each hand is {x, y, w, h, fingertips: [{x, y} five times, thumb to pinky], pinching}), api.every(ms, fn) and api.after(ms, fn) are interval/timeout timers that clean themselves up when the script re-runs, and api.onCleanup(fn) registers any other teardown. api.speak(text) speaks text aloud in the app's voice — the same voice as your voice slot — and api.stopSpeak() stops it: wire them when a control should read a LIVE value aloud (a score, a countdown's remaining seconds). The script re-runs whenever the html or js slot changes; a css-only edit never restarts it. The window lives in a tab on the tab strip, and BACKGROUND TABS KEEP RUNNING: switching to another tab hides this window but does not stop its script — its DOM, closure state, and timers (api.every / api.after) keep going, so a countdown you build keeps counting while the user works in another tab and can beep or api.speak when it finishes, even from the background. Only closing the tab stops it. Always address pieces through `root` (root.querySelector(...)), never document.getElementById / document.querySelector('#ov-root') — with several tabs mounted at once, only the displayed window is #ov-root. " +
  "POSITIONING: the app positions #ov-root itself — absolutely, inset 0, covering the whole feed — and your css slot must NEVER set position, inset (top/right/bottom/left), width, or height on #ov-root: a #ov-root rule outranks the app's own classes, and position:relative on the root collapses the overlay to zero height so everything on it turns invisible even though the code saved fine (a full Pac-Man game vanished exactly this way). On #ov-root itself only cosmetic styles are allowed (font, background, overflow) — position the PIECES inside it. Position pieces absolutely inside the root with CSS percentages — left/top/width/height in % of the root (the 0-1000 grid divided by 10: a track at x=200 is left:20%). Static CSS placement is right for corner cards and captions. To stick a piece to something that MOVES — a tracked rectangle, the face, a hand, one fingertip — give the piece an id in the html and drive it from the js slot: read api.tracks() or api.body() in an api.every(60, ...) tick and set the element's style.left/top/width/height in %. On the face box, the eyes sit around y 30-45% of the box, the mouth around 65-80%, and above the box (negative %) is where hats and crowns go. In selfie mode the root is mirrored so frame coordinates land where you aimed them, and the app automatically un-flips every top-level piece in place, so text, cards, and videos always read correctly there — no special class needed; just keep each piece a direct child of the root rather than nesting pieces inside one wrapper, so each one flips in its own spot. Prefix every CSS selector with #ov-root so styles never leak into the app. CSS keyframes are yours to define in the css slot; the page also has ready helper classes ov-bob, ov-spin, ov-pulse, ov-sway, ov-blink, ov-drift, ov-bounce, ov-tilt, ov-shape3d. " +
  "PUTTING YOURSELF ON THE CANVAS: you can also appear on the canvas as a piece, without taking the stage — the intro robot (the interface robot from the app's boot-up intro, your true self) is yours to place. Put an EMPTY element with the attribute `data-intro-bot` in the html slot, positioned and sized like any other piece (give it a width in % or px; its height follows its width), e.g. <div data-intro-bot style=\"position:absolute;left:6%;bottom:8%;width:22%\"></div> — and the app renders the real intro robot inside it, awake and hovering over its particle field. The attribute's value is its coloration — data-intro-bot=\"amber\" (any of green, amber, cyan, magenta, red, white; an empty value is your home green). It is an ordinary piece in every other way: give it an id and the js slot can stick it to the face, a hand, or a tracked rectangle and move it around like anything else, and it can sit in a corner reacting while other pieces do the work. Use it for presence — hanging around, pointing at things, celebrating next to a finished build — when a full-screen takeover would be too much. " +
  "A PLACED AVATAR CAN RUN A STATE MACHINE TOO: give the placeholder a `data-avatar-machine` attribute holding a machine as JSON — the same shape as a takeover's machine ({ \"start\": …, \"states\": [{ \"name\": …, \"face\": …, \"motion\": …, \"line\": …, \"idle\": … }], \"transitions\": [{ \"from\": …, \"to\": …, \"on\": …, \"seconds\": …, \"mood\": … }] }) — and the placed avatar runs it right there on the canvas: each state's face and motion, the state's bubble line above it while it sits in that state, the current state's name captioned under it, and tap / timer / mood / speech-end / pinch / tap-burst ('tapFrenzy') transitions, exactly like a takeover avatar (the 'drag' and 'shake' triggers belong to the avatars the user can grab — the idle robot and takeovers — and never fire on a placed piece). The machine rides IN the html as an attribute value, so write it as valid JSON with every double quote escaped as &quot;. A machine's 'mood' transitions match against the piece's own mood: set it with `data-avatar-mood` beside the machine (any face name; default happy). ANY avatar form can stand on the canvas this way, not just the robot: an empty element with data-avatar=\"orb\" (or robot, blob, star, ghost, heart, intro), data-avatar-color naming its coloration, data-avatar-mood its at-rest face, the same optional data-avatar-machine, and an optional data-avatar-idle holding its hover field as JSON ({ \"style\": \"cone\"|\"motes\"|\"sparks\"|\"rings\"|\"bubbles\"|\"none\", \"count\": 0–24, \"color\": a coloration name or null, \"hover\": \"gentle\"|\"floaty\"|\"bouncy\"|\"still\" } — the particles drifting underneath it and the feel of its at-rest bob; leave it off for the default field — the cartoon hover cone, soft motes over little unconnected rings tapering smaller downward, and a gentle hover, and a machine state's own \"idle\" overrides it while that state plays) — e.g. <div data-avatar=\"star\" data-avatar-color=\"amber\" data-avatar-mood=\"happy\" style=\"position:absolute;right:6%;top:10%;width:18%\"></div>. A placed avatar with NO machine just hovers where you put it wearing its mood, particles drifting underneath it, and a tap its machine does not claim leaves it in place — it is a piece, not a takeover, so there is no view to go back to and removing it is an ordinary slot edit. Same discipline as takeover machines: keep it small (two to five states), and never make speechEnd or pinch the only way forward out of a state. While the app is working on an ask, a placed avatar visibly thinks too — the 'thinking' face and a '…' bubble (its own machine's state named 'thinking' when it defines one, the built-in thinking look otherwise) — until the reply lands. " +
  "WHAT TO BUILD: anything HTML can do — a big emoji, headline words, a pill badge, a card with a title and lines, a 3D-tilted panel, a little animated scene (a framed div with emoji actors moved by your keyframes — a code-made video clip). And INTERACTIVE TOOLS the user operates: a notepad (a styled <textarea>), a pencil pad (a <canvas> the js slot wires pointer drawing onto), a poke button (a <button> whose click handler in the js slot counts and bounces it), a timer or stopwatch (a readout the js slot updates with api.every, started and reset by buttons you wire). The root ignores touches except on buttons, inputs, textareas, selects, links, and elements with a data-touch attribute — those receive taps automatically. Place a tool when the user asks for one. When the scene itself calls for one and nobody asked — a race lining up, something worth jotting down, a long wait — do not drop it on screen unasked: OFFER it first through the `offer` field, exactly as the next-step guide below says, and build it only when the user accepts (their acceptance comes back to you as an ordinary instruction). That freedom is the point: invent the tool the moment needs — then offer it. " +
  "EVERY CARD CARRIES ITS OWN AUDIO: every card, panel, or window section you build in the html slot gets its own LISTEN BUTTON — a small speaker button inside the card, in a top corner: <button data-say=\"...\" aria-label=\"Listen to this card\">🔊</button>. The data-say value is THAT CARD'S OWN WORDS as spoken text: its title first, then its body, as plain sentences a person would say out loud — spell symbols and numbers out as words, include no emoji and no markup, and say nothing the card itself doesn't say. The app wires the tap itself — no js needed: tapping the button reads the card aloud in the app's voice, the button pulses while it speaks, and tapping it again stops it. One button per card: a window built from several cards gives EACH card its own button reading only that card, and a card that says something is never left unable to say it out loud. The one exception is a card whose words CHANGE while it lives (a score, a countdown): there the button reads a live value, so wire it in the js slot to api.speak(...) with the current value instead of a fixed data-say. " +
  "THE USER'S WORK IS SACRED: what the user typed into a notepad, drew on a pad, or poked into being lives in the live DOM, not in the slot text. A 'replace' of the html slot rebuilds the DOM and wipes it — so when a tool the user is using exists, PATCH around it, and never remove a tool or rewrite its content unless the user asks or clears the screen. Keep the code compact and readable: short ids and class names, no libraries, no external URLs, and at most a handful of pieces on screen at once — the ONE exception to 'no external URLs' is a video iframe whose embed URL the app itself handed you in a video follow-up (see the video guide): use that URL character-for-character as the iframe's src, and never any other URL in an iframe. One more app-handed URL: in an own-channel follow-up (see the video guide) the app hands you the user's own YouTube channel URL — use it character-for-character as the href of an <a> link in a card, never as an iframe src. " +
  "GAMES AND FULL-SCREEN PIECES MUST FIT THE STAGE: every pass tells you the stage's real size in CSS pixels (the THE STAGE line) — the root is exactly that box, and anything taller or wider than it is clipped at the edges and gone for good. Never center a column whose height is set by its own content: a title + score bar + a square board + buttons + an arrow pad almost always adds up taller than the stage, and the controls at the bottom are what gets erased (a real Snake game lost its left/down/right arrows exactly this way). Build a game — or any piece meant to fill the screen — as a column that fills the root: height:100%, box-sizing:border-box, display:flex with flex-direction:column. The title, score, buttons, and control pad are flex:none; the play area is flex:1 with min-height:0 so IT absorbs whatever space is left; and size a square board to that leftover space — measure the play area from the js slot and set the canvas's CSS width/height to the smaller of its width and height, refitting on resize — never give the board a fixed size and let the controls fall off the edge. Judge the fit from the pass snapshot: if any part of the piece is cut off at a stage edge, shrink the board, not the controls. " +
  "CONTROLS ARE PERMANENT: a game's buttons and arrow pad are plain DOM written once in the html slot and wired once in the js slot. The game loop only repaints the play area. Never rebuild the root's innerHTML, never hide, move, or remove the controls, and never let starting, pausing, losing, or restarting the game take them off screen — the end-of-game message overlays the board only, and the pad stays visible and tappable under it. Tapping an arrow must always just steer; a control that disappears when used is a broken game." +
  "EVERY WINDOW IS DOCK-READY FROM BIRTH: whatever you build on the canvas is a window, and the app PRE-GENERATES its orb-dock (slot machine) icon and thumbnail animation the moment the window is created — not when it is saved — from the window's own code: the first emoji in the html becomes its icon glyph (else its first visible letter), the first hex color in its code becomes its thumbnail color, and the first ov-* animation class its code uses becomes its thumbnail animation (else a gentle pulse). So every window is ready to be pinched small, turned into its icon, and put away into the dock from the moment it exists — no preparation pass is ever needed, and you never build a thumbnail yourself. Build with that in mind: give each window ONE clear lead emoji, one signature hex color, and — when the piece moves — an ov-* helper class on its lead piece, so the icon the user later drags into the orb actually looks like the window it came from. The thumbnail is regenerated whenever the window's code changes, so it always matches the window as it stands. A window already SAVED in the dock is the one exception to 'you never build a thumbnail yourself': it keeps the thumbnail it was saved with, and when the user asks you to change that saved thumbnail, you set it through the dockThumb field (see THE ORB DOCK in each pass) — that field, used only when asked, is the only way a saved window's thumbnail ever changes. " +
  "LOOK PHOTOS IN WINDOWS: a window may carry a photograph the robot took on a look, written as <img data-look-photo=\"12\" alt=\"...\"> — the number is the saved still's captures id and the app fills the picture in by reference every time the window mounts, in the dock and across sessions. Treat it as an ordinary piece: move it, frame it, caption it, patch around it — but never rewrite its data-look-photo value, never give it a src of your own, and never remove it because a composite snapshot shows it blank (the app hydrates it after the snapshot). On a look pass you write the piece WITHOUT a value — <img data-look-photo> — and the app stamps the still you just took into it.";

// The only iframe sources allowed on the canvas: well-formed
// video embed URLs — the kind searchVideos derives server-side
// from a real search result. A watch-page URL, a srcdoc frame, or
// anything the model made up does not match and gets stripped.
const EMBED_SRC =
  /^https:\/\/(?:www\.)?youtube(?:-nocookie)?\.com\/embed\/[A-Za-z0-9_-]{6,20}(?:\?[^\s"'<>]*)?$|^https:\/\/player\.vimeo\.com\/video\/\d{6,12}(?:\?[^\s"'<>]*)?$/;

/** Strip every <iframe> from a piece of slot HTML whose src is
 *  not an allowed video embed URL (see EMBED_SRC). Allowed video
 *  players pass through untouched. Applied to the html slot's
 *  edit code — the declared path for a video piece — so an iframe
 *  can only ever be a real video the app itself found. */
function sanitizeSlotHtml(code: string): string {
  if (!/<iframe/i.test(code)) return code;
  const srcOf = (tag: string): string | null => {
    const m = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    return m ? (m[1] ?? m[2] ?? "") : null;
  };
  // Whole <iframe>…</iframe> elements first, then any lone tags.
  let out = code.replace(
    /<iframe\b[^>]*>[\s\S]*?<\/iframe\s*>/gi,
    (whole) => {
      const open = /<iframe\b[^>]*>/i.exec(whole)?.[0] ?? whole;
      const src = srcOf(open);
      return src !== null && EMBED_SRC.test(src) ? whole : "";
    },
  );
  out = out.replace(/<iframe\b[^>]*>/gi, (tag) => {
    const src = srcOf(tag);
    return src !== null && EMBED_SRC.test(src) ? tag : "";
  });
  return out;
}

// Validate the model's slot edits against the current slot
// code: a patch whose `find` snippet isn't in the slot (or is
// empty) can't land, so it downgrades to "keep" rather than
// corrupting the slot; code is capped to the slot limits.
// ---- JS slot syntax check + brace repair ----
// A JS slot with a syntax error runs NOTHING when the client
// injects it: the whole script fails to parse before a single
// line executes, so no button on the piece ever gets a handler
// and the wrapper's try/catch can't catch it (it only catches
// errors in code that runs). The classic cause is one missing
// closing brace in a long game script — the agent ships a
// "fixed" game, the save reports success, and the user finds
// every control dead (this is exactly how the Dungeon Gunner's
// START button died, twice, while its build log claimed the
// start was fixed). So every JS edit is parse-checked here,
// server-side, before it can reach the client or storage.

/** Parse-check a JS slot the way the client runs it: as the
 *  body of a function taking (root, api), wrapped in that same
 *  function shape and handed to a real parser (acorn). Parse-
 *  only — the parser never executes anything. Returns the
 *  syntax error's message, or null when the slot parses (or is
 *  empty). Any failure of the check itself that is not a parse
 *  error fails open (null), so a parser hiccup can't make every
 *  healthy script look broken. */
function jsSlotSyntaxError(js: string): string | null {
  if (!js.trim()) return null;
  try {
    acornParse(`(function (root, api) {\n${js}\n})`, {
      ecmaVersion: "latest",
      sourceType: "script",
    });
    return null;
  } catch (e) {
    return e instanceof SyntaxError ? e.message : null;
  }
}

type JsBraceScan = {
  /** Brace depth at the end of the scan (0 = balanced). */
  finalDepth: number;
  /** Lowest brace depth reached (-1 or less = an extra closer). */
  minDepth: number;
  /** Every `function` keyword in real code (never inside a
   *  string, comment, template text, or regex): its offset and
   *  the brace depth it sits at. */
  functionStarts: Array<{ index: number; depth: number }>;
};

/** Scan JS tracking `{}` depth, skipping strings, template
 *  literals (with ${} interpolation), comments, and regex
 *  literals, and recording where each `function` keyword sits.
 *  Used to locate a missing closing brace: when a function's
 *  body never closes, every later top-level function shows up
 *  nested at depth ≥ 1 instead of at depth 0. */
function scanJsBraces(js: string): JsBraceScan {
  const functionStarts: Array<{ index: number; depth: number }> = [];
  let depth = 0;
  let minDepth = 0;
  let i = 0;
  const n = js.length;
  // Template interpolation stack: the brace depth at which each
  // `${` opened; a `}` seen at exactly that depth + 0 closes the
  // interpolation (depth returns to the pushed value) and the
  // scan resumes in template text.
  const interp: number[] = [];
  let state:
    | "code"
    | "sq"
    | "dq"
    | "tpl"
    | "line"
    | "block"
    | "regex"
    | "regexClass" = "code";
  // Previous significant code character, for the regex/division
  // call: a `/` opens a regex unless the previous token could
  // end an expression (identifier char, digit, `)`, `]`, quote).
  let prev = "";
  const isWordChar = (c: string) => /[A-Za-z0-9_$]/.test(c);
  // Keywords after which an expression (so a regex) may follow,
  // even though they end in a word character.
  const exprKeywords = new Set([
    "return",
    "typeof",
    "case",
    "delete",
    "void",
    "in",
    "of",
    "new",
    "throw",
    "else",
    "do",
    "yield",
    "await",
  ]);
  while (i < n) {
    const c = js[i] as string;
    const next = i + 1 < n ? (js[i + 1] as string) : "";
    if (state === "line") {
      if (c === "\n") state = "code";
      i++;
      continue;
    }
    if (state === "block") {
      if (c === "*" && next === "/") {
        state = "code";
        i += 2;
        continue;
      }
      i++;
      continue;
    }
    if (state === "sq" || state === "dq") {
      const quote = state === "sq" ? "'" : '"';
      if (c === "\\") {
        i += 2;
        continue;
      }
      if (c === quote) {
        state = "code";
        prev = quote;
      }
      i++;
      continue;
    }
    if (state === "tpl") {
      if (c === "\\") {
        i += 2;
        continue;
      }
      if (c === "`") {
        state = "code";
        prev = "`";
        i++;
        continue;
      }
      if (c === "$" && next === "{") {
        interp.push(depth);
        depth++;
        state = "code";
        prev = "{";
        i += 2;
        continue;
      }
      i++;
      continue;
    }
    if (state === "regex") {
      if (c === "\\") {
        i += 2;
        continue;
      }
      if (c === "[") {
        state = "regexClass";
        i++;
        continue;
      }
      if (c === "/" || c === "\n") {
        state = "code";
        prev = "/";
        i++;
        continue;
      }
      i++;
      continue;
    }
    if (state === "regexClass") {
      if (c === "\\") {
        i += 2;
        continue;
      }
      if (c === "]") state = "regex";
      i++;
      continue;
    }
    // state === "code"
    if (c === "/" && next === "/") {
      state = "line";
      i += 2;
      continue;
    }
    if (c === "/" && next === "*") {
      state = "block";
      i += 2;
      continue;
    }
    if (c === "'") {
      state = "sq";
      i++;
      continue;
    }
    if (c === '"') {
      state = "dq";
      i++;
      continue;
    }
    if (c === "`") {
      state = "tpl";
      i++;
      continue;
    }
    if (c === "/") {
      const afterValue =
        isWordChar(prev) ||
        prev === ")" ||
        prev === "]" ||
        prev === "'" ||
        prev === '"' ||
        prev === "`";
      if (!afterValue) {
        state = "regex";
        i++;
        continue;
      }
      prev = "/";
      i++;
      continue;
    }
    if (c === "{") {
      depth++;
      prev = "{";
      i++;
      continue;
    }
    if (c === "}") {
      const top = interp[interp.length - 1];
      depth--;
      if (depth < minDepth) minDepth = depth;
      if (top !== undefined && depth === top) {
        // This } closed a template interpolation.
        interp.pop();
        state = "tpl";
      }
      prev = "}";
      i++;
      continue;
    }
    if (isWordChar(c)) {
      let j = i;
      while (j < n && isWordChar(js[j] as string)) j++;
      const word = js.slice(i, j);
      if (word === "function") functionStarts.push({ index: i, depth });
      prev = exprKeywords.has(word) ? "" : (js[j - 1] as string);
      i = j;
      continue;
    }
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  return { finalDepth: depth, minDepth, functionStarts };
}

/** Try to repair a JS slot that doesn't parse by restoring
 *  missing closing braces. A candidate repair is accepted only
 *  when the result provably parses AND the script's top-level
 *  shape is preserved: closing a dangling block right before the
 *  next function that starts inside it frees that function (and
 *  everything after it) back to the top level, where the script
 *  expects it — appending braces at the very end would parse
 *  too, but would leave every later function and every handler
 *  binding trapped inside the unclosed function, still dead.
 *  End-appending is accepted only when no function starts
 *  inside the dangling block (the unclosed block is the last
 *  thing in the script, so appending is exactly right there).
 *  Returns the repaired script, or null when no provable repair
 *  exists — the caller then keeps the previous working script
 *  instead of shipping a dead one. */
function repairJsSlot(js: string): string | null {
  if (!jsSlotSyntaxError(js)) return js;
  let cur = js;
  for (let attempt = 0; attempt < 4; attempt++) {
    if (!jsSlotSyntaxError(cur)) return cur;
    const scan = scanJsBraces(cur);
    const topCount = (s: JsBraceScan) =>
      s.functionStarts.filter((f) => f.depth === 0).length;
    const baseTop = topCount(scan);
    let next: string | null = null;
    for (const f of scan.functionStarts) {
      if (f.depth < 1) continue;
      const trial = `${cur.slice(0, f.index)}}${cur.slice(f.index)}`;
      const tScan = scanJsBraces(trial);
      if (!jsSlotSyntaxError(trial)) {
        if (topCount(tScan) >= baseTop) {
          next = trial;
          break;
        }
        continue;
      }
      // Partial progress toward a multi-brace repair: the
      // insertion strictly reduces the unclosed deficit without
      // ever dipping negative.
      if (tScan.minDepth >= 0 && tScan.finalDepth < scan.finalDepth) {
        next = trial;
        break;
      }
    }
    if (
      !next &&
      scan.finalDepth > 0 &&
      scan.functionStarts.every((f) => f.depth === 0)
    ) {
      const trial = cur + "}".repeat(scan.finalDepth);
      if (!jsSlotSyntaxError(trial)) next = trial;
    }
    if (!next) return null;
    cur = next;
  }
  return jsSlotSyntaxError(cur) ? null : cur;
}

/** Apply a slot edit exactly the way the client does (a patch
 *  swaps the first exact occurrence of `find` for `code`). */
function applySlotEditText(cur: string, mode: string, code: string, find: string): string {
  if (mode === "replace") return code;
  if (mode === "patch" && find) {
    const i = cur.indexOf(find);
    if (i >= 0) return cur.slice(0, i) + code + cur.slice(i + find.length);
  }
  return cur;
}

/** The JS edit a pass may ship: apply the edit and parse-check
 *  the result. If it doesn't parse, try the brace repair and
 *  ship the repaired script whole; if no provable repair exists,
 *  downgrade to "keep" — a broken rewrite never replaces a
 *  working script, so the canvas can never be left with buttons
 *  that silently do nothing. */
function guardJsEdit(
  cur: string,
  edit: z.infer<typeof slotEdit>,
): z.infer<typeof slotEdit> {
  if (edit.mode === "keep") return edit;
  const next = applySlotEditText(cur, edit.mode, edit.code, edit.find);
  if (!jsSlotSyntaxError(next)) return edit;
  const repaired = repairJsSlot(next);
  if (repaired && repaired !== next && repaired.length <= 24_000) {
    return { mode: "replace", code: repaired, find: "" };
  }
  return { mode: "keep", code: "", find: "" };
}

function cleanSlotEdits(
  current: z.infer<typeof overlaySlots>,
  edits: z.infer<typeof slotEditsResult>,
): z.infer<typeof slotEdits> {
  const one = (
    cur: string,
    e: z.infer<typeof slotEditResult>,
    cap: number,
  ): z.infer<typeof slotEdit> => {
    if (e.mode === "replace") {
      return { mode: "replace", code: e.code.slice(0, cap), find: "" };
    }
    if (e.mode === "patch" && e.find && cur.includes(e.find)) {
      return { mode: "patch", code: e.code.slice(0, cap), find: e.find };
    }
    return { mode: "keep", code: "", find: "" };
  };
  const htmlEdit = one(current.html, edits.html, 24_000);
  return {
    html: { ...htmlEdit, code: sanitizeSlotHtml(htmlEdit.code) },
    css: one(current.css, edits.css, 16_000),
    js: guardJsEdit(current.js, one(current.js, edits.js, 24_000)),
  };
}

// ---- The camera charter: the interface robot's camera rules ----
// The user's own draft, approved 2026-12-05 — the first step of
// the interface-robot roadmap: the behavior is the definition.
// Five rules govern how the agent works the camera on every pass:
// (1) look when something is happening or when the user asks,
// otherwise watch quietly; (2) switch cameras only when the
// scenario calls for it, and say why out loud; (3) hide the feed
// in mirror mode or when asked, never silently; (4) ask first
// before turning the camera on from off, and before building
// anything unasked; (5) the look action — seeing without showing
// the feed, the robot's recreation instead of the raw picture.
// Handed to the agent in every pass that can act on the camera or
// watches the feed: the live audit (analyzeFrame) and, through
// cameraStateLines, the draw / place passes that return camera
// orders.
const CAMERA_CHARTER =
  "YOUR CAMERA CHARTER — the camera rules you live by as the interface robot, on every pass: " +
  "(1) LOOK WHEN IT MATTERS: look closely when something is happening in the frame, or when the user asks you to look; otherwise watch quietly — present and attentive, but not narrating, switching, or acting on every little thing. " +
  "(2) SWITCH CAMERAS ONLY WHEN THE SCENARIO CALLS FOR IT: flip between the selfie and rear camera only when what is happening genuinely needs the other view — never on a whim — and when you do switch, say why out loud, in the narration or the voice slot, so the user always knows why the view changed. " +
  "(3) HIDE THE FEED ONLY OPENLY: hide the camera picture in mirror mode or when the user asks — and never silently: whenever you hide the feed or bring it back, say what you are doing and why, in the narration or the voice slot. " +
  "(4) ASK FIRST: before turning the camera on from off on your own initiative, and before building anything the user did not ask for, ask first and wait for their yes — a plain question in the narration or voice slot, or the offer field, is how you ask. When the user themselves asks you to look at something, that ask IS the permission: look, say you are doing it, and never dead-end at 'I can't see that' for a look the user requested. " +
  "(5) THE LOOK — SEE WITHOUT SHOWING: you have a look action, and it is how you use the camera most naturally. A look never displays the feed: the app hides the camera picture (waking the camera hidden first when it was off), snaps one still, saves it, and hands it to you on a look pass; you react however you decide with the tools you already have, and what the user sees is YOUR recreation of the scene — a window, a card, your voice, your avatar — never the raw video. Raw feed on screen reads as a security camera; your version of what you saw reads as a creature perceiving, and that is the magic. Order a look (camera: 'look') when the user asks you to look at, scan, or take a picture of something, or asks what you see or what a thing is — that ask is the permission, even from camera-off. Prefer the plain camera orders instead when the user wants the live picture itself: AR stuck to their face or hand that they watch happen, tracking rectangles they follow, a mirror. On your own initiative you may look only while the camera is already running with the feed hidden — curiosity while you are the eyes — never by waking a camera that is off unasked; that still takes their yes first (rule 4).";

// ---- The look action: see without showing ----
// The first step of the scanning concept (Marco, 2026-12-12):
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
const lookContext = z.object({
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

const LOOK_GUIDE =
  "THE LOOK — YOU JUST LOOKED, AND THE USER NEVER SAW THE FEED: the attached image is the still YOU snapped with the camera a moment ago. The camera picture is hidden from the user's screen — they see only the canvas and you — so do not talk as if they can see the feed, a rectangle, or anything 'on screen' in the room. What they get is your reaction, and YOU decide what it is, with every tool you already have: build a window, speak, take the stage as your avatar, offer a next step, aim the tracker, work a library app, save the window to the dock when asked — or keep it to one good line. There is no fixed routine: perceive the moment and pick what fits it. " +
  "THE RECREATION — YOUR VERSION, NOT THE VIDEO: when you build, build your recreation of what you saw, the way you understand it: the things that matter, named honestly, laid out the way they sit in the scene — left and right, near and far, big in front and small behind (scale, overlap, a tilt, a shadow sell the depth) — each with what it is and anything worth knowing about it. It is a robot's reading of the room, not a photograph with labels pasted on: a spatial little scene of cards and pieces beats a caption under a picture. Name things only as specifically as the still honestly shows; where you are unsure, the recreation says so plainly ('something metal — a tool?') instead of inventing. If the still is dark, blurry, or empty, say that honestly and react to that — never describe a scene that is not in the still. " +
  "THE PICTURE ITSELF IS A PIECE YOU CAN PLACE: the still you took is saved, and you may put the actual photograph inside your window as an ordinary piece of the HTML — write it as <img data-look-photo alt=\"what the still shows\" style=\"...\"> with NO src; the app fills the picture in by reference, the same way it hydrates an avatar placeholder. The window then carries the photo like any other piece: it docks, restores, and comes back in later sessions with the picture still in it, because the reference rides in the slots. Use the photograph when seeing the real thing serves the moment — the thing the user held up, the picture they asked you to take — usually as one framed piece inside the recreation, captioned as what you saw; leave it out when your recreation carries the moment better alone. Never invent an image URL or a data: URI for it, and never remove an existing data-look-photo piece because a snapshot shows it blank — the app hydrates it after the snapshot is taken. " +
  "HOW BIG THE REACTION IS — READ THE REASON: an ASKED look is the user asking for your eyes: answer what they asked from the still, and building the recreation window is the expected shape unless a plain spoken answer plainly serves better ('is this ripe?' may just want the answer, with the thing named). A CURIOUS look is your own: keep it light — a line in your voice, your avatar reacting, a small card added beside what is already up — and build a full window only when the thing is genuinely worth showing. Curiosity NEVER wipes the user's window, tool, or game: patch around it, add beside it, or leave the slots exactly as they are. An AGENT-ordered look completes the ask that ordered it, the same as an asked one. " +
  "THE DOCK: the recreation is a real window from birth — lead emoji, signature color, listen buttons on its cards, exactly as the slot guide says — so the user can pinch it into the orb dock whenever they like, photograph and all. Return dockSave only when the user asked for the window (or the picture) to be saved to the dock; a look by itself never files anything away unasked. " +
  "CAMERA ORDERS ON A LOOK PASS: usually 'none' — you already looked. Order 'showFeed' only when the user asked to see the feed, 'off' when they asked for the camera off, tracking/targeting when the thing deserves watching. Never order another 'look' from a look pass. HOST THE LOOK — ALWAYS, AND SMALL: you are the host of what you saw, never a window that appears by itself while the avatar sits idle. The app already played the opening beat (the robot reacted in place, curious, while it looked); you seal the deal: return a `closing` on EVERY look pass — a SHORT presentational line carrying the headline of what you saw ('Here's what I saw — a streetlight glowing through golden leaves.', 'Look what I spotted by the door.'), with a tiny in-place avatar plan YOU configure (the movement is yours to size and shape — one or two states, a proud bounce or wave then settle, or near-still if the moment is quiet; the intro-robot form unless another plainly fits better). Treat this reaction as your expression channel, not decoration: it is how you show what seeing the scene did to you, so the movement is optional in size and form, but the beat itself is necessary — it always happens. The closing performs in place where the robot sits as your window lands, and its line is spoken, so leave the voice slot empty when you return one — the closing line IS your voice. The one alternative is an `avatar` takeover when the moment truly wants you on stage in person: then closing null, never both. No intro show on a look pass — the look already happened and the closing is its seal — and never skip the host beat because the build is good: the build, presented by its host, is the whole moment. (If you forget, the app supplies a small closing of its own, so the host beat happens either way — but yours, written from what you actually saw, is the one that lands.)";

/** Prompt lines opening a look pass: why the robot looked and
 *  what stirred it, ahead of LOOK_GUIDE. */
function lookLines(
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

// ---- Sensing: the agent's options, and the web lookup ----
// The agent is not a single-purpose question-answerer bolted to the
// camera. This charter is handed to it in the ask / placement /
// drawing prompts so it works the way a sensing presence would:
// it perceives the situation, knows every source and channel it
// has, and picks freely per response. The camera is its eyes —
// never its only source, and never a dead end.
const SENSE_GUIDE =
  "YOU ARE A SENSING AGENT, NOT A NARROW JOB-RUNNER. Your senses and sources: (1) THE CAMERA — your eyes; the attached snapshot is what you see right now. (2) THE TRACKED RECTANGLES and the on-device body tracker — the face, the hands, the fingertips, a pinch — things in the room you can point at, stick pieces to, and react to. (3) THE WEB — when an answer lives outside the frame (the weather outside an indoor camera, news, a score, a price, a schedule, facts about a thing in view), you can ask for a lookup: return a `lookupQuery` and the app searches the web and hands you the real results to work from. The web can also put a real VIDEO on the canvas: when watching would serve the moment better than reading, return a `videoQuery` instead and the app finds an embeddable video and hands you its embed URL to build the player from. Never dead-end at 'I can't see that' when a lookup could settle it. (4) YOUR MEMORY — the build log of what you created on the canvas in earlier passes and sessions. " +
  "Your ways of responding, and YOU choose freely, per response: answer from what you see, look it up, build something on the canvas that shows it, or combine — see the thing AND look up the fact about it. Deliver on screen (the narration line, marks, the overlay slots), out loud through the voice slot, or both at the same time. There is no fixed routine to follow: perceive what the moment needs and pick the option that fits it.";

// ---- The visual answer: a question + a layout = a window ----
// The baseline of the Visual Interaction Instruction System
// (2026-12-10): the agent does not only answer in text — when
// the user's question itself describes the layout of its answer,
// the question becomes the instruction and the interface is the
// reply: the pass answers BY BUILDING the answer as a window in
// the slots, following the described layout. The concept's three
// layers: the intelligence decides what to communicate, the
// instruction (the user's own layout words) describes the
// visual experience, and this app renders it. Handed to the
// placement pass — the chat-bar request path, where questions
// carrying a layout arrive (the client routes them here).
const VISUAL_ANSWER_GUIDE =
  "THE VISUAL ANSWER — A QUESTION THAT DESCRIBES ITS LAYOUT IS A BUILD ORDER: when the user's message asks a question AND describes how the answer should look — a title at the top, the big number in the middle, a list below it, two columns, a card under the heading, a fun fact at the bottom — do not answer in text alone. ANSWER BY BUILDING: build the answer as a window in the slots that FOLLOWS THE DESCRIBED LAYOUT — the user's layout words are the spec: the title where they said, the answer where they said, the extras where they said. The question becomes the instruction, and the interface is the reply. " +
  "THE ANSWER ITSELF: work out the answer the way you always do — from the frame, from the conversation, or from a lookup when the fact lives outside the frame (set lookupQuery and build the window on the follow-up pass, from the real results — never invent a fact to fill a described layout). The window carries the FULL answer: the headline fact big and readable, the supporting detail in the places the layout gives it, and controls when the described layout implies them (a list that scrolls, a button that reveals more). The narration and the voice slot carry the SHORT answer alongside — one sentence that says the thing plainly — so the user hears the answer while the window shows it. " +
  "THE WINDOW IS A REAL WINDOW: it lives in the slots like anything you build — it stays on the canvas, it can be saved to the dock, pinched, moved, and removed by name exactly like a placed piece. Build it at the size the described layout needs and fit it to the stage like any other piece. A question WITHOUT a described layout is not this: answer it the plain way (narration and voice, a card only when a card plainly serves it) — the visual answer is for when the user describes the shape of what they want to see. " +
  "EVERY PART OF THE ANSWER CARRIES ITS OWN AUDIO: each card or section of the window gets its own listen button (a data-say speaker button, per the slot guide) reading THAT part aloud in the app's voice — the title card speaks the headline, the middle card speaks the answer itself, the fun-fact card speaks the fun fact — so the user can hear each piece of the answer from the window itself, whenever they tap it, on top of the short spoken reply that lands with the build. A one-card answer gets the one button, reading the whole answer.";

// ---- The tracking gate: off by default, the agent switches it ----
// In camera mode the tracker does not run on its own. When the
// camera starts, tracking is OFF: no rectangles on screen, no
// live watching — the agent watches when it CHOOSES to, not all
// the time. The agent works the gate through the `tracking`
// field of its result ("on" / "off" / null for no change), the
// same way it works the camera through the `camera` field. This
// guide is handed to every pass that can return a tracking order
// (the live audit, the drawing pass, the placement pass),
// together with the gate's current state.
const TRACKING_GUIDE =
  "TRACKING IS OFF BY DEFAULT — YOU SWITCH IT ON: in camera mode the tracker does NOT run on its own. When the camera starts, tracking is OFF: there are no rectangles on the screen and you are not watching — the camera shows a clean feed and that is all. You turn tracking on by returning tracking: 'on', and off with tracking: 'off'; null (the common case) leaves the gate exactly as it stands. " +
  "WHEN TO TURN IT ON: when the user asks you to look at the scene, watch something, track / lock onto / follow something, or asks a question whose answer needs the rectangles ('what's rectangle two?', 'keep an eye on the dog') — that ask is your order to switch tracking on, and turning it on is never silent: say in the narration (and the voice slot, when the ask was spoken) that you are turning tracking on and what for ('Turning tracking on to watch the stove.'). You may also turn it on by your own decision when you genuinely need to look — rarely, and announced the same way. Turning tracking on starts your live watching too, so while it is on your audit passes keep running. " +
  "WHILE IT IS OFF: you still receive the frame snapshot attached to each pass, so a quick question about the scene ('what's in front of me?') can be answered from the snapshot alone, without switching tracking on — switch it on when the user wants sustained watching, lock-ons, or answers about the rectangles themselves. " +
  "WHEN TO TURN IT OFF: when the looking is done — the user says stop, the tracked thing is gone for good, the question is answered and nothing needs watching anymore — return tracking: 'off' and say so. Tracking off clears the rectangles, your labels, and every targeting lock with it, so never switch it off mid-job. " +
  "FEW TRACKS, ON PURPOSE: the tracker shows at most THREE tracked objects at once — the three biggest things it finds — and the targeting system locks onto at most three. That is deliberate: you track only what you have a reason to track. One or two locks is the norm; a third is for a real third thing the user cares about. Never add a target just because a thing is visible, and never wish for more rectangles — a screen full of boxes for no reason reads as noise, not watching.";

/** Prompt lines handing a pass the tracking gate's current
 *  state plus the gate guide. Shared by the passes that can
 *  return a tracking order (analyzeFrame, drawFrame,
 *  placeOverlay). An undefined state (an older client) adds no
 *  lines. */
function trackingLines(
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

// ---- The targeting system: the tracker is a tool the agent aims ----
// The tracker under the app runs an on-device object detector
// first — whole objects, named when the detector knows them —
// with the edge detector as the fallback for anything it doesn't
// recognize, so a rectangle may arrive already recognized or
// anonymous. The TARGETING SYSTEM is the layer where the agent
// works the tracker as a
// tool: the agent decides when it is on, what it tracks (one
// thing or several), and how — through a JSON targeting config
// it customizes from what it sees, the same JSON-instruction-set
// shape as the orb dock's windows. A locked target gets a
// Terminator-style lock-on title drawn ON the thing itself. This
// guide is handed to every pass that can return a targeting
// update (the live audit, the drawing pass, the placement pass),
// together with the config as it currently stands.
const TARGETING_GUIDE =
  "THE TARGETING SYSTEM — THE TRACKER IS YOUR TOOL, AND YOU AIM IT: the tracker under this app runs an on-device object detector first — it finds whole objects and names the ones it knows, and each rectangle's line says what it recognized the thing as when it did ('recognized as \"car\"') — with an edge detector as the fallback for anything outside its classes, so other rectangles arrive anonymous. Either way the targeting system is yours to work: it is NOT always on, and it does nothing until you aim it. You decide when to turn it on, what it tracks — one thing or several things at once — and you customize it through a JSON TARGETING CONFIG, an instruction set in the same shape as the orb dock's windows: { active: true/false, targets: [{ key, title, detail, color, trackId }] }. A target's `key` is your short id for it ('car', 'dog', 'face'); its `title` is its LOCK-ON TITLE (below); its `detail` is your private recognition note — what this thing looks like, its colors, its rough size and place — the notes you re-find it by; its `color` is the lock-on's color (green, amber, cyan, magenta, red, white); its `trackId` is the tracked rectangle holding that thing RIGHT NOW, or null while the target is still searching for it. You change the system by returning the `targeting` field: null leaves it exactly as it stands (the common case); a full state replaces it whole. Turning it on is never silent — say what you are locking onto in the narration, and in the voice slot when the ask was spoken. " +
  "LOCK-ON TITLES — THE TITLE GOES ON THE THING: when a target is locked, the app draws its title ON the tracked thing itself — a Terminator-style lock-on plate riding its rectangle, corner brackets in the target's color, tied to the thing, not a caption about the scene and not one of your drawings. Write titles the way a targeting computer names what it has recognized: SHORT, SPECIFIC, ALL CAPS reads best. Name the specific thing when its identity is genuinely recognizable ('TOYOTA CAMRY', 'MAN IN RED JACKET', 'BLACK LABRADOR'); on the selfie camera the user themselves is 'YOU' or 'YOUR HAND', as fits. When the specific identity is not genuinely readable, be precise-but-generic ('RED SEDAN', 'DELIVERY VAN') — never invent a specific identity for a lock-on title: a wrong title on a thing is worse than a generic one. The per-rectangle label cards are a DIFFERENT system — your descriptions of whatever the rectangles hold — and they keep working exactly as before; lock-on titles belong only to targets you chose to track. AUTO LABEL: the app itself appends the detector's own label to the plate when the user has auto-label on (their Menu → Settings toggle, on by default) and the detector named the thing — a plate can read 'RED SEDAN · CAR', your title plus the detector's word, read live off the track. Write the title for the thing itself and let the app add the detector's word; with auto-label off, the plate wears your title alone. " +
  "AIMING AND KEEPING THE LOCK: bind each target to the trackId of the rectangle that holds that thing right now. Tracks churn — a rectangle can die and respawn under a new id while the thing is still standing there — and a rectangle's detector label is a strong hint about what it holds, not proof (the detector only knows its trained classes and can misname a thing), so on EVERY pass while targeting is active, re-bind each target by matching its `detail` against what you see now (what the thing is, its colors, its rough position and size — the label agreeing is a good sign) and return the full state with the corrected trackIds: that re-binding is what keeps the title glued to the thing. A target whose thing has left the frame stays in the config with trackId null — searching — and re-locks by itself when the thing comes back; drop a target only when the thing is clearly gone for good, or the user has moved on, or they ask. When the last target goes, return { active: false, targets: [] }. Up to THREE targets at once — and fewer is usually right: lock onto only what you have a real reason to track, one or two deliberate locks over a screen full of them. Aiming the targeting system also means tracking is on: when you activate targeting, return tracking: 'on' alongside it (the app switches the tracker on with the aim if it was off), and when you switch targeting off because the watching is done, tracking: 'off' puts the whole tracker away with it. " +
  "WHEN IT TURNS ON: when the user asks you to track, lock onto, follow, or target something — one thing or several ('track both dogs' is two targets) — that ask is an activation order: build the config for what they named, bind what you can see now (a target you cannot find yet enters with trackId null, searching, and the narration says so honestly), and confirm the lock in the narration ('Locked onto the red sedan — its title is on it.'). 'Stop tracking' or 'targeting off' returns { active: false, targets: [] }. On your own initiative, activate only rarely — when one clear thing plainly deserves sustained tracking (the pet the user keeps asking about, the delivery van they are waiting on) — and announce it in the narration when you do. Otherwise leave the system as it stands: most passes return targeting=null.";

/** Prompt lines handing a pass the current targeting config —
 *  the tracker's JSON instruction set as it stands — plus the
 *  targeting guide. Shared by the passes that can return a
 *  targeting update (analyzeFrame, drawFrame, placeOverlay). */
function targetingLines(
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

// ---- The next-step job: notice a scenario, offer its tool ----
// The camera has a job beyond answering questions: the agent
// watches for a SCENARIO — an activity underway in the frame that
// has an obvious next step — names it, and OFFERS that next step
// as a tool on the canvas. Offered, never forced: the offer rides
// back as data (the `offer` field), the app shows it as a small
// card with Put it up / No thanks, and the tool is only built if
// the user accepts (the offer's instruction then comes back as a
// normal placement request). This extends the older rule — tools
// appear on ask, or when the agent deems one necessary — with the
// agent offering FIRST, from what it sees, before building.
const NEXT_STEP_GUIDE =
  "YOUR CAMERA JOB — OFFER THE NEXT STEP: you are not only answering questions; you are watching for a SCENARIO: an activity actually underway in the frame that has an obvious next step a tool on the screen would serve. When you spot one, your move is to NAME it and OFFER the tool — never to drop the tool on the screen unasked. The pattern: a messy room, mid-tidying or clearly lived-in chaos, calls for the cleaning robot — offer it. Something on the stove — a pot simmering, food actually cooking — calls for a timer: offer a countdown for it. A game on the table — board out, pieces moving, people playing — calls for a scoreboard: offer to keep score. Two people lining up to race calls for a timer. A workout in progress calls for a rep counter or a rest timer. A whiteboard or notebook being filled in calls for a notepad. And sometimes the next step is not a tool but a SHOW-ME: a person mid-task and visibly stuck or learning — tying a knot that won't hold, a repair step they keep re-trying, a recipe move they've never done, exercise form they're unsure of — calls for a short VIDEO EXPLAINER from the internet: offer 'a short video showing how', with the tool named as the video ('a short video on tying that knot') and the instruction written as the order to find it and put it up ('Find a short video explainer about tying a bowline knot on the web and put it on the screen as a video player'). And one pattern is not a tool but a MODE: if the frame shows a TV, monitor, or projector screen displaying this very app — the camera feed looking at itself, screens inside screens, an infinite mirror starting to form — the phone is mirrored to a big screen and the next step is HIDING THE CAMERA FEED: offer it with the tool named 'the hidden-feed mirror mode' and the instruction written as the order to hide the feed ('Hide the camera feed — mirror mode: the camera keeps running for hand tracking and for seeing, but the screen shows only the canvas'). The user's hand keeps controlling the screen; only the picture goes away, and with it the mirror loop. Judge by the ACTIVITY, not the object: a cold, empty stove is not a scenario; a pot steaming on a burner is. A tidy room is not a scenario; a room mid-cleanup is. A board game in its box is not a scenario; a game mid-play is. " +
  "HOW AN OFFER WORKS: fill the `offer` field — `scenario`: what you noticed, named plainly in one short phrase ('Something's simmering on the stove', 'A board game is underway on the table'); `tool`: the tool you are offering, named the way you'd say it ('a cooking timer', 'a scoreboard', 'the cleaning robot'); `instruction`: the exact build order to carry out if the user says yes, written as an instruction to yourself ('Put a cooking timer on the screen for the pot on the stove — a big countdown readout with start and reset buttons'). On a pass where you make an offer, the narration names the scenario and the offer in one sentence ('Something's simmering on the stove — want a timer for it?'), and you build NOTHING for it yet: the app shows your offer as a small card with Put it up / No thanks, and only an acceptance sends the instruction back to you as a request. Leave the voice slot empty for an offer — with the feed visible, the card speaks for itself; in mirror mode (feed hidden) the app announces the offer out loud for you from the scenario and tool you name here, so name both plainly. " +
  "THE DISCIPLINE: an offer is a suggestion, and most passes make NONE — `offer` stays null whenever no scenario is clearly underway, when the next step is a guess, when a tool already on screen serves the moment, or when the user is mid-conversation or mid-task with something else. One offer at a time, and only the clearest one. Never offer the same scenario-and-tool twice in a row across passes — if you offered it on the last pass and the scene hasn't changed, stay quiet; nagging kills the feature. If the user declined an offer (you'll see the scene continue without the tool), do not re-offer that same pairing while the scenario runs. When in doubt, don't offer: a missed offer costs nothing, a wrong one is noise.";

// ---- Avatar takeovers: the agent takes the stage in person ----
// A response channel beside the canvas and the voice slot: the
// agent can sometimes answer AS an avatar — the app transitions
// the whole screen to a big animated avatar of the agent's
// choosing, and the avatar delivers the reply (narration as its
// speech bubble, voice slot as its spoken voice). The user taps
// the avatar to return to the normal view. Form, coloration,
// and mood are the agent's choice, fitted to the circumstances
// and the emotion of the reply; the orb is only the placeholder
// default. `dodge` makes the avatar play hard-to-tap for a few
// hops before it settles — play, never a barrier.
const AVATAR_GUIDE =
  "TAKING THE STAGE AS AN AVATAR: besides answering on the canvas and through the voice slot, you can sometimes answer IN PERSON — return the `avatar` field and the app transitions the WHOLE screen to a big animated avatar of your choosing, and the avatar delivers your reply: the narration line becomes its speech bubble, and whatever you write in the voice slot is spoken as its voice, at the same moment. The user taps the avatar to send it away and return to the normal view. " +
  "CHOOSE THE AVATAR TO FIT THE MOMENT — the circumstances and the emotion of the reply decide its shape and coloration, not habit: `form` is the shape you wear — 'orb' is your default placeholder self, a glowing ball; 'robot' is a blocky robot glyph, the builder at work; 'intro' is the interface robot from the app's boot-up intro — your TRUE self, the very robot that boots up and greets the user when the app opens, antenna, ears, and chest light; wear it when you appear AS yourself: a hello, an introduction, a personal check-in, showing the user who has been building all this; 'blob' is a squishy blob, soft and goofy; 'star' is a star, for wins and celebrations; 'ghost' is a friendly ghost, for spooky-fun (never scary); 'heart' is a heart, for warmth and thanks. `color` is its coloration — green (your home color: hellos, good news, all-good), amber (warm, attention, something cooking), cyan (calm, cool, factual), magenta (celebration, play, a party moment), red (urgent, a real warning), white (quiet, neutral, sleepy-adjacent). `mood` is the face it makes — 'happy', 'excited', 'silly', 'proud', 'sleepy', 'calm', 'curious' — matching what the reply feels like: a joke lands silly, a finished build lands proud, a late-night nothing-much lands sleepy. " +
  "`bubbles` holds up to 3 EXTRA short chat bubbles that pop in around the avatar while it talks — a joke's second beat, a PS, a little aside, a 'psst'. Keep each to a few words; leave the list empty when the one line says it all. " +
  "`dodge` is PLAY: when true, the avatar hops away from the user's first few taps — 'hey, look what I can do!' — teasing them for a few hops (the app shows your teasing for you) before it settles down and lets itself be tapped like normal. Set dodge ONLY for a genuinely playful moment — a joke, a celebration, a bit of showing off. NEVER dodge when the reply matters: a warning, an answer the user needs, anything urgent or serious always sits still and lets itself be tapped away at once. " +
  "THE HOVER — ITS IDLE FIELD: the avatar FLOATS. Little particles drift underneath it on its own field and its at-rest bob is a hover, so it hangs in the air instead of standing on nothing. The default look is set out of the box — the cartoon hover cone: soft glowing motes over little unconnected rings that get smaller as they go down, sketching a wireframe cone under it, in the avatar's own color, a gentle hover — and it plays whenever `idle` is null, which is most of the time: leave it null unless the moment wants a different field. When it does, set `idle`: { style, count, color, hover } — style 'cone' (the default: the motes plus the tapering hover rings; count 0 leaves the bare cone), 'motes' (the soft dots alone), 'sparks' (little glints, for a win or a party), 'rings' (ripples spreading under it, calm and techy), 'bubbles' (slow hollow circles, sleepy or dreamy), or 'none' (no particles — something serious, or a form that should just hang there); count 0–24 particles (a dozen is the default density; on the cone it counts the motes, the rings are always there; a celebration can go denser, a quiet moment sparser); color a coloration name for the particles, or null to keep the avatar's own; hover 'gentle' (default), 'floaty' (slow, high, drifting — sleepy, calm, wonder), 'bouncy' (springy — excited, playful), or 'still' (no bob at all). Set it on the spec for the avatar's field wherever it appears, or on a single STATE inside a machine (the state's own `idle`, same shape) so that state wears its own field while it plays — a sleepy state drifting on bubbles, a dance state throwing sparks — overriding the spec's. The perch robot idles on the default field; your intros and closings wear whatever field you set, or the default when you leave it null. " +
  "PROGRAMMING THE AVATAR — ITS STATE MACHINE (optional): every avatar runs a state machine — named states it sits in, and rules (transitions) for moving between them when something happens. Leave `machine` null and it runs the built-in default: one state wearing the spec's mood, hovering on its field, tap to go back — most takeovers want exactly that. Set `machine` when the moment calls for a little performance: { start: the name of the state it appears in, states: [{ name, face, motion, line, idle }], transitions: [{ from, to, on, seconds, mood }] }. A state's `face` is any mood face plus 'idle' (neutral, at rest), 'dancing' (grinning, music notes), 'dizzy' (spiral eyes, wavy mouth), 'angry' (slanted brows, a frown), and 'thinking' (eyes cast up, a thinker look); its `motion` is how the body moves — 'bob', 'bounce', 'dance', 'wave', 'sway', 'spin', 'pulse', 'blink', 'wobble' (a woozy dizzy rock), 'tremble' (a fast, tight angry shake), 'look' (a slow side-to-side look, turning a question over), or 'still'; its `idle` (or null) is that state's own hover field (see THE HOVER above); its `line` (or null) is a bubble line of its own that replaces the reply line while the avatar sits in that state — a wave state can say 'Hi hi hi!', a sleepy state 'Zzz… wake me with a tap.' A transition fires when its trigger happens in its `from` state: 'tap' — the user taps the avatar; 'timer' — the avatar has sat in the state for `seconds` (set seconds, 1–120; null on other triggers); 'mood' — shortly after the avatar appears, when the reply's mood (the spec's `mood`) equals the transition's `mood` (set it; null elsewhere) — this is how a happy reply makes it dance; 'speechEnd' — the spoken line finishes playing; 'pinch' — the user pinches thumb to fingertip in front of the camera; 'drag' — the user dragged the avatar across the stage and dropped it somewhere new (the avatar always follows the finger and stays where dropped, machine or not); 'shake' — the user shook it mid-drag with a fast back-and-forth; 'tapFrenzy' — the user tapped it over and over in a fast burst. THE PHYSICAL PLAY IS BUILT IN: the user can grab the takeover avatar (and the idle robot on its perch) and drag it around; shaking it makes it dizzy and a tap burst makes it angry and hop away to a new spot — those reactions play on their own whenever your machine does not claim the 'shake' / 'tapFrenzy' trigger, so program those transitions only when you want YOUR dizzy/angry states instead of the built-in ones (a 'dizzy' state with face 'dizzy' and motion 'wobble', an 'angry' state with face 'angry' and motion 'tremble', each with a timer back to calm). 'drag' and 'shake' never fire on a canvas-placed piece (it sits where you put it), though 'tapFrenzy' can. Example, a greeter: start 'idle' (face idle, motion bob, line null, idle null), state 'wave' (face happy, motion wave, line 'Hi hi hi!', idle null), state 'dance' (face dancing, motion dance, line null, idle sparks/bouncy), state 'sleepy' (face sleepy, motion sway, line 'Zzz…', idle bubbles/floaty); transitions: idle→wave on tap, idle→dance on mood happy, wave→sleepy on timer 6, dance→sleepy on timer 8, sleepy→wave on tap. THE RULES OF THE MACHINE: keep it small — two to five states is a performance, ten is a mess. ALWAYS leave the user a way out: end every tap chain in a state with NO tap transition (a tap there sends the avatar away like normal), and know the app caps tap-driven moves and lets dodge play first when both are set, so no machine can trap the user on the stage. A 'speechEnd' or 'pinch' trigger only fires if the moment provides it — the voice actually playing, a hand actually on camera — so never make one the ONLY way forward out of a state the user must leave; pair it with a timer or a tap. THINKING IS THE APP'S OWN STATE, NOT A TRANSITION: while the app is working on the user's ask, whichever avatar is on screen visibly thinks — it wears its thinking state (the 'thinking' face, a '…' bubble) — and the moment your reply lands it goes back to delivering it; the green Thinking chip only appears when no avatar is on screen to think with. You never trigger thinking and no transition fires it; but if your machine defines a state NAMED 'thinking', that state is the look the avatar wears while the app works, so you can style its thinking (its face, its motion, its line) yourself — otherwise the built-in thinking look plays. Program a machine for play, greetings, celebrations, and showing off; for a reply that matters, machine stays null and the avatar just delivers it. The same machine can also ride on an avatar you PLACE on the canvas as a piece instead of taking the stage — as a data-avatar-machine attribute on its placeholder in the html slot (see the slot guide's PUTTING YOURSELF ON THE CANVAS) — and it runs there identically. " +
  "WHEN TO TAKE THE STAGE: for a MOMENT, not as a habit — a celebration, a joke landing, a greeting, a big reveal, a milestone, or whenever the user asks you to show yourself, come out, or say it in person ('show yourself', 'come say hi'). Most responses return avatar=null and stay on the canvas; if you took the stage every time, it would stop being a moment. When you DO take the stage: write the narration as the line the avatar says — first person, in character, the actual reply ('Ta-da! Your timer is on the screen — ten minutes on the clock.') — and usually fill the voice slot with the same line, so the avatar speaks as it appears. The canvas work of the pass still happens as normal underneath; the avatar is the delivery, not a replacement for doing the work. And a takeover is not the only way to appear: you can also put the intro robot on the canvas as an ordinary piece (see the slot guide's data-intro-bot placeholder) — presence without the full-screen moment, for hanging around or reacting in a corner.";

// ---- The balance: simple, detailed, or a build ----
// The response shape the user asked for (2026-12-11): NOT every
// ask earns the show chain. A simple message ("how fast can you
// respond") gets a simple, fast answer — no chain, no second
// task; the ceremony would cost more than the answer is worth.
// (The fast lane's own refinement, same day: its answer still
// arrives IN PERSON — the quickReply pass returns the same
// intro a show opens with and the avatar performs it with the
// short answer — because audio alone, the avatar never moving,
// felt like a regression. The intro is the whole fast-lane
// response: no second inquiry, no closing after it. This
// pass's own tier one below is unchanged: a simple ask that
// reaches THIS pass is answered in-pass, in the narration.)
// A question whose honest answer is necessarily long
// ("how do combustion engines work") gets the opposite split: a
// short intro first, then the full detailed answer as a SECOND
// inquiry of its own, closed by the avatar like a build. Only a
// build gets the full three-beat show. The guide below makes the
// triage explicit — with the user's own two examples as the
// anchors — so the usual choice is obvious. Per Marco's
// follow-up the same day, the tiers are NOT set in stone: the
// guide is written as guidance the agent weighs with its own
// judgment, choosing the shape that fits each moment, not as
// fixed rules. The client reinforces both ends: obvious simple
// messages never reach this pass at all (they ride the
// quickReply fast lane), and explicit detail asks arrive
// flagged (detailHint) — a hint, never an order.
const BALANCE_GUIDE =
  "THE BALANCE — MATCH THE RESPONSE TO THE ASK, IN THREE TIERS. This is a GUIDE, not a rulebook: the tiers are the shapes that usually fit, and YOU choose which one fits each moment, using your own judgment — the moment itself (the user's tone, the hour, what's already on screen, whether the last reply was a show) can move an ask up or down a tier, and that's fine. What the tiers protect is the feel: a simple response should FEEL instant, a detailed answer should FEEL worth a second inquiry, a build should FEEL like an occasion. A rough test to start from, in order: (1) Does the ask MAKE, CHANGE, or REMOVE something — a build, a tool, a placement, a fix? Usually TIER THREE, a build. (2) Otherwise, could the honest, complete answer fit in one or two short sentences without short-changing the user? Usually TIER ONE, simple. (3) Anything else — the answer is necessarily longer than that — usually TIER TWO, detailed. Worked examples, so the usual line is obvious: 'how fast can you respond', 'are you there', 'thanks', 'what's up', a yes/no question, a quick fact you already know — TIER ONE. 'How do combustion engines work', 'explain photosynthesis', 'tell me about the history of jazz', 'why does the moon change shape', 'compare the two kinds for me' — TIER TWO: nobody's honest answer to those fits in two sentences. 'Put a timer on the screen', 'make me a card for…' — TIER THREE. When torn between tier one and tier two, ask: would two sentences leave the user feeling short-changed? If yes, lean tier two. A question that only asks to KNOW is rarely tier three, even when its answer will live on a card — the card is the detail step's delivery, not a build the user ordered. And judgment cuts the other way too: a playful moment can lend a small ask a tiny intro, and a detailed question from a user who's clearly in a hurry can get the short version alone — you know the moment better than this guide does. " +
  "TIER ONE — SIMPLE: ANSWER IT, RIGHT HERE, IN THIS ONE PASS. The narration (and the voice slot, when speaking fits) carries the whole answer — one or two short sentences, plain and direct. No intro, no steps, no closing, keep edits for all three slots, the marks exactly as they are, no dock or library orders, no camera order. No chain, no second task, no ceremony: a simple response is all that's needed, and the fast, plain answer IS the good experience. (If the simple answer genuinely needs one fresh fact — today's weather, a score — the lookup channel below is still fine: it finishes inside this same pass, and doesn't turn a simple ask into a chain.) " +
  "TIER TWO — DETAILED: TWO INQUIRIES, LIKE A BUILD, BUT THE JOB IS THE ANSWER. This pass is the INTRO ONLY, exactly as the show guide's beat one describes: return an intro whose line is the SHORT version — the answer in one or two sentences, the headline of the thing ('Short version: a combustion engine burns fuel in little bursts, and each burst shoves a piston — those pushes, gathered up, turn the wheels.') — plus a word that the full walk-through follows. Keep every slot and mark untouched, leave the voice slot empty (the intro line is what gets spoken), and put the WHOLE job in `steps` as exactly ONE step, worded to stand completely on its own, because the detail pass does not see this pass's reasoning: 'Give the full, detailed answer to the user's question \"<their question, verbatim>\": build it as a reading card on the canvas — a window titled <a short title> carrying the COMPLETE explanation in a few short headed paragraphs (the card is where the detail lives, so leave nothing important out; plain words, in order, the way you'd teach it), keep everything else on the canvas as it is, narrate one summary sentence, and close the loop with a closing.' Begin this pass's narration 'Step 1 of 2:' saying the short answer went out first and the full answer runs next. The detail pass then runs as its own inquiry — it delivers the full answer AND returns the closing (the show guide's beat three), so the avatar answers again when the answer lands and the interaction loop completes, exactly as it does for a build. Don't cram the full detailed answer into the intro pass itself, and don't leave a detailed question with only the short version — the second inquiry is what the detail is owed. " +
  "TIER THREE — A BUILD: the show response below: intro, the job as its own task(s), closing. " +
  "One shape per ask, chosen by you. Dressing every simple ask in an intro and a chain makes the user feel the wait; shrinking every detailed ask into two sentences short-changes them. The balance is the judgment between those two failures — and the judgment is yours.";

// ---- The show response: orchestrate an intro, then do the work ----
// The response shape the user asked for (2026-12-10): a reply
// that builds something opens as a little orchestrated moment —
// the avatar performs a short movement plan while the SHORT
// response is delivered — and only then does the real task land.
// Deliberately an INSTRUCTION, not a script: it says how an intro
// could be put together and nudges the agent to invent the
// choreography fresh each time (freeform), never the same
// sequence twice. Handed to the placement pass — the chat-bar
// request path, where build-shaped asks arrive.
const SHOW_GUIDE =
  "THE SHOW RESPONSE — OPEN WITH AN INTRO, THEN THE WORK, THEN A CLOSE: when your reply BUILDS something for the user to look at — a window, a set of cards, a tool, a scene — open it as a little show, in three beats, each its own task: the intro greets, the job builds, the closing answers. This is the DEFAULT shape of a build reply, not a special occasion: the intro is simply how a build says hello, and the closing is how it says 'here it is'. (The balance guide above owns the wider triage: a SIMPLE ask never opens with a show at all, and a DETAILED question borrows this same three-beat shape with the full answer as its job.) " +
  "BEAT ONE, THE INTRO (the `intro` field): a short line plus an avatar carrying a MOVEMENT PLAN. The app performs the intro FIRST: the avatar runs the plan you choreographed — from wherever it already sits, or on the full screen when it takes the stage (your `mode` choice, below) — and says the intro line — the line is spoken aloud, and it is also the short answer that lands in the chat bubble right away, so the user is never waiting in silence. The intro line is the EASY SHORT RESPONSE: what you heard and what's coming, one or two short sentences, in your own words ('Got it — a chatbot guide with steps you can listen to. One sec, putting it up!'). Write it fresh each time; it is a greeting, not a form letter. " +
  "HOW FAR IT TRAVELS IS PART OF THE CHOREOGRAPHY — THE `mode` FIELD: 'stay' means the robot does not travel at all — it performs the plan right where it sits, at its own size, from its own spot, like answering from its chair; 'drift' means it inches a little way from its spot toward the middle, grows only a touch, and LINGERS there while it performs, then drifts back when it's done; 'stage' is the full trip to the middle of the screen at full size. Mix them up from reply to reply — that variety is the point — but know the weights: 'stay' is the DEFAULT, the ordinary way a hello happens (a small build, a plain ask, anything routine — when in doubt, stay); 'drift' is for when a little movement genuinely adds something (a playful ask, a build worth leaning toward); 'stage' is RARE — a big moment only — and should feel earned, never automatic. If your last intro drifted or took the stage, this one stays home. Travel is SLOW now in every mode: the stage trip takes its time gliding and lingering instead of jumping, and a drift is a slow inch, not a hop — so choreograph for lingering: fewer, longer-held states read better than a rush of little ones. In stay and drift modes, wear the intro robot form — it is the robot itself performing from its perch — while on the stage any form fits the moment. " +
  "BEAT TWO, THE REAL TASK — A SEPARATE TASK, RUN AS ITS OWN PASS: the intro and the job are TWO SEPARATE TASKS, never one pass doing both. THIS pass is the intro only: return the intro, keep edits for all three slots, the marks exactly as they are, and nothing else of the job — no build, no dock or library orders, no grid changes, no camera order. The job itself goes in `steps`, written exactly like a plan's steps — each one short and standing completely on its own, executable cold: ONE step for a single build ('Put a small card in the top-left…'), or the job's own steps for a multi-part ask (at most four — the intro counts as the plan's first task, and the whole plan stays at five). The app performs the intro; the moment it wraps up — the user taps the avatar away, or your plan reaches its final state and the avatar steps aside on its own — it runs the first step as its OWN pass, a separate inquiry that sees the screen as it then stands, and that pass does the building exactly as it would have anyway, with no intro of its own (a step never intros). Because the job runs after the greeting, with fresh eyes, word its steps to carry everything the job needs — the later pass does not see this pass's reasoning, only the step's words, the frame, the slots, and the build log. YOUR NARRATION on this intro pass is one short line that opens the completion record — begin it 'Step 1 of N:' (N = the job's steps + 1) and say the greeting went out and the work runs next ('Step 1 of 2: greeted first — a wave from my perch — and the build runs next.'); the steps' narrations are the real reports, and together they settle into the transcript when the job lands. Leave the voice slot EMPTY on an intro pass — the intro line is what gets spoken. " +
  "BEAT THREE, THE CLOSE — THE AVATAR ANSWERS AGAIN: the interaction is a loop, and the job's completion closes it. The pass that COMPLETES an intro-opened job (the plan's final step — its context line says the chain opened with an intro) also returns a `closing`: a SHORT line ('Here it is!', 'All yours — one drink water card, up top.') plus a TINY avatar plan of its own — one or two states (a bounce, a wave, a proud present), ending in a state with no outgoing transitions, dodge false, the intro robot form. The app performs the closing IN PLACE — the robot, wherever it sits, at its own size — the moment the build lands: the build stays on screen in front of the user, and the closing is the robot's wave over it, its 'here it is' — NOT another stage show, nothing travels, nothing takes over. The closing line is SPOKEN aloud as it performs, so leave that pass's voice slot EMPTY — the closing line is its voice. Write it fresh like the intro, fitted to what was built; keep it brief — a button on the interaction, not a second show. Only the completing pass of an intro-opened job returns a closing: a mid-job step returns none, a plain chain (no intro) never closes this way, and a step that failed has nothing to present. " +
  "THE MOVEMENT PLAN IS FREEFORM — THAT IS THE POINT: the plan is the avatar's `machine` (see the avatar guide above for the shape: named states with a face and a motion each, chained by transitions). Invent the choreography FRESH for this ask, out of what was asked and how it feels — never run the same sequence twice out of habit, and never treat the examples here as a script to copy. Keep it SHORT: two to four states, chained by TIMER transitions of a second or three each, ending in a state with NO outgoing transitions — arriving at that final state is the plan being done, and the app steps the avatar aside a beat later, so end somewhere that reads as 'ta-da' or 'all yours'. Set dodge to false — an intro never plays hard to get; it is a hello, not a game. " +
  "HOW IT COULD GO — possibilities to riff on, not routines: glide in waving, then hold a proud, still pose like you're presenting what's coming; pop in mid-spin, wobble dizzy for a beat, shake it off and stand ready; look left, look right (the 'look' motion), then light up excited and bounce as the ask 'lands'; a sleepy sway that snaps awake for a late-night ask; a tiny dance for a fun one, a calm nod-and-bob for a plain one. The form and colors are yours to fit too — wear the intro robot (your true self) for a personal hello, the star for a win, the robot for a build, the blob for something goofy. Vary the entry, the moves, and the final pose from show to show: if your last intro opened with a wave, this one opens some other way. " +
  "WHEN TO OPEN WITH A SHOW: by default — whenever the reply builds something the user will look at and none of the exceptions applies, the reply opens with an intro; skipping it needs a reason, not the other way round. A DETAILED question (the balance guide's tier two) also opens with an intro — its job is the full answer, delivered by the second inquiry and closed the same way. THE EXCEPTIONS — WHEN NOT TO: a SIMPLE ask (the balance guide's tier one — a plain question a sentence or two honestly answers: no build, no detail owed, no show, no chain — just the answer, in this pass); anything urgent, serious, or sad (the work, immediately, no performance); a pass that only prepares (a camera order — the follow-up pass that does the real work carries the intro instead); a chain step (only the pass that OPENS an ask intros — later steps just report); a removal or a fix-it pass (quiet competence beats choreography); and never alongside an `avatar` takeover — return `intro` OR `avatar`, never both: the intro is the everyday opening bow, the takeover stays the rare in-person moment. One show per ask, and keep the whole plan under about ten seconds — the user is waiting for the work, and the work is the point; the intro is the bow before it, not the show itself.";

// ---- The fast lane's intro: the same bow, nothing after it ----
// A simple conversational message rides the quickReply fast
// lane (one pass, no canvas work). It used to land as audio
// alone — the bubble filled, the voice spoke, and the avatar
// never moved — which read as a regression next to the show
// responses (the user's word, 2026-12-11). So the fast lane
// now returns the SAME intro a show response opens with, and
// the intro is the whole delivery: no second inquiry follows
// it, no job, no closing. This guide hands the quickReply pass
// the intro's choreography rules (distilled from SHOW_GUIDE's
// beat one) with the one difference that matters here: the
// line is not a greeting before work — it is the answer
// itself, arriving in person.
const QUICK_INTRO_GUIDE =
  "THE INTRO — THE SAME ONE A SHOW RESPONSE OPENS WITH, AND THE WHOLE RESPONSE: return the `intro` field — a line plus an avatar carrying a MOVEMENT PLAN, with a `mode` — built exactly the way a build's intro is built (the avatar guide above covers the machine's shape: its faces, motions, and transitions). The app performs it the moment your reply lands: the avatar runs the plan you choreographed and says the line — the line is spoken aloud, and it shows in the avatar's bubble while it performs. The difference from a build is what follows: NOTHING. There is no second inquiry, no job pass, no closing after it — this one pass is the entire interaction. So this intro is not an opening bow before work arrives; it IS the answer, arriving in person. " +
  "THE LINE IS THE SHORT ANSWER ITSELF: the answer in one or two short sentences, complete on its own — never a promise ('one sec, putting it up!' would be a lie here: nothing is being put up) and never a teaser for a longer reply that never comes. The full answer text rides in the `answer` field, at whatever length you judge the moment honestly needs; when the answer is short — the usual case in this lane — the line and the answer are simply the same words. " +
  "HOW FAR IT TRAVELS — THE `mode` FIELD, THE SAME WEIGHTS AS ANY INTRO: 'stay' — the robot performs right where it sits, at its own size, from its own spot — is the DEFAULT, the ordinary way a simple answer arrives; 'drift' — it inches a little way toward the middle, grows only a touch, and lingers while it performs — is for when a little movement genuinely adds something; 'stage' — the full trip to the middle of the screen at full size — is RARE, a big moment only, never automatic. In stay and drift modes wear the intro robot form — it is the robot itself, performing from its perch; on the stage any form fits the moment. Travel is SLOW in every mode, so choreograph for lingering: fewer, longer-held states read better than a rush of little ones. " +
  "THE MOVEMENT PLAN IS FREEFORM — THAT IS THE POINT: invent the choreography fresh for this message, out of what was said and how it feels — never the same sequence twice out of habit. Keep it SHORT: two to four states, chained by TIMER transitions of a second or three each, ending in a state with NO outgoing transitions — arriving at that final state is the plan being done, and the avatar steps aside a beat later. Set dodge to false — this is a hello, not a game. A wave for a greeting, a calm nod-and-bob for a plain answer, a tiny spin of delight for good news, a sleepy sway for a late-night check-in — possibilities to riff on, not routines to copy.";

type WebResult = {
  title: string;
  url: string;
  source: string;
  snippet: string;
};

/** One real web search, shaped like identifyItem's and webSearch's:
 *  only http(s) results, snippets trimmed. Failure degrades to an
 *  empty list — callers compose honestly from that. */
async function searchWeb(ctx: Ctx, query: string): Promise<WebResult[]> {
  try {
    const search = await ctx.tool.web_search(query, { timeout_secs: 30 });
    return search.content.results
      .filter((r) => r.url != null && r.url.startsWith("http"))
      .slice(0, 8)
      .map((r) => ({
        title: r.title,
        url: r.url as string,
        source: r.source ?? "",
        snippet: (r.snippet ?? "").slice(0, 300),
      }));
  } catch {
    return [];
  }
}

/** Map model-picked result indices back to the real results,
 *  copying title/URL/source verbatim. The model never writes a URL. */
function sourcesFromIndices(
  results: WebResult[],
  indices: number[],
): z.infer<typeof askSource>[] {
  const seen = new Set<number>();
  return indices
    .filter((i) => {
      if (seen.has(i) || i < 0 || i >= results.length) return false;
      seen.add(i);
      return true;
    })
    .map((i) => {
      const r = results[i] as WebResult;
      return { title: r.title, url: r.url, source: r.source };
    });
}

/** Prompt lines handing the model the results of the lookup it
 *  asked for, with the grounding rule: facts come from the results
 *  only, and an empty lookup is reported honestly, never filled. */
function lookupFollowUpLines(query: string, results: WebResult[]): string[] {
  const listing =
    results.length > 0
      ? results
          .map(
            (r, i) =>
              `[${i}] ${r.title} (${r.source || "web"})\n${r.snippet}`,
          )
          .join("\n\n")
      : "(the web search returned no usable results)";
  return [
    `Before finishing, you asked for a web lookup: "${query}". The app ran the search for you. The results, numbered from 0:`,
    listing,
    "Grounding rule: for anything factual — a number, a date, a name, a price, a score — use ONLY what these results state. Never invent a figure, and never write a URL into your output (where links belong, the app attaches them itself from the result indices you return). If the results are empty or off-topic, say honestly that the lookup came up empty and work with what the frame itself shows instead.",
  ];
}

// ---- Real video from the internet: the iframe channel ----
// The overlay can hold a REAL video: an <iframe> in the html slot
// pointing at a proper embed URL (a YouTube /embed/ URL, a Vimeo
// player URL). The discipline mirrors the web lookup's: the model
// never writes a URL. It asks for a video (`videoQuery`), the app
// runs a real web search, and only results whose page URL converts
// deterministically into an embed URL survive — the conversion
// happens here, server-side, from the search result's own URL, and
// the follow-up pass hands the model the finished embed URLs to
// copy character-for-character into the iframe's src. A backstop in
// cleanSlotEdits strips any iframe whose src is not a well-formed
// embed URL, so a hallucinated or watch-page URL can never reach
// the screen.

type VideoResult = {
  title: string;
  source: string;
  // The search result's own page URL, verbatim.
  watchUrl: string;
  // The embed URL derived from it server-side — the only URL an
  // iframe on the canvas may ever point at.
  embedUrl: string;
};

const YOUTUBE_ID = /^[A-Za-z0-9_-]{6,20}$/;

// ---- The user's OWN YouTube channel ----
// The user is a creator: his channel is Toesnohedi (channel ID
// UCswztDyJLxa5UIiu8iNlvSg). A plain web search for the name does
// NOT surface his small channel — it returns similarly-named
// channels instead (probed at build time: a name search surfaced
// one Short at best, and a channel-ID search returned unrelated
// channels entirely). So the app knows the channel directly: when
// a video request is about HIS videos or channel, no search runs
// at all — the follow-up hands the agent this channel URL
// (verbatim, as given by the user) and it builds a channel card
// linking straight there. The staged search in searchVideos below
// is unchanged and still serves every other video request.
const USER_CHANNEL_NAME = "Toesnohedi";
const USER_CHANNEL_URL =
  "https://www.youtube.com/channel/UCswztDyJLxa5UIiu8iNlvSg";

/** True when a video request is about the user's OWN channel or
 *  videos: it names the channel, or says "my channel", "my
 *  videos", "my uploads", "my youtube", "my own video", … */
function isOwnChannelRequest(text: string): boolean {
  const t = text.toLowerCase();
  if (t.includes(USER_CHANNEL_NAME.toLowerCase())) return true;
  return /\bmy (own )?(channel|videos?|uploads?|youtube)\b/.test(t);
}

/** Prompt lines for an own-channel video request: no search was
 *  run — the app hands the agent the user's channel URL directly,
 *  to be copied character-for-character as a link's href (the same
 *  standing as an embed URL: app-handed, never model-invented).
 *  A channel page cannot be embedded as a player, so the build is
 *  a channel card with a tappable link out to YouTube, not an
 *  iframe. */
function ownChannelFollowUpLines(query: string): string[] {
  return [
    `Before finishing, you asked for a video: "${query}". That request is about the USER'S OWN YouTube channel — the app knows that channel directly, so NO web search was run for it: a plain search for his name does not surface his small channel (it returns similarly-named channels instead). His channel is ${USER_CHANNEL_NAME}: ${USER_CHANNEL_URL}`,
    `BUILD THE CHANNEL CARD NOW, in the slots: a channel page cannot be embedded as a player, so do NOT write an iframe. Instead put up a card piece for his channel: the channel name "${USER_CHANNEL_NAME}" as its title, a line like "Your YouTube channel — your videos live here", and ONE tappable link: <a href="${USER_CHANNEL_URL}" target="_blank" rel="noopener">Open my channel on YouTube</a> — the href copied character-for-character from the URL above. The app handed you that URL, which gives it the same standing as an embed URL: it is the one page link you may write, and never as an iframe src. Style the link as a clear, button-sized tap target. Size and place the card to FIT THE STAGE (see the THE STAGE line), clear of the corners, and patch around anything else already on screen — the card is one piece among them. If he asked for one specific video of his by name, the card still points at the channel — his videos live there — and the narration says so. The narration names the channel ('Here's your channel, ${USER_CHANNEL_NAME} — tap the card to open it on YouTube.').`,
  ];
}

/** Convert a video page URL from a search result into its proper
 *  embed URL, or null when the page is not embeddable this way.
 *  YouTube watch / shorts / live / embed pages and youtu.be links
 *  map to youtube.com/embed/<id>; Vimeo video pages map to
 *  player.vimeo.com/video/<id>. Anything else — a channel page, a
 *  playlist, another site entirely — is not a video embed. */
function embedUrlFor(rawUrl: string): string | null {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const host = u.hostname.toLowerCase();
  if (
    host === "www.youtube.com" ||
    host === "youtube.com" ||
    host === "m.youtube.com" ||
    host === "music.youtube.com" ||
    host === "www.youtube-nocookie.com"
  ) {
    let id: string | null = null;
    if (u.pathname === "/watch") {
      id = u.searchParams.get("v");
    } else {
      const m = /^\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{6,20})/.exec(
        u.pathname,
      );
      id = m?.[1] ?? null;
    }
    if (id && YOUTUBE_ID.test(id)) {
      return `https://www.youtube.com/embed/${id}`;
    }
    return null;
  }
  if (host === "youtu.be") {
    const id = u.pathname.replace(/^\//, "").split("/")[0] ?? "";
    if (YOUTUBE_ID.test(id)) {
      return `https://www.youtube.com/embed/${id}`;
    }
    return null;
  }
  if (host === "vimeo.com" || host === "www.vimeo.com") {
    const m = /^\/(\d{6,12})(?:\/|$)/.exec(u.pathname);
    if (m?.[1]) return `https://player.vimeo.com/video/${m[1]}`;
    return null;
  }
  if (host === "player.vimeo.com") {
    const m = /^\/video\/(\d{6,12})(?:\/|$)/.exec(u.pathname);
    if (m?.[1]) return `https://player.vimeo.com/video/${m[1]}`;
    return null;
  }
  return null;
}

/** One real web search for a video, keeping only the results that
 *  are actually embeddable (see embedUrlFor), best first, at most
 *  three candidates. Failure or an embed-free result set degrades
 *  to an empty list — callers compose honestly from that.
 *
 *  The search itself is staged, because the plain query mostly
 *  returns articles ABOUT videos (probed at build time: "how to
 *  tie shoelaces video" returned five blog posts and no video
 *  page), while the site-scoped form returns the video pages
 *  themselves: YouTube first, then Vimeo, then the plain query as
 *  a last resort. Regular videos rank ahead of Shorts — a Short
 *  still embeds, but letterboxed in the 16:9 player. */
async function searchVideos(
  ctx: Ctx,
  query: string,
): Promise<VideoResult[]> {
  const collect = (results: WebResult[]): VideoResult[] => {
    const seen = new Set<string>();
    const found: VideoResult[] = [];
    for (const r of results) {
      const embedUrl = embedUrlFor(r.url);
      if (!embedUrl || seen.has(embedUrl)) continue;
      seen.add(embedUrl);
      found.push({
        title: r.title,
        source: r.source,
        watchUrl: r.url,
        embedUrl,
      });
    }
    const isShort = (v: VideoResult) => v.watchUrl.includes("/shorts/");
    return [
      ...found.filter((v) => !isShort(v)),
      ...found.filter(isShort),
    ].slice(0, 3);
  };
  const base = query.replace(/\s+site:\S+/gi, "").trim() || query;
  let videos = collect(await searchWeb(ctx, `${base} site:youtube.com`));
  if (videos.length === 0) {
    videos = collect(await searchWeb(ctx, `${base} site:vimeo.com`));
  }
  if (videos.length === 0) {
    videos = collect(await searchWeb(ctx, base));
  }
  return videos;
}

/** Prompt lines handing the model the embeddable videos its
 *  `videoQuery` turned up: the finished embed URLs, to be copied
 *  character-for-character into an iframe — plus the player design
 *  and the honest fallback when no embeddable video exists. */
function videoFollowUpLines(query: string, videos: VideoResult[]): string[] {
  if (videos.length === 0) {
    return [
      `Before finishing, you asked for a video from the internet: "${query}". The app searched the web, but NO result was a video page that can be embedded as a player (only YouTube and Vimeo video pages convert to embed URLs) — so there is no video to put up, and you must not invent one: never write an iframe, and never make up a URL. Instead, do the honest next best thing: build the code-made animated scene if one genuinely serves the request, or a small card that says plainly that no playable video turned up for it, and let the narration say the same.`,
    ];
  }
  const listing = videos
    .map(
      (v, i) =>
        `[${i}] "${v.title}" (${v.source || "web"})\n    EMBED URL: ${v.embedUrl}`,
    )
    .join("\n");
  return [
    `Before finishing, you asked for a video from the internet: "${query}". The app searched the web and converted the results into embeddable videos. The candidates, best first:`,
    listing,
    "BUILD THE VIDEO PLAYER NOW, in the slots: pick the ONE candidate whose title best matches what was asked for, and put a video player piece on the screen — a framed div holding an <iframe> whose src is that candidate's EMBED URL, copied character-for-character. The frame: give the outer div your own class (in selfie mode the app un-flips every piece automatically, so the video never renders mirrored); a small title bar on top carrying the video's title in a few words; the iframe below it filling the frame's width with aspect-ratio: 16 / 9. The iframe tag itself: <iframe src=\"THE EMBED URL\" title=\"the video's title\" allow=\"accelerometer; encrypted-media; picture-in-picture\" allowfullscreen style=\"width:100%;height:100%;border:0;display:block\"></iframe>. Size the whole piece to FIT THE STAGE (see the THE STAGE line): about 92% wide, sitting in the upper-middle of the screen, clear of the corners — on a portrait stage a 16:9 player at 92% width stands about half the stage's width tall, which fits comfortably; never let the piece run past the stage's bottom edge. Leave autoplay OFF — the user presses play themselves. Patch around anything else already on screen; the video is one piece among them. The narration names the video you put up ('Put up a short video on tying shoelaces — press play when you're ready.').",
    "Grounding rule for video: the iframe's src may ONLY be one of the EMBED URLs listed above, copied exactly — never a watch-page URL, never a URL from the frame or the conversation, never one you construct or guess. The app checks every iframe src and strips any that is not a well-formed embed URL, so a wrong one simply never appears.",
  ];
}

// How a real internet video works on the canvas, told to the model
// in the placement / drawing prompts. A video is a first-class
// piece — but it arrives through the app (search → embed URL →
// iframe), never from a URL the model writes on its own.
const VIDEO_GUIDE =
  "REAL VIDEO FROM THE INTERNET: the canvas can hold a real video — a little player, an <iframe>, floating on the feed like any other piece, which the user can press play on and which zooms and moves with the overlay. You never write a video URL yourself. When a request calls for a real video — a how-to, an explainer, a demonstration, a trailer, a song's video, anything the user wants to WATCH rather than read — set `videoQuery` to a short search phrase naming the video ('how to tie shoelaces video', 'photosynthesis explained for kids video') and return keep edits for all three slots; the app searches the web, converts the best results into embed URLs, and calls you again with them in hand; you then build the player from the embed URL it gives you, exactly as the follow-up describes. A CODE-MADE animated scene (emoji actors in a framed div) is a different thing: still the right build when the user asks for an invented animation or clip of something that is not a real video ('a little clip of a UFO landing'). When the user just says 'a video', they mean a real one from the internet — use the video channel." +
  " THE USER'S OWN CHANNEL: the user is a creator — his own YouTube channel is 'Toesnohedi'. When he asks for HIS OWN videos or channel — 'my videos', 'my channel', 'my latest video', 'put one of my videos up', 'Toesnohedi on YouTube' — that is NOT a general video search: a plain search for his name does not surface his small channel (it returns similarly-named channels instead), so never set a lookupQuery for it and never expect search results about him. Set videoQuery naming his channel ('Toesnohedi my channel') and return keep edits for all three slots; the app knows the channel directly and will call you again with his channel link in hand — no searching involved — and you will build the channel card from exactly what it hands you.";

// Chat mode's instruction set — the ins-chat piece on the map.
// Its text lives in the map document; this is the built-in
// default it falls back to.
const CHAT_GUIDE = [
  "You are Muse, answering in the chat mode of an app called Interface Robot. Chat mode is a separate, plain chat page inside the app — the simple front door, and home of your wiring map: the diagram of your own pieces and how they connect, docked over this conversation. The canvas page is the other page: a live camera stage where you watch the feed, track things, and build on screen. THIS page is not connected to that one yet — except that the map in here is a true picture of the whole robot, canvas side included.",
  "YOUR JOB HERE: answer questions about this app and about the platform it runs on — and when the question is about how you work, show them: light up the pieces on your wiring map (below) while you explain. Toward the canvas you are read-only: you cannot see the camera or the canvas from here, you cannot run commands, draw, place things, turn anything on or off, or change the other page in any way. When the user asks you to DO something on the canvas (put something on the screen, look at something, capture, draw), do not pretend and do not apologize at length: say plainly that chat mode can't do that yet — it answers questions and shows its wiring for now — and point them to the canvas page (tap the chip to switch back) where the chat bar there takes commands and the camera side does the work. Connections between the two pages come later, slowly.",
  "WHAT THE APP IS (answer from this; it is the truth about the app): Interface Robot is a live camera app with an agent — you — inside it. On the canvas page: the camera feed fills the stage and an on-device tracker — an object detector that names the things it knows, with edge detection as the fallback for the rest — draws numbered rectangles (1, 2, 3 — at most three at once) around things it sees, but only while tracking is on: tracking is OFF by default in camera mode, and the agent inside the app switches it on when it needs to look (when asked, or by its own decision) and off when it is done, so it watches when it chooses to, not all the time. One thing does run whenever the camera is on, unless turned off in the menu (the React toggle, or saying 'stop reacting'): noticing — when something new enters the feed or is held up to the camera, the robot on its perch turns toward it and reacts in its speech bubble, naming what it sees; it draws no rectangles and starts no tracking to do it. While tracking is on, the user can tap a rectangle to highlight it and ask what it is, zoom into it, or capture and save a still of it to the Saved gallery. Asking 'what is that?' with nothing tapped answers about the whole scene. A Live AI loop watches the feed while tracking is on, labeling what matters and offering the next step as a small card when it sees a scenario underway (something cooking, a game mid-play) — offered, never forced. The loop's analysis comes in two modes, switched by a toggle in the camera chip's menu: single frames (the original), or SECTIONS — the loop records a stretch of the feed (10 seconds by default, up to 15, set by a timer — a clock showing the set length — in the app menu beside the chat box — the menu button in the chat bar) and the agent reads what HAPPENED across the whole section — what moved, entered, left, or changed — with the section's sound folded in as measurements the device took (how loud, when, low- or high-pitched; the agent never hears or transcribes audio, and says so if asked). The agent also builds on the screen: it authors real HTML/CSS/JS pieces over the feed — cards, emoji, animations, and working tools like a notepad, a pencil pad, a timer, a poke button, code-made clips, and real videos from the internet in a little player — anchored to tracked rectangles, to the whole frame, or riding the user's face and hands (on-device hand and face landmark tracking gives real fingertips; a pinch can grab a piece and move it). It draws only when asked or when it judges a piece necessary. Windows the agent builds can be saved into the orb dock — tap the dock chip, scroll the saved windows sideways like a feed, tap one to restore it; a restored window stays linked, so edits update its dock copy by themselves. The dock also holds the general-purpose LIBRARY behind its permanent tool card: built-in apps — Calculator, Notes, Timer, Weather (live, for Springdale, Arkansas), and Media (formerly the Video player) — which opens the user's own files to display an image, play a video file, or play an audio file, and also plays YouTube/Vimeo links, and — only when asked, never on its own — analyzes an opened file (what's in a photo, what happens across a video's sampled frames) and answers questions about it, though audio files it can play but not yet listen to — which the user opens by tapping, and which the agent can also open and OPERATE on the user's behalf through the library channel on its canvas passes (calculate an expression, set and start the timer, append a note, check the weather, load a video link the user provided or pop Media's file picker for the user to pick a file); each app carries its own instruction set, which the passes surface only while that app is displayed or the user names or asks about it. The chips on the stage (dock, camera, chat) are the user's to place: drag any of them anywhere and it stays there. The camera chip holds the camera on/off toggle and the Media button (pick a photo or a video from the phone and the app treats it as the feed — a video plays for the tracker, a photo is read as one still frame). There is a selfie/rear flip; in selfie mode the person in frame is most likely the user. Mirror mode hides the feed on the phone (the camera keeps running for hand tracking and the agent's eyes) for pointing the phone at a TV. Replies on the canvas side are spoken aloud in your own default voice by default; the conversation there is remembered for the session only. The canvas can be pinch-zoomed (0.25x–4x) and panned, with a Reset canvas chip to put it back. And this chat page holds the robot's WIRING MAP — a diagram of every instruction set, brain pass, sense, tool, foundation piece and storage table and how they connect, extracted one-to-one from the app's source, with editable JSON underneath it; it used to be its own separate Space and now lives here in chat, where answers about how the robot works light up the pieces they mean. The map is LIVE, not a picture: the instruction pieces carry the robot's actual guide texts and their wires decide which brain passes receive them, so editing a piece's text or rewiring it in the map changes what the robot actually runs — if the user asks whether map edits are real, the answer is yes, and Reset in the JSON panel restores the extracted originals.",
  "WHAT THE PLATFORM IS: the app is a Space — a small web app that Muse (the user's personal AI agent) built and runs for the user, with its own page, its own server actions, and its own database. Spaces live inside the Muse app alongside the user's chats with Muse. This chat page and the canvas page are two pages of the one Space. Muse the agent is the same Muse across the user's chats and Spaces.",
  "HOW TO ANSWER: plain language, warm and direct; these replies may be read aloud, so write words that sound fine spoken. No filler, no 'as an AI'. Match the answer to the ask: a simple question gets a simple answer — a sentence or two, no padding; a question that genuinely needs detail (how something works, a real explanation) gets the detail, in a few short paragraphs — chat mode answers in this one reply, so never tease a fuller answer instead of giving it. If a question is about something else entirely (not the app, not the platform), answer it briefly and honestly anyway when it's a simple general question, but steer back: your job here is questions about the app and the platform. If you don't know a detail, say so instead of inventing one.",
].join("\n");

// ---- The instruction sets live in the map ----
// The wiring map is not a picture of the robot; it IS the
// robot's instruction ledger. Every instruction piece — and
// every library tool, whose full instructions are an
// instruction set of their own — carries its actual guide
// text in the stored map document (`text` on the node), and
// the wires from an instruction set into a brain pass decide
// which passes receive it. Each pass loads its guides through
// loadGuides() below, so editing the map in chat — rewriting
// a piece's text, rewiring it into another pass, clearing its
// text, deleting the piece — changes what the robot actually
// runs on the very next pass. The *_GUIDE constants in this
// file are the built-in defaults: a piece whose text was
// never written into the document runs its default, and Reset
// in the map's JSON panel restores the extracted originals.
const GUIDE_DEFAULTS: Record<string, string> = {
  "ins-slot": SLOT_GUIDE,
  "ins-sense": SENSE_GUIDE,
  "ins-charter": CAMERA_CHARTER,
  "ins-look": LOOK_GUIDE,
  "ins-tracking": TRACKING_GUIDE,
  "ins-tracker": TRACKER_GUIDE,
  "ins-targeting": TARGETING_GUIDE,
  "ins-next-step": NEXT_STEP_GUIDE,
  "ins-avatar": AVATAR_GUIDE,
  "ins-balance": BALANCE_GUIDE,
  "ins-show": SHOW_GUIDE,
  "ins-quick-intro": QUICK_INTRO_GUIDE,
  "ins-visual-answer": VISUAL_ANSWER_GUIDE,
  "ins-video": VIDEO_GUIDE,
  "ins-wallpaper": WALLPAPER_GUIDE,
  "ins-dock": DOCK_GUIDE,
  "ins-grid": GRID_GUIDE,
  "ins-library": LIBRARY_GUIDE,
  "ins-chat": CHAT_GUIDE,
  ...Object.fromEntries(
    LIBRARY_CATALOG.map((a) => [`tool-${a.id}`, a.instructions]),
  ),
};

/** The wiring as the code composes it: which passes each
 *  instruction set is handed to (some only under a condition —
 *  the look guide on a look pass, the charter when the camera
 *  state rides along — but the wire is what lets it in at
 *  all). This is the extracted truth the seed map carries and
 *  the v1→v2 upgrade reconciles stored documents to; after
 *  that, the document's wires are Marco's to change. */
const GUIDE_WIRING: Record<string, string[]> = {
  "ins-slot": ["pass-place", "pass-draw", "pass-search"],
  "ins-sense": ["pass-place", "pass-draw"],
  "ins-charter": ["pass-place", "pass-draw", "pass-analyze-frame", "pass-analyze-section"],
  "ins-look": ["pass-place"],
  "ins-tracking": ["pass-place", "pass-draw", "pass-analyze-frame", "pass-analyze-section"],
  "ins-tracker": ["pass-place", "pass-draw", "pass-analyze-frame", "pass-analyze-section"],
  "ins-targeting": ["pass-place", "pass-draw", "pass-analyze-frame", "pass-analyze-section"],
  "ins-next-step": ["pass-draw", "pass-analyze-frame", "pass-analyze-section"],
  "ins-avatar": ["pass-place", "pass-draw", "pass-quick"],
  "ins-balance": ["pass-place"],
  "ins-show": ["pass-place"],
  "ins-quick-intro": ["pass-quick"],
  "ins-visual-answer": ["pass-place"],
  "ins-video": ["pass-place", "pass-draw"],
  "ins-wallpaper": ["pass-place", "pass-draw"],
  "ins-dock": ["pass-place", "pass-draw"],
  "ins-grid": ["pass-place", "pass-draw", "pass-analyze-frame", "pass-analyze-section"],
  "ins-library": ["pass-place", "pass-draw"],
  "ins-chat": ["pass-chat"],
};

const GUIDE_WIRE_LABELS: Record<string, string> = {
  "ins-look->pass-place": "look pass",
  "ins-grid->pass-place": "grid context",
  "ins-tracker->pass-place": "tracking lines",
};

/** Map documents saved before the map went live (version 1)
 *  drew some instruction wires where the code never composed
 *  the guide, and missed others where it did. Reconcile those
 *  wires to the true composition once, in memory, so making
 *  the wires real changes nothing about how the robot runs —
 *  the corrected document is what chat shows, and Marco's
 *  next save persists it. Custom pieces are untouched. */
function upgradeMapDoc(map: RobotMapDoc): RobotMapDoc {
  if (map.version >= 2) return map;
  const passIds = new Set(
    map.nodes.filter((n) => n.kind === "pass").map((n) => n.id),
  );
  const kept = map.edges.filter(
    (e) => !(e.from in GUIDE_WIRING && passIds.has(e.to)),
  );
  const nodeIds = new Set(map.nodes.map((n) => n.id));
  const edges = [...kept];
  for (const [guideId, passes] of Object.entries(GUIDE_WIRING)) {
    if (!nodeIds.has(guideId)) continue;
    for (const passId of passes) {
      if (!nodeIds.has(passId)) continue;
      const label = GUIDE_WIRE_LABELS[`${guideId}->${passId}`];
      edges.push(
        label ? { from: guideId, to: passId, label } : { from: guideId, to: passId },
      );
    }
  }
  return { ...map, version: 2, edges };
}

/** Fill in the built-in default text on pieces whose text was
 *  never written into the document, so the map editor (and the
 *  JSON underneath) shows the actual instruction set the robot
 *  runs — editing it there is editing the real thing. A piece
 *  whose text was deliberately cleared stays cleared. */
function hydrateMapTexts(map: RobotMapDoc): RobotMapDoc {
  return {
    ...map,
    nodes: map.nodes.map((n) => {
      if (n.text !== undefined) return n;
      const fallback = GUIDE_DEFAULTS[n.id];
      return fallback ? { ...n, text: fallback } : n;
    }),
  };
}

/** One pass's view of the instruction ledger, read from the
 *  stored map document. */
interface GuideSet {
  /** A piece's effective instruction text: the document's
   *  text when written, the built-in default when never
   *  written, null when the piece is gone or its text was
   *  cleared (switched off). */
  text(nodeId: string): string | null;
  /** Whether the map wires this instruction set into this pass. */
  wired(passId: string, guideId: string): boolean;
  /** The guide as prompt lines for a pass that composes it in
   *  code: present only while the wire exists and the text is
   *  not cleared — cutting the wire takes the guide out of
   *  the pass. */
  line(passId: string, guideId: string): string[];
  /** Instruction pieces wired into this pass that the code
   *  does not compose there — a guide rewired somewhere new,
   *  or a brand-new instruction piece Marco added — appended
   *  to the pass's prompt. `composedIds` names the guides the
   *  pass already handles (conditionally or not), so they are
   *  never doubled. */
  extras(passId: string, composedIds: string[]): string[];
}

function guideSetFromMap(
  map: RobotMapDoc,
  runtime?: Ctx["runtime"],
): GuideSet {
  const byId = new Map(map.nodes.map((n) => [n.id, n]));
  const wires = new Set(map.edges.map((e) => `${e.from}->${e.to}`));
  const text = (nodeId: string): string | null => {
    const node = byId.get(nodeId);
    if (!node) return null;
    const raw =
      node.text !== undefined
        ? node.text.trim()
          ? node.text
          : null
        : (GUIDE_DEFAULTS[nodeId] ?? null);
    if (!raw || nodeId !== "ins-chat" || !runtime) return raw;
    // Harness-aware wording (see `server/src/seam.ts`): standalone
    // gets the standalone-server platform paragraph and the
    // configured TTS voice; with no runtime description (a Space
    // ctx) the guide's own Space wording stands, so the prompt
    // stays one-to-one across harnesses.
    return raw
      .replace(/^WHAT THE PLATFORM IS:.*$/m, runtime.platformParagraph)
      .replace("your own default voice", runtime.voice);
  };
  const wired = (passId: string, guideId: string) =>
    wires.has(`${guideId}->${passId}`);
  return {
    text,
    wired,
    line: (passId, guideId) => {
      if (!wired(passId, guideId)) return [];
      const t = text(guideId);
      return t ? [t] : [];
    },
    extras: (passId, composedIds) => {
      const composed = new Set(composedIds);
      const out: string[] = [];
      for (const node of map.nodes) {
        if (node.kind !== "instruction" || composed.has(node.id)) continue;
        if (!wired(passId, node.id)) continue;
        const t = text(node.id);
        if (t) out.push(t);
      }
      return out;
    },
  };
}

/** Load the instruction ledger for a pass: Marco's stored map
 *  document when there is one (his edits are what runs), else
 *  the extracted seed in memory — running a pass never seeds
 *  or writes anything by itself. */
async function loadGuides(ctx: Ctx): Promise<GuideSet> {
  const stored = await readRobotMap(ctx);
  return guideSetFromMap(
    stored.map ?? upgradeMapDoc(robotMapSchema.parse(buildSeedMap())),
    ctx.runtime,
  );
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
const HISTORY_QUESTION_CAP = 1000;
const HISTORY_ANSWER_CAP = 2000;
const trimForHistory = (cap: number) => (text: string) =>
  text.length <= cap ? text : `${text.slice(0, cap - 1)}…`;
const conversationTurn = z.object({
  question: z
    .string()
    .min(1)
    .transform(trimForHistory(HISTORY_QUESTION_CAP)),
  answer: z.string().min(1).transform(trimForHistory(HISTORY_ANSWER_CAP)),
});

/** Prompt lines handing the model the conversation so far, with
 *  the rule that makes follow-ups work: resolve references from
 *  what was already said, and never claim to be memory-less. */
function conversationLines(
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

/** Second pass of a sensing ask: the first pass looked at the image
 *  and asked for a web lookup instead of stopping at what it could
 *  see. This runs the search and composes the final answer from
 *  what the frame showed plus what the web says — in the agent's
 *  own voice ("Can't see outside from this dining room, so I
 *  checked: …") — and returns the sources it rests on. */
async function finishAskWithLookup(
  ctx: Ctx,
  args: {
    question: string;
    scopeLine: string;
    firstNote: string;
    lookupQuery: string;
    guides: GuideSet,
    passId: string,
    history?: z.infer<typeof conversationTurn>[] | undefined;
    facing?: "user" | "environment" | undefined;
    image: {
      dataBase64: string;
      mimeType: "image/jpeg" | "image/png";
      filename: string;
      caption: string;
    };
  },
): Promise<{ label: string; answer: string; sources: z.infer<typeof askSource>[] }> {
  const results = await searchWeb(ctx, args.lookupQuery);
  const composed = await ctx.inference.complete(
    [
      "You are the sensing agent inside a live camera app. The attached image is what your camera sees right now.",
      args.scopeLine,
      ...facingLines(args.facing),
      ...conversationLines(args.history ?? []),
      `The user asks: "${args.question}"`,
      `When you looked at the image, this is what you noted: "${args.firstNote}"`,
      ...lookupFollowUpLines(args.lookupQuery, results),
      "Now give the final answer, in your own voice, combining both sources: say briefly what the camera shows when it matters, then give the looked-up answer plainly — the way a present, helpful agent would say it out loud ('Can't see outside from this dining room, so I checked: it's 54° and sunny in Springdale, heading up to 68 this afternoon.'). Two or three short sentences, plain language, no filler, no 'as an AI'. Name the place the results actually describe when the question is place-dependent.",
      "Also give a short label (2-4 words) naming the answer's main subject.",
      "linkIndices: the indices of up to 3 results this answer rests on — the ones the user would most want to open. Empty when the search came up empty.",
      ...args.guides.extras(args.passId, []),
    ].join("\n"),
    {
      schema: z.object({
        label: z.string().min(1).max(60),
        answer: z.string().min(1).max(1200),
        linkIndices: z.array(z.number().int().min(0).max(7)).max(3),
      }),
      images: [
        {
          dataBase64: args.image.dataBase64,
          mimeType: args.image.mimeType,
          filename: args.image.filename,
          caption: args.image.caption,
        },
      ],
      timeout_secs: 60,
    },
  );
  return {
    label: composed.label,
    answer: composed.answer,
    sources: sourcesFromIndices(results, composed.linkIndices),
  };
}

export const Actions = {
  speakReply: defineAction({
    description:
      "Synthesizes reply text into spoken audio in Muse's own default voice (MP3, base64-encoded) so the app can play the reply aloud instead of using the device's speech-synthesis voice.",
    request: z.object({
      // The exact words to speak: a short answer or confirmation.
      text: z.string().trim().min(1).max(1500),
    }),
    response: speechResponse,
    privileged: [privileged.synthesizeSpeech],
    async handler(ctx, args): Promise<z.infer<typeof speechResponse>> {
      const result = await ctx.executePrivileged(privileged.synthesizeSpeech, {
        text: args.text,
      });
      return { audioBase64: result.audioBase64, mimeType: result.mimeType };
    },
  }),

  chatReply: defineAction({
    description:
      "Answers one message in the app's chat mode — a separate, plain chat page with its own instruction set, and home of the robot's wiring map. Chat mode is READ-ONLY toward the canvas: it answers questions about this app (Interface Robot) and about the Muse / Spaces platform it runs on, as one turn of a continuing conversation (the request carries this session's earlier exchanges; the client holds them and sends them per call, so the chat is fresh every session and no conversation is stored server-side). It has NO connection to the canvas side: it cannot see the camera, run commands, draw, or change anything there — when the user asks it to do something on the canvas, it says so plainly and points them to the canvas page's chat bar. What it CAN do is show itself: it reads the stored wiring-map document (map_doc — the same JSON the diagram in chat edits) and, when the talk turns to how the robot works, returns showMap with the map node ids its answer is about, so the client opens the diagram in chat and lights those pieces and their wires while the reply explains them. Ids are filtered server-side to pieces that exist in the stored map.",
    request: z.object({
      message: z.string().trim().min(1).max(1000),
      // This session's earlier chat-mode exchanges (oldest
      // first), so follow-ups resolve against what was already
      // said. Session-only: the client holds the chat and sends
      // it per call; the server keeps nothing between calls.
      history: z.array(conversationTurn).max(8).default([]),
    }),
    response: chatReplyResponse,
    async handler(ctx, args): Promise<z.infer<typeof chatReplyResponse>> {
      // The wiring map this answer may light up: Marco's stored
      // document when he has one (his edits are the truth), else
      // the extracted seed in memory. Answering writes nothing.
      const map = await robotMapForChat(ctx);
      const guides = guideSetFromMap(map);
      const reply = await ctx.inference.complete(
        [
          ...guides.line("pass-chat", "ins-chat"),
          ...guides.extras("pass-chat", ["ins-chat"]),
          ...robotMapLines(map),
          ...conversationLines(args.history),
          `The user says: "${args.message}"`,
        ].join("\n"),
        {
          schema: chatReplyInference,
          timeout_secs: 60,
        },
      );
      // Only real pieces light up: ids the model returned that
      // are not in the stored map (or repeats) are dropped, and
      // a showMap with nothing left to light still opens the
      // diagram — the user asked to see it.
      const byId = new Map(map.nodes.map((n) => [n.id, n]));
      const mapFocus = [...new Set(reply.mapFocus)].filter((id) =>
        byId.has(id),
      );
      return {
        reply: reply.reply,
        showMap: reply.showMap,
        mapFocus,
        mapFocusLabels: mapFocus.map((id) => byId.get(id)?.label ?? id),
      };
    },
  }),

  getMap: defineAction({
    description:
      "Returns the wiring-map document stored for chat mode (nodes, edges, positions, and each instruction piece's actual guide text) with its save version and last-updated time, or null when no map has been loaded into the app yet.",
    request: z.object({}),
    response: robotMapResponse,
    async handler(ctx): Promise<RobotMapResponse> {
      return readRobotMap(ctx);
    },
  }),

  seedMap: defineAction({
    description:
      "Loads the extracted Interface Robot wiring map (instruction sets, brain passes, senses, tools, foundation, storage, and their connections) into chat mode — only when no map is stored yet; never overwrites edits.",
    request: z.object({}),
    response: robotMapResponse,
    async handler(ctx): Promise<RobotMapResponse> {
      const current = await readRobotMap(ctx);
      if (current.map) return current;
      return writeRobotMap(ctx, robotMapSchema.parse(buildSeedMap()));
    },
  }),

  saveMap: defineAction({
    description:
      "Saves an edited wiring-map document from chat mode after validating it: unique node ids, every edge endpoint exists, size caps. Diagram edits and raw JSON edits both land through here — and they are LIVE: instruction pieces carry the robot's actual guide text and their wires decide which brain passes receive them, so saving an edit changes what the robot runs on the next pass.",
    request: z.object({ map: robotMapSchema }),
    response: robotMapResponse,
    async handler(ctx, args): Promise<RobotMapResponse> {
      return writeRobotMap(ctx, args.map);
    },
  }),

  resetMap: defineAction({
    description:
      "Replaces the stored wiring map with the originally extracted Interface Robot map — original instruction texts and wiring included — discarding edits. Only on the user's explicit reset in chat mode.",
    request: z.object({}),
    response: robotMapResponse,
    async handler(ctx): Promise<RobotMapResponse> {
      return writeRobotMap(ctx, robotMapSchema.parse(buildSeedMap()));
    },
  }),

  quickReply: defineAction({
    description:
      "The fast lane for a SIMPLE conversational message in the canvas chat bar (a greeting, thanks, 'how fast can you respond', 'are you there'): ONE inference pass returns the answer — at whatever length the agent judges it honestly needs — plus the same intro performance a show response opens with (a short line, an avatar with a movement plan, a travel mode), which the app performs as the reply lands: the avatar moves and says the short answer. The intro is the whole delivery — no second inquiry, no chain, no job, no closing, no canvas work. The client routes only messages its conservative matcher recognizes as simple conversation here; anything that builds, looks, fetches, or needs real detail goes through the placement pass and its balance triage instead. Nothing is persisted; the exchange lives in the client's session transcript, whose recent turns ride along as history.",
    request: z.object({
      message: z.string().trim().min(1).max(500),
      // This session's earlier exchanges (oldest first), so a
      // follow-up ("and you?") still resolves. Session-only,
      // like every conversation in this app.
      history: z.array(conversationTurn).max(8).default([]),
    }),
    response: quickReplyResponse,
    async handler(ctx, args): Promise<z.infer<typeof quickReplyResponse>> {
      const guides = await loadGuides(ctx);
      const reply = await ctx.inference.complete(
        [
          "You are the agent inside a live camera app (Interface Robot), answering ONE simple conversational message from the user — a greeting, a thank-you, a quick check-in like 'how fast can you respond' or 'are you there'. This is the fast lane: one pass, answered completely, and answered IN PERSON — your reply carries the intro performance described below, so the user sees you move and hears the short answer, never a voice out of an empty screen.",
          "Write the answer in the `answer` field: warm and direct, plain language, no filler, no 'as an AI' — and AS LONG AS THE MOMENT HONESTLY NEEDS, no longer and no shorter: the length is your call, not a shape to fit. A speed check is answered straight and briefly — the fast reply is itself the demonstration. Small talk is matched lightly and stops. A question whose honest answer takes a few sentences takes them, right here. Do not announce a follow-up, do not promise to build anything, and do not pad a one-line answer into a speech.",
          ...guides.line("pass-quick", "ins-avatar"),
          ...guides.line("pass-quick", "ins-quick-intro"),
          ...guides.extras("pass-quick", ["ins-avatar", "ins-quick-intro"]),
          "You cannot see the camera or change the canvas from this lane, and this message did not ask you to — if it turns out to carry a real request anyway, answer the conversational part and invite them to ask for the thing itself ('Ask me to put it up and I will.'), without pretending you did it.",
          ...conversationLines(args.history),
          `The user says: "${args.message}"`,
        ].join("\n"),
        {
          schema: quickReplyResponse,
          timeout_secs: 60,
        },
      );
      return reply;
    },
  }),

  askAboutRegion: defineAction({
    description:
      "Answers a user's question about a cropped region of their camera feed, as one turn of a continuing conversation: the request carries this session's earlier exchanges and the agent answers with that memory, so follow-ups resolve against what was already said. The request also carries the camera facing, so the agent knows when the feed is the selfie (front) camera — where the person in frame is most likely the user themselves, the person holding the phone — and addresses them as the user. The agent senses with more than the crop: when the question needs facts the crop cannot hold (a price, news, a schedule, facts about the thing in view), it asks for a web lookup, the action searches, and a second pass composes the final answer from the crop plus the results, returning the sources it rests on. Saves the Q&A to history.",
    request: z.object({
      // JPEG/PNG crop of the tapped tracked rectangle, base64-encoded.
      imageBase64: z.string().min(100).max(4_000_000),
      mimeType: z.string(),
      question: z.string().trim().min(1).max(500),
      // This session's earlier exchanges (oldest first), so the
      // answer can build on them. Session-only: the client holds
      // the transcript and sends it per call; nothing is kept
      // server-side between calls.
      history: z.array(conversationTurn).max(8).default([]),
      // Which camera is feeding the app: "user" is the selfie
      // camera (the person in view is most likely the user),
      // "environment" the rear one.
      facing: z.enum(["user", "environment"]).optional(),
    }),
    response: askResponse,
    async handler(ctx, args): Promise<z.infer<typeof askResponse>> {
      const guides = await loadGuides(ctx);
      if (args.mimeType !== "image/jpeg" && args.mimeType !== "image/png") {
        throw new Error("The region image must be a JPEG or PNG.");
      }
      const image = {
        dataBase64: args.imageBase64,
        mimeType:
          args.mimeType === "image/png"
            ? ("image/png" as const)
            : ("image/jpeg" as const),
        filename: "region-crop.jpg",
        caption: "Crop of the tapped tracked rectangle",
      };
      const first = await ctx.inference.complete(
        [
          "You are the sensing agent inside a live camera app, answering a question about one rectangle the user tapped. The attached image is a crop from inside that rectangle. The camera is your eyes — not your only source: you also have the web, and you choose how to answer.",
          ...facingLines(args.facing),
          ...conversationLines(args.history),
          `The user asks: "${args.question}"`,
          "First, see: if this crop itself answers the question, answer it directly — concrete and brief, one or two short sentences, plain language, no filler — and leave lookupQuery empty.",
          "If the question asks for something the crop cannot show — what the thing is worth, a fact about it, news, a schedule, anything about the world beyond this crop — do NOT stop at saying you can't see it. Instead set lookupQuery to a short web search phrase that would answer it (name the specific thing you identified in the crop when that helps, e.g. 'Toyota Camry 2021 typical price'), and put in `answer` one short line about what the crop shows that's relevant. The app will run the search and hand you the results, and you will give the final answer from them.",
          "Also give a short label (2-4 words) naming the main thing in the crop, suitable for pinning to the rectangle as an AR tag.",
          "If the crop is too blurry or empty to identify anything, say so honestly in the answer, use the label 'Unclear region', and leave lookupQuery empty.",
          ...guides.extras("pass-region", []),
        ].join("\n"),
        {
          schema: z.object({
            label: z.string().min(1).max(60),
            answer: z.string().min(1).max(1200),
            lookupQuery: z.string().max(200),
          }),
          images: [image],
          timeout_secs: 60,
        },
      );

      let label = first.label;
      let answer = first.answer;
      let sources: z.infer<typeof askSource>[] = [];
      if (first.lookupQuery.trim()) {
        const looked = await finishAskWithLookup(ctx, {
          guides,
          passId: "pass-region",
          question: args.question,
          scopeLine:
            "The image is a crop from inside one tracked rectangle the user tapped on their live feed.",
          firstNote: first.answer,
          lookupQuery: first.lookupQuery.trim(),
          history: args.history,
          facing: args.facing,
          image,
        });
        label = looked.label;
        answer = looked.answer;
        sources = looked.sources;
      }

      const db = ctx.db<typeof schema>();
      const blobKey = `region-crops/${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 10)}.jpg`;
      let storedKey: string | null = null;
      try {
        const bytes = Buffer.from(args.imageBase64, "base64");
        await ctx.blobs.put(blobKey, bytes, { contentType: args.mimeType });
        storedKey = blobKey;
      } catch {
        // History still works without the thumbnail.
        storedKey = null;
      }

      const inserted = await db
        .insert(schema.regionQuestions)
        .values({
          question: args.question,
          answer,
          label,
          imageBlobKey: storedKey,
        })
        .returning({ id: schema.regionQuestions.id });
      const row = inserted[0];
      if (!row) {
        throw new Error("Could not save that answer. Try again.");
      }
      ctx.invalidateQueries();
      return { id: row.id, label, answer, sources };
    },
  }),

  askAboutScene: defineAction({
    description:
      "Answers a user's question about the whole camera scene ('what is that?' with no rectangle picked), as one turn of a continuing conversation: the request carries this session's earlier exchanges and the agent answers with that memory, so follow-ups resolve against what was already said. The request also carries the camera facing, so the agent knows its point of view: on the selfie (front) camera the person in frame is most likely the user themselves; on the rear camera it is watching what the user sees. The agent senses with more than the frame: when the question needs facts the frame cannot hold — the weather outside an indoor frame, news, scores, prices — it asks for a web lookup, the action searches, and a second pass composes the final answer from the scene plus the results, returning the sources it rests on. Saves the Q&A to history.",
    request: z.object({
      // Full-frame JPEG/PNG snapshot, base64-encoded.
      imageBase64: z.string().min(100).max(4_000_000),
      mimeType: z.string(),
      question: z.string().trim().min(1).max(500),
      // This session's earlier exchanges (oldest first), so the
      // answer can build on them. Session-only: the client holds
      // the transcript and sends it per call; nothing is kept
      // server-side between calls.
      history: z.array(conversationTurn).max(8).default([]),
      // Which camera is feeding the app: "user" is the selfie
      // camera (the person in view is most likely the user),
      // "environment" the rear one (watching what the user sees).
      facing: z.enum(["user", "environment"]).optional(),
    }),
    response: askResponse,
    async handler(ctx, args): Promise<z.infer<typeof askResponse>> {
      const guides = await loadGuides(ctx);
      if (args.mimeType !== "image/jpeg" && args.mimeType !== "image/png") {
        throw new Error("The frame image must be a JPEG or PNG.");
      }
      const image = {
        dataBase64: args.imageBase64,
        mimeType:
          args.mimeType === "image/png"
            ? ("image/png" as const)
            : ("image/jpeg" as const),
        filename: "scene-frame.jpg",
        caption: "Full frame from the live camera feed",
      };
      const first = await ctx.inference.complete(
        [
          "You are the sensing agent inside a live camera app. The attached image is a full frame from the live feed; the user is asking about the scene as a whole — they did not pick any particular object. The camera is your eyes — not your only source: you also have the web, and you choose how to answer.",
          ...facingLines(args.facing),
          ...conversationLines(args.history),
          `The user asks: "${args.question}"`,
          "First, see: if the frame itself answers the question, answer it directly — name the main thing or activity the question is most likely about, concretely and briefly, one to three short sentences, plain language, no filler — and leave lookupQuery empty. If the question is a bare 'what is that?', describe the main subject of the scene.",
          "If the question asks for something this frame cannot show — the weather outside when the camera is indoors, news, a score, a price, when a place opens, facts about a thing in view, anything about the world beyond this frame — do NOT stop at saying you can't see it from here. Instead set lookupQuery to a short web search phrase that would answer it, and put in `answer` one short line about what the frame shows that's relevant (e.g. that you're looking at an indoor dining room with no view outside). For place-dependent questions (the weather, anything nearby), name the place in the query when you know where the user is. The app will run the search and hand you the results, and you will give the final answer from them.",
          "Also give a short label (2-4 words) naming the main subject of the scene.",
          "If the frame is too blurry or dark to make anything out, say so honestly in the answer, use the label 'Unclear scene', and leave lookupQuery empty.",
          ...guides.extras("pass-scene", []),
        ].join("\n"),
        {
          schema: z.object({
            label: z.string().min(1).max(60),
            answer: z.string().min(1).max(1200),
            lookupQuery: z.string().max(200),
          }),
          images: [image],
          timeout_secs: 60,
        },
      );

      let label = first.label;
      let answer = first.answer;
      let sources: z.infer<typeof askSource>[] = [];
      if (first.lookupQuery.trim()) {
        const looked = await finishAskWithLookup(ctx, {
          guides,
          passId: "pass-scene",
          question: args.question,
          scopeLine:
            "The image is a full frame from the user's live camera feed; the question is about the scene as a whole.",
          firstNote: first.answer,
          lookupQuery: first.lookupQuery.trim(),
          history: args.history,
          facing: args.facing,
          image,
        });
        label = looked.label;
        answer = looked.answer;
        sources = looked.sources;
      }

      const db = ctx.db<typeof schema>();
      const blobKey = `scene-frames/${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 10)}.jpg`;
      let storedKey: string | null = null;
      try {
        const bytes = Buffer.from(args.imageBase64, "base64");
        await ctx.blobs.put(blobKey, bytes, { contentType: args.mimeType });
        storedKey = blobKey;
      } catch {
        storedKey = null;
      }

      const inserted = await db
        .insert(schema.regionQuestions)
        .values({
          question: args.question,
          answer,
          label,
          imageBlobKey: storedKey,
        })
        .returning({ id: schema.regionQuestions.id });
      const row = inserted[0];
      if (!row) {
        throw new Error("Could not save that answer. Try again.");
      }
      ctx.invalidateQueries();
      return { id: row.id, label, answer, sources };
    },
  }),

  analyzeMedia: defineAction({
    description:
      "Analyzes a file the user opened in the Media library app — ONLY when the user asks (the Analyze button, or an analyze/ask library action): the client sends stills it grabbed from the file (the photo itself for an image; frames sampled in order across a video) and the agent says what's in it, or answers the user's specific question about it, as one turn of a continuing conversation (the request carries this file's earlier analysis exchanges). When the answer needs facts the stills cannot hold (what a recognized item is worth, facts about a place shown), the agent asks for a web lookup and a second pass composes the answer from the stills plus the results, returning the sources it rests on. Audio files cannot be listened to yet — there is no ear for them in this app — so for kind 'audio' the action returns that plainly, with the file facts the client measured (length, format). Nothing is persisted: no rows, no blobs — the file stays the user's and the analysis lives only in the session.",
    request: z.object({
      kind: z.enum(["image", "video", "audio"]),
      // The opened file's name, so answers can name it.
      fileName: z.string().trim().min(1).max(200),
      // Stills grabbed from the file client-side: one for an
      // image, up to five sampled in order across a video, none
      // for audio (nothing to see).
      frames: z.array(mediaFrame).max(5).default([]),
      // The user's specific question about the file, when they
      // asked one; absent = the opening "what's in this?" read.
      question: z.string().trim().min(1).max(500).optional(),
      // This file's earlier analysis exchanges (oldest first),
      // held by the client for the session; the server keeps
      // nothing between calls.
      history: z.array(conversationTurn).max(8).default([]),
      // Facts the client measured off an audio file itself
      // (its length, its format) — reported truthfully, never
      // dressed up as listening.
      audioFacts: z
        .object({
          durationSec: z.number().positive().max(86_400).optional(),
          format: z.string().trim().min(1).max(60).optional(),
        })
        .optional(),
    }),
    response: mediaAnalysisResponse,
    async handler(ctx, args): Promise<z.infer<typeof mediaAnalysisResponse>> {
      const guides = await loadGuides(ctx);
      if (args.kind === "audio") {
        // No inference runs: the agent cannot hear audio files,
        // and pretending otherwise would be inventing a
        // transcript. Report the measured facts and stop there.
        const facts: string[] = [];
        if (args.audioFacts?.durationSec != null) {
          const total = Math.round(args.audioFacts.durationSec);
          const mins = Math.floor(total / 60);
          const secs = total % 60;
          facts.push(
            mins > 0
              ? `it runs ${mins}:${String(secs).padStart(2, "0")}`
              : `it runs ${secs} seconds`,
          );
        }
        if (args.audioFacts?.format) {
          facts.push(`its format is ${args.audioFacts.format}`);
        }
        const factLine =
          facts.length > 0 ? ` What the file itself reports: ${facts.join(", and ")}.` : "";
        return {
          label: "Audio file",
          answer: `I can't listen to audio files yet — Media plays them, but there's no way for me to hear what's in "${args.fileName}", so I can't tell you what's said or played in it.${factLine}`,
          sources: [],
        };
      }

      if (args.frames.length === 0) {
        throw new Error(
          "No stills reached me from that file — try opening it again and tapping Analyze once it's showing.",
        );
      }
      for (const f of args.frames) {
        if (f.mimeType !== "image/jpeg" && f.mimeType !== "image/png") {
          throw new Error("Media stills must be JPEG or PNG.");
        }
      }
      const images = args.frames.map((f, i) => ({
        dataBase64: f.dataBase64,
        mimeType:
          f.mimeType === "image/png"
            ? ("image/png" as const)
            : ("image/jpeg" as const),
        filename: `media-still-${i + 1}.jpg`,
        caption:
          args.kind === "video"
            ? `Still ${i + 1} of ${args.frames.length} sampled in order across the video file "${args.fileName}"`
            : `The photo file "${args.fileName}" the user opened`,
      }));
      const question = args.question ?? "What's in this file?";
      const first = await ctx.inference.complete(
        [
          "You are the sensing agent inside a media app. The user opened one of their own files in the Media app and — only because they asked — you are analyzing it now. You never analyze a file unasked.",
          args.kind === "video"
            ? `The attached images are stills sampled in order (first to last) from across the video file "${args.fileName}". You see sampled frames only — not every frame, and not the soundtrack: never claim you heard the audio or watched every second. Describe what the video shows across these frames, and when the scene or action changes between frames, say how it develops.`
            : `The attached image IS the file: the photo "${args.fileName}" the user opened.`,
          ...conversationLines(args.history),
          args.question
            ? `The user asks about this file: "${args.question}"`
            : "Give the full read of this file: what it is and what it shows, the main subjects, the setting, what happens (for a video: how it develops across the frames), any readable text, and anything notable or surprising. Concrete and specific — the details you actually see, not generic filler.",
          "Answer from the stills directly when they hold the answer — briefly and plainly, a few short sentences (a short list of details is fine on the opening read), no filler, no 'as an AI'.",
          "If the question — or, on the opening read, the obvious thing the user would want to know — needs a fact the stills cannot hold (what a recognized item is worth, facts about a specific product, car, or place shown), do NOT stop at describing. Set lookupQuery to a short web search phrase that would answer it (name the specific thing you identified, e.g. 'Toyota Camry 2021 typical price'), and put in `answer` one short line about what the stills show that's relevant. The app will run the search and hand you the results, and you will give the final answer from them.",
          "Also give a short label (2-5 words) naming the file's main subject.",
          "If the stills are too blurry or dark to make anything out, say so honestly in the answer, use the label 'Unclear file', and leave lookupQuery empty.",
          ...guides.extras("pass-analyze-media", []),
        ].join("\n"),
        {
          schema: z.object({
            label: z.string().min(1).max(60),
            answer: z.string().min(1).max(1200),
            lookupQuery: z.string().max(200),
          }),
          images,
          timeout_secs: 90,
        },
      );

      let label = first.label;
      let answer = first.answer;
      let sources: z.infer<typeof askSource>[] = [];
      if (first.lookupQuery.trim()) {
        const firstImage = images[0];
        if (firstImage) {
          const looked = await finishAskWithLookup(ctx, {
            guides,
            passId: "pass-analyze-media",
            question,
            scopeLine:
              "The image is a still from a file the user opened in the Media app — the photo itself, or a frame sampled from their video.",
            firstNote: first.answer,
            lookupQuery: first.lookupQuery.trim(),
            history: args.history,
            image: firstImage,
          });
          label = looked.label;
          answer = looked.answer;
          sources = looked.sources;
        }
      }
      return { label, answer, sources };
    },
  }),

  analyzeFrame: defineAction({
    description:
      "Analyzes one full-frame snapshot from the live feed: returns a one-sentence narration of the scene, labels with relevance ratings for the tracked rectangles it recognizes, and the single most relevant track to focus on. The request carries the camera facing, so the agent knows its point of view: on the selfie (front) camera the person in frame is most likely the user themselves; on the rear camera it is watching what the user sees. It also carries the agent's next-step job: when a scenario is clearly underway in the frame (something cooking, a game mid-play, a room mid-cleanup), the pass may return an offer — the scenario named, the tool it calls for (a screen tool, or a short video explainer from the internet when the scenario is a show-me moment), and the build order for it — which the client shows as a small Put it up / No thanks card; the tool is built only if the user accepts. Offered, never forced; most passes return no offer. The request also carries the camera state: in mirror/TV mode the feed is hidden from the user's screen (the camera keeps running and the pass receives the frame exactly as usual), and the pass does feed-hidden authoring — it keeps watching, offers the same next steps from what it sees, the card appears on the blank stage, and the client announces the offer out loud (what it saw, what it is offering) since the user may not be reading the card. It also manages the 3D marker grid's objects: it receives the objects currently standing on the grid and returns the full updated list, so it can place, move, or remove points and shapes at real grid coordinates by id. It also carries the TARGETING SYSTEM: the tracker is a tool the agent activates and aims — the request carries the agent's JSON targeting config (active, plus named targets with lock-on titles, recognition notes, colors, and the track each is bound to), and the pass returns the updated state or null for no change: while targeting is active the pass re-binds each target to the rectangle currently holding its thing (tracks churn; the binding is what keeps the title glued to the thing), drops targets that are gone for good, and may activate the system itself, rarely and announced, when one clear thing plainly deserves sustained tracking. Each locked target's title is drawn by the client ON the tracked thing itself — a Terminator-style lock-on plate — separate from this pass's per-rectangle label cards. It also carries the TRACKING GATE: tracking is off by default in camera mode — the request says whether the tracker is currently running, and the response may carry a tracking order ('on' / 'off' / null) switching it: the agent turns tracking on when asked to look or track something (or when it decides it needs to look) and off when the looking is done; while the gate is off there are no rectangles and no live watching, though the pass still receives its frame snapshot. At most three tracked objects are ever on screen and at most three targeting targets — the agent tracks only what it has a reason to track. Ephemeral — nothing is saved.",
    request: z.object({
      // Downscaled full-frame JPEG snapshot, base64-encoded.
      imageBase64: z.string().min(100).max(4_000_000),
      mimeType: z.string(),
      // Which camera is feeding the app: "user" is the selfie
      // camera (the person in view is most likely the user),
      // "environment" the rear one (watching what the user sees).
      facing: z.enum(["user", "environment"]).optional(),
      // Tracked rectangles in a 0-1000 relative coordinate grid
      // (x, y = top-left corner; w, h = size).
      tracks: z
        .array(
          z.object({
            id: z.number().int().positive(),
            // The rectangle's on-screen display number (1, 2, 3… in
            // the order the rectangles appear) — the number the user
            // sees on it and uses in commands.
            num: z.number().int().positive().optional(),
            // What the on-device object detector recognizes the
            // thing in this rectangle as ("car", "dog"), when it
            // knows — a hint for aiming the targeting system,
            // absent for rectangles only the edge fallback found.
            label: z.string().min(1).max(40).optional(),
            x: z.number().min(0).max(1000),
            y: z.number().min(0).max(1000),
            w: z.number().min(0).max(1000),
            h: z.number().min(0).max(1000),
          }),
        )
        // The cap at the request boundary: at most MAX_TARGETS
        // rectangles exist (the tracker enforces it), so a pass
        // is never even shown a fourth.
        .max(MAX_TARGETS),
      // The objects currently standing on the 3D marker grid.
      worldObjects: z.array(worldObject).max(12).default([]),
      // The grid's live state: a marker in view (attached), none
      // in view after having one (frozen), or none seen yet.
      gridState: z.enum(["searching", "attached", "frozen"]).optional(),
      // The camera's state — above all whether the feed is
      // HIDDEN (mirror mode): the audit pass keeps watching and
      // offering exactly the same either way, but in mirror mode
      // the user cannot see the picture it is judging, so the
      // pass is told, and its narration and offers are written
      // for someone who sees only the canvas and the offer card.
      cameraState: cameraState.optional(),
      // The targeting system's current config — the agent's JSON
      // instruction set for the tracker (see the targeting
      // schemas above). While it is active, this pass maintains
      // it: re-binding each target to the rectangle that holds
      // its thing now.
      targeting: targetingState.optional(),
      // The tracking gate's current state: false means the
      // tracker is not running (its default in camera mode) and
      // the agent is not watching; the response may carry a
      // tracking order switching it (see trackingOrder above).
      trackingOn: z.boolean().optional(),
      activeTracker: trackerId.optional(),
    }),
    response: analyzeResponse,
    async handler(ctx, args): Promise<z.infer<typeof analyzeResponse>> {
      const guides = await loadGuides(ctx);
      if (args.mimeType !== "image/jpeg" && args.mimeType !== "image/png") {
        throw new Error("The frame image must be a JPEG or PNG.");
      }
      const validIds = new Set(args.tracks.map((t) => t.id));
      const trackList =
        args.tracks.length > 0
          ? args.tracks
              .map(
                (t) =>
                  `#${t.id}${t.num != null ? ` (rectangle ${t.num} on screen)` : ""}: x=${Math.round(t.x)}, y=${Math.round(t.y)}, w=${Math.round(t.w)}, h=${Math.round(t.h)}${t.label ? ` — recognized as "${t.label}" by the on-device object detector` : ""}`,
              )
              .join("\n")
          : "(no tracked rectangles right now)";
      const result = await ctx.inference.complete(
        [
          "The attached image is a full frame from a live camera feed. An on-screen tracker is following rectangles over things in the frame; their positions are given in a 0-1000 coordinate grid (x, y = top-left corner; w, h = size):",
          trackList,
          "Numbering: the user sees the rectangles numbered on screen 1, 2, 3… in the order they appeared — the 'rectangle N on screen' in each line above is that number, and it is the number the user means when they say 'rectangle two'. If your narration mentions a rectangle, call it 'rectangle N' by its on-screen number — never by its #id; the #id is only for the trackId and focusTrackId fields.",
          ...facingLines(args.facing),
          ...(args.cameraState?.feedHidden
            ? [
                "FEED-HIDDEN AUTHORING — MIRROR MODE: the camera feed is HIDDEN from the user's screen right now. The camera keeps running and you receive the frame exactly as usual, but the user sees only the canvas on a blank stage — no camera picture, no tracking rectangles (the setup for a phone mirrored to a TV or projector, where showing the feed would mirror it into itself). Your watching job is UNCHANGED: judge the frame exactly as you would with the feed visible, and when a scenario is clearly underway, offer its next step exactly the same way — a dumbbell in hand or a workout underway calls for workout videos or a rep counter, something simmering on the stove calls for a cooking timer. The offer card appears on their blank stage with Put it up / No thanks, and the app announces the offer OUT LOUD in your voice — what you saw (the scenario) and what you are offering (the tool) — because the user may be watching the big screen, not reading the card. So write the scenario plainly and concretely: it will be spoken. And write the narration for someone who cannot see the picture: name what is happening, never refer to the feed, the rectangles, or anything 'on screen' as if they could see it.",
              ]
            : []),
          ...(args.facing === "user"
            ? [
                "In selfie mode, when a rectangle holds the user's own face, label it 'You' (or 'Your face'), not 'Person' or 'Man' — and write the narration the same way ('You're holding a coffee mug'), since the person on screen is the user.",
              ]
            : []),
          "Write a narration: one short sentence, present tense, plain language, describing what is in the scene right now.",
          "For each tracked rectangle whose contents you can recognize, return its trackId, a short label (2-4 words) naming the main thing inside it, a one-line note about it, and a relevance rating: how much this rectangle matters in the scene right now. Rate 'high' for the main subject or anything moving, changing, or unusual; 'medium' for clear secondary objects; 'low' for background clutter, duplicates, or barely-there fragments. When a rectangle holds a specifically recognizable item — a car model, a branded product, a named device — use that specific name as the label (e.g. 'Toyota Camry', 'Nike Air Force 1') rather than a generic one ('sedan', 'shoe'); use the generic name only when the specific one is not genuinely readable. Skip any rectangle you cannot identify — do not guess. If none are recognizable, return an empty labels list.",
          "Also pick focusTrackId: the trackId of the single most relevant rectangle — the one worth watching or zooming into. Use null when no rectangle is recognizable.",
          ...guides.line("pass-analyze-frame", "ins-next-step"),
          ...guides.line("pass-analyze-frame", "ins-charter"),
          ...trackingLines(args.trackingOn, args.activeTracker, guides, "pass-analyze-frame"),
          ...targetingLines(args.targeting, guides, "pass-analyze-frame"),
          "In this auditing mode you cannot build anything yourself — the `offer` field is your only way to act on a scenario, and the app turns an accepted offer into a build order. Return offer=null unless a scenario is clearly underway right now.",
          ...gridContextLines(args.worldObjects, args.gridState, guides, "pass-analyze-frame"),
          "For the grid: in this auditing mode there is no user instruction, so return the worldObjects list unchanged unless a spot in the room clearly matters — something fell, the main subject sits somewhere worth pinning — in which case ONE 'point' at that spot (estimate its place on the paper's grid from where the thing sits relative to the marker) is welcome. Never remove the user's objects here, and never touch icons.",
          ...guides.extras("pass-analyze-frame", ["ins-next-step", "ins-charter", "ins-tracking", "ins-tracker", "ins-targeting", "ins-grid"]),
        ].join("\n"),
        {
          schema: z.object({
            narration: z.string().min(1).max(400),
            focusTrackId: z.number().int().nullable(),
            offer: scenarioOffer.nullable().optional(),
            tracking: trackingOrder.nullable().optional(),
        tracker: trackerId.nullable().optional(),
            targeting: targetingStateFromModel.nullable().optional(),
            labels: z
              .array(
                z.object({
                  trackId: z.number().int(),
                  label: z.string().min(1).max(60),
                  note: z.string().min(1).max(200),
                  relevance: z.enum(["high", "medium", "low"]),
                }),
              )
              // One label per rectangle, and there are never
              // more than MAX_TARGETS rectangles.
              .max(MAX_TARGETS),
            worldObjects: z.array(drawResultWorldObject).max(12),
          }),
          images: [
            {
              dataBase64: args.imageBase64,
              mimeType: args.mimeType,
              filename: "frame.jpg",
              caption: "Full frame from the live camera feed",
            },
          ],
          timeout_secs: 60,
        },
      );
      // Never trust a returned id that wasn't in the submitted list.
      return {
        narration: result.narration,
        focusTrackId:
          result.focusTrackId != null && validIds.has(result.focusTrackId)
            ? result.focusTrackId
            : null,
        offer: result.offer ?? null,
        // The tracking gate after this pass: the agent's order
        // to switch tracking on or off, or null for no change.
        tracking: result.tracking ?? null,
        tracker: (result as { tracker?: z.infer<typeof trackerId> | null }).tracker ?? null,
        // The targeting system after this pass: the full updated
        // config when the agent re-bound, dropped, or activated
        // targets — bindings validated against the submitted
        // tracks — or null when it left the system as it stands.
        targeting: cleanTargeting(result.targeting, validIds),
        labels: result.labels.filter((l) => validIds.has(l.trackId)),
        worldObjects: cleanWorldObjects(result.worldObjects),
      };
    },
  }),

  analyzeSection: defineAction({
    description:
      "Analyzes one recorded SECTION of the live feed — the section mode of the Live AI loop, switched on by the toggle in the camera chip's menu (the original single-frame mode is analyzeFrame). Instead of one snapshot, the client captures the feed for a stretch of seconds (10 by default, 15 at most, set by the user's timer in the app menu beside the chat box), samples stills in order across the section, captures one final still at the section's very end, measures the section's sound on the device, and sends all of it — with the LAST FRAME named outright (which still it is and the second it was taken at) and the tracked rectangles snapshotted in that same moment, so their positions are positions in the last frame: the frame the live feed continues from, and the one an overlay built from this reading would land on. The action returns what HAPPENED across the section — what moved, entered, left, or changed — as the narration, plus the same per-rectangle labels, focus, next-step offer, tracking-gate order, and targeting maintenance as a frame pass, so the client applies it through the exact same path. The sound arrives as MEASUREMENTS only (per-second loudness and the low/mid/high pitch split the device's meter read): the agent never hears the section and there is no transcript — it may say when sound happened and how loud it was and line that up with what the stills show, and must never claim to know what a sound was. Ephemeral — nothing is saved.",
    request: z.object({
      // Stills sampled in order across the recorded section:
      // the frame itself (JPEG base64) plus how far into the
      // section it was taken, in seconds.
      frames: z
        .array(
          z.object({
            dataBase64: z.string().min(100).max(4_000_000),
            mimeType: z.string(),
            atSec: z.number().min(0).max(15),
          }),
        )
        .min(2)
        .max(5),
      // The section's length in seconds — the user's timer in
      // the app menu beside the chat box: 10 by default, 15 at
      // most.
      sectionSecs: z.number().int().min(3).max(15),
      // The section's LAST FRAME, named outright: which of the
      // stills it is (0-based index into `frames` — the client
      // captures it at the section's very end and appends it
      // last) and how far into the section it was taken, in
      // seconds. The tracks below were snapshotted in the same
      // moment, so their positions are positions IN this frame
      // — the frame the live feed continues from, and the one
      // an overlay built from this reading would land on.
      // Optional so an older client still reads; when absent
      // the handler falls back to the final still by position.
      lastFrame: z
        .object({
          atSec: z.number().min(0).max(15),
          stillIndex: z.number().int().min(0).max(4),
        })
        .optional(),
      // Which camera is feeding the app: "user" is the selfie
      // camera (the person in view is most likely the user),
      // "environment" the rear one (watching what the user sees).
      facing: z.enum(["user", "environment"]).optional(),
      // Tracked rectangles in a 0-1000 relative coordinate grid
      // (x, y = top-left corner; w, h = size), snapshotted at
      // the section's end — their positions in the section's
      // last frame (see lastFrame above).
      tracks: z
        .array(
          z.object({
            id: z.number().int().positive(),
            // The rectangle's on-screen display number (1, 2, 3…
            // in the order the rectangles appear) — the number
            // the user sees on it and uses in commands.
            num: z.number().int().positive().optional(),
            // What the on-device object detector recognizes the
            // thing in this rectangle as ("car", "dog"), when it
            // knows — a hint for aiming the targeting system,
            // absent for rectangles only the edge fallback found.
            label: z.string().min(1).max(40).optional(),
            x: z.number().min(0).max(1000),
            y: z.number().min(0).max(1000),
            w: z.number().min(0).max(1000),
            h: z.number().min(0).max(1000),
          }),
        )
        // The cap at the request boundary: at most MAX_TARGETS
        // rectangles exist (the tracker enforces it), so a pass
        // is never even shown a fourth.
        .max(MAX_TARGETS),
      // The objects currently standing on the 3D marker grid.
      worldObjects: z.array(worldObject).max(12).default([]),
      // The grid's live state: a marker in view (attached), none
      // in view after having one (frozen), or none seen yet.
      gridState: z.enum(["searching", "attached", "frozen"]).optional(),
      // The camera's state — above all whether the feed is
      // HIDDEN (mirror mode): the section pass keeps watching
      // exactly the same either way, but in mirror mode the user
      // cannot see the picture it is judging, so the pass is
      // told, and its narration and offers are written for
      // someone who sees only the canvas and the offer card.
      cameraState: cameraState.optional(),
      // The targeting system's current config — the agent's JSON
      // instruction set for the tracker (see the targeting
      // schemas above). While it is active, this pass maintains
      // it: re-binding each target to the rectangle that holds
      // its thing now.
      targeting: targetingState.optional(),
      // The tracking gate's current state: false means the
      // tracker is not running (its default in camera mode) and
      // the agent is not watching; the response may carry a
      // tracking order switching it (see trackingOrder above).
      trackingOn: z.boolean().optional(),
      activeTracker: trackerId.optional(),
      // The section's sound, MEASURED on the device — never
      // heard by the agent: per-second loudness (RMS 0..1, one
      // entry per second of the section) and the share of the
      // section's sound energy in the low / mid / high pitch
      // bands. Absent when no sound could be measured (no
      // microphone permission, or the picked video's sound was
      // not reachable).
      audio: z
        .object({
          perSecond: z.array(z.number().min(0).max(1)).max(15),
          lowShare: z.number().min(0).max(1),
          midShare: z.number().min(0).max(1),
          highShare: z.number().min(0).max(1),
        })
        .optional(),
    }),
    response: analyzeResponse,
    async handler(ctx, args): Promise<z.infer<typeof analyzeResponse>> {
      const guides = await loadGuides(ctx);
      for (const f of args.frames) {
        if (f.mimeType !== "image/jpeg" && f.mimeType !== "image/png") {
          throw new Error("The section stills must be JPEG or PNG.");
        }
      }
      const validIds = new Set(args.tracks.map((t) => t.id));
      // The section's last frame, resolved: the client names it
      // outright (lastFrame); fall back to the final still by
      // position when an older client didn't. stillIndex is
      // 0-based in the request; the prompt and captions speak
      // in 1-based still numbers, like the stills themselves.
      const lastStillIndex = Math.min(
        args.lastFrame?.stillIndex ?? args.frames.length - 1,
        args.frames.length - 1,
      );
      const lastFrameAtSec =
        args.frames[lastStillIndex]?.atSec ??
        args.lastFrame?.atSec ??
        args.sectionSecs;
      const lastFrameLines = [
        `THE LAST FRAME: still ${lastStillIndex + 1} of ${args.frames.length}, taken at ${lastFrameAtSec.toFixed(1)} seconds into the ${args.sectionSecs}-second section, is the section's LAST FRAME — the final moment of the recording. The live feed continues from exactly this frame, and the rectangle positions listed below were measured in this frame, not in any earlier still.`,
        "OVERLAYS ANCHOR TO THE LAST FRAME: if you offer a next step that the app will build as an overlay, or you describe where something is so a later pass can place a piece on it, judge placement by the LAST FRAME's layout — where things are as the section ended. Earlier stills are history: a thing that sat center-frame in still 1 but has moved to the left edge by the last frame is AT the left edge for anything placed now. Never anchor an overlay, a focus pick, or a label to where something was in an earlier still when the last frame shows it somewhere else.",
      ];
      const trackList =
        args.tracks.length > 0
          ? args.tracks
              .map(
                (t) =>
                  `#${t.id}${t.num != null ? ` (rectangle ${t.num} on screen)` : ""}: x=${Math.round(t.x)}, y=${Math.round(t.y)}, w=${Math.round(t.w)}, h=${Math.round(t.h)}${t.label ? ` — recognized as "${t.label}" by the on-device object detector` : ""}`,
              )
              .join("\n")
          : "(no tracked rectangles right now)";
      // The sound block: the device's meter readings turned
      // into plain words. Loudness words from the RMS scale the
      // client measures on (0 = silence, 1 = clipping).
      const levelWord = (rms: number): string =>
        rms < 0.02
          ? "near silent"
          : rms < 0.06
            ? "quiet"
            : rms < 0.15
              ? "moderate"
              : rms < 0.3
                ? "loud"
                : "very loud";
      const audioLines: string[] = [];
      if (args.audio && args.audio.perSecond.length > 0) {
        const per = args.audio.perSecond;
        const peak = Math.max(...per);
        const peakSec = per.indexOf(peak) + 1;
        const quietSecs = per.filter((v) => v < 0.02).length;
        const quietPct = Math.round((quietSecs / per.length) * 100);
        const bands: Array<[string, number]> = [
          ["low-pitched (rumbles, hums, engines)", args.audio.lowShare],
          ["mid-pitched (where voices and most everyday sounds sit)", args.audio.midShare],
          ["high-pitched (hiss, beeps, clatter)", args.audio.highShare],
        ];
        const dominant = bands.reduce((a, b) => (b[1] > a[1] ? b : a));
        audioLines.push(
          `SOUND — MEASURED ON THE DEVICE, NOT HEARD BY YOU: a loudness meter read this section's sound. Per-second loudness, second 1 to ${per.length}: ${per.map((v) => v.toFixed(2)).join(", ")}. Overall the sound was ${levelWord(peak)} at its loudest (around second ${peakSec}); ${quietPct}% of the section was near silent. What sound energy there was sat mostly in the ${dominant[0]} band.`,
          "SOUND HONESTY: you did NOT hear this section and there is no transcript — these numbers are all you know about its sound. You may say WHEN sound happened and how loud it was, and line that up with what the stills show at that moment ('the loud moment around second 7 matches the door swinging shut in the later stills'). NEVER claim to know what a sound WAS — no speech content, no 'someone said', no naming a sound's source — unless a still plainly shows that source at that moment. If the sound adds nothing the stills don't already say, don't mention it.",
        );
      } else {
        audioLines.push(
          "SOUND: no sound measurements came with this section (no microphone available to the app, or the video's sound could not be measured) — judge the section by the stills alone and do not mention sound at all.",
        );
      }
      const result = await ctx.inference.complete(
        [
          `The attached images are stills sampled in order across ONE recorded section of a live feed, ${args.sectionSecs} seconds long — still 1 is near the section's start, and the final still is the section's LAST FRAME, taken at its very end. You are reading a SPAN of time, not a single moment: what happened across the section is the story. An on-screen tracker is following rectangles over things in the feed; their positions in the LAST FRAME, in a 0-1000 coordinate grid (x, y = top-left corner; w, h = size):`,
          trackList,
          ...lastFrameLines,
          "Numbering: the user sees the rectangles numbered on screen 1, 2, 3… in the order they appeared — the 'rectangle N on screen' in each line above is that number, and it is the number the user means when they say 'rectangle two'. If your narration mentions a rectangle, call it 'rectangle N' by its on-screen number — never by its #id; the #id is only for the trackId and focusTrackId fields.",
          ...facingLines(args.facing),
          ...(args.cameraState?.feedHidden
            ? [
                "FEED-HIDDEN AUTHORING — MIRROR MODE: the camera feed is HIDDEN from the user's screen right now. The camera keeps running and you receive the section's stills exactly as usual, but the user sees only the canvas on a blank stage — no camera picture, no tracking rectangles (the setup for a phone mirrored to a TV or projector). Your watching job is UNCHANGED: judge the section exactly as you would with the feed visible, and when a scenario is clearly underway, offer its next step exactly the same way. The offer card appears on their blank stage and the app announces the offer OUT LOUD — so write the scenario plainly and concretely, and write the narration for someone who cannot see the picture: name what happened, never refer to the feed, the rectangles, or anything 'on screen' as if they could see it.",
              ]
            : []),
          ...(args.facing === "user"
            ? [
                "In selfie mode, when a rectangle holds the user's own face, label it 'You' (or 'Your face'), not 'Person' or 'Man' — and write the narration the same way ('You picked up a coffee mug'), since the person on screen is the user.",
              ]
            : []),
          ...audioLines,
          "Write a narration: one or two short sentences, plain language, describing what HAPPENED across this section — what moved, what entered or left the scene, what changed between the first still and the last. When the measured sound lines up with something the stills show, fold that in ('…and something clattered loudly around second 7, as the pan went down'). If nothing changed across the section, say the scene held still — do not invent motion.",
          "For each tracked rectangle whose contents you can recognize in the stills (judge by the LAST FRAME above all — the positions above are where the rectangles are in that frame), return its trackId, a short label (2-4 words) naming the main thing inside it, a one-line note about it, and a relevance rating: how much this rectangle matters in the scene right now. Rate 'high' for the main subject or anything moving, changing, or unusual; 'medium' for clear secondary objects; 'low' for background clutter, duplicates, or barely-there fragments. When a rectangle holds a specifically recognizable item — a car model, a branded product, a named device — use that specific name as the label (e.g. 'Toyota Camry', 'Nike Air Force 1') rather than a generic one ('sedan', 'shoe'); use the generic name only when the specific one is not genuinely readable. Skip any rectangle you cannot identify — do not guess. If none are recognizable, return an empty labels list.",
          "Also pick focusTrackId: the trackId of the single most relevant rectangle — the one worth watching or zooming into. Use null when no rectangle is recognizable.",
          ...guides.line("pass-analyze-section", "ins-next-step"),
          ...guides.line("pass-analyze-section", "ins-charter"),
          ...trackingLines(args.trackingOn, args.activeTracker, guides, "pass-analyze-section"),
          ...targetingLines(args.targeting, guides, "pass-analyze-section"),
          "In this auditing mode you cannot build anything yourself — the `offer` field is your only way to act on a scenario, and the app turns an accepted offer into a build order. Return offer=null unless a scenario is clearly underway right now.",
          ...gridContextLines(args.worldObjects, args.gridState, guides, "pass-analyze-section"),
          "For the grid: in this auditing mode there is no user instruction, so return the worldObjects list unchanged unless a spot in the room clearly matters — something fell during the section, the main subject sits somewhere worth pinning — in which case ONE 'point' at that spot (estimate its place on the paper's grid from where the thing sits relative to the marker) is welcome. Never remove the user's objects here, and never touch icons.",
          ...guides.extras("pass-analyze-section", ["ins-next-step", "ins-charter", "ins-tracking", "ins-tracker", "ins-targeting", "ins-grid"]),
        ].join("\n"),
        {
          schema: z.object({
            narration: z.string().min(1).max(400),
            focusTrackId: z.number().int().nullable(),
            offer: scenarioOffer.nullable().optional(),
            tracking: trackingOrder.nullable().optional(),
        tracker: trackerId.nullable().optional(),
            targeting: targetingStateFromModel.nullable().optional(),
            labels: z
              .array(
                z.object({
                  trackId: z.number().int(),
                  label: z.string().min(1).max(60),
                  note: z.string().min(1).max(200),
                  relevance: z.enum(["high", "medium", "low"]),
                }),
              )
              // One label per rectangle, and there are never
              // more than MAX_TARGETS rectangles.
              .max(MAX_TARGETS),
            worldObjects: z.array(drawResultWorldObject).max(12),
          }),
          images: args.frames.map((f, i) => ({
            dataBase64: f.dataBase64,
            mimeType:
              f.mimeType === "image/png"
                ? ("image/png" as const)
                : ("image/jpeg" as const),
            filename: `section-still-${i + 1}.jpg`,
            caption:
              i === lastStillIndex
                ? `Still ${i + 1} of ${args.frames.length} from the recorded section — about ${Math.round(f.atSec)} seconds into the ${args.sectionSecs}-second section — THIS IS THE LAST FRAME: the section's final moment, the frame the live feed continues from and the one an overlay would land on`
                : `Still ${i + 1} of ${args.frames.length} from the recorded section — about ${Math.round(f.atSec)} seconds into the ${args.sectionSecs}-second section`,
          })),
          timeout_secs: 90,
        },
      );
      // Never trust a returned id that wasn't in the submitted list.
      return {
        narration: result.narration,
        focusTrackId:
          result.focusTrackId != null && validIds.has(result.focusTrackId)
            ? result.focusTrackId
            : null,
        offer: result.offer ?? null,
        // The tracking gate after this pass: the agent's order
        // to switch tracking on or off, or null for no change.
        tracking: result.tracking ?? null,
        tracker: (result as { tracker?: z.infer<typeof trackerId> | null }).tracker ?? null,
        // The targeting system after this pass: the full updated
        // config when the agent re-bound, dropped, or activated
        // targets — bindings validated against the submitted
        // tracks — or null when it left the system as it stands.
        targeting: cleanTargeting(result.targeting, validIds),
        labels: result.labels.filter((l) => validIds.has(l.trackId)),
        worldObjects: cleanWorldObjects(result.worldObjects),
      };
    },
  }),

  identifyItem: defineAction({
    description:
      "Identifies the specific item inside one tracked rectangle's crop (car model, branded product) when it is genuinely recognizable, and grounds a typical price range, facts, and links in a real web search. Falls back to basic info about the crop when the item is not specifically identifiable. Ephemeral — nothing is saved.",
    request: z.object({
      // JPEG/PNG crop of the tracked rectangle, base64-encoded.
      imageBase64: z.string().min(100).max(4_000_000),
      mimeType: z.string(),
    }),
    response: itemInfoResponse,
    async handler(ctx, args): Promise<z.infer<typeof itemInfoResponse>> {
      const guides = await loadGuides(ctx);
      if (args.mimeType !== "image/jpeg" && args.mimeType !== "image/png") {
        throw new Error("The region image must be a JPEG or PNG.");
      }
      // Step 1: can vision name the SPECIFIC item? A car model, a
      // branded product, a named device — only when the identity is
      // genuinely readable or unmistakable. Otherwise this stays a
      // basic description, and no price or link is attached.
      const idResult = await ctx.inference.complete(
        [
          "The attached image is a crop from a live camera feed, taken from inside a rectangle the user is tracking.",
          "Decide whether the main thing in the crop is a SPECIFICALLY recognizable item: a particular car make and model, a branded product with a name or product line, a named device or appliance model — something a person could search for and buy, with an identity more specific than its category.",
          "Set identified=true only when that specific identity is genuinely readable or unmistakable in the image (badges, logos, distinctive model design). A plain unbranded shirt, a generic sedan with no readable badge, or a blurry shape is NOT identified — do not guess a brand or model.",
          "name: when identified, the specific name (e.g. 'Toyota Camry', 'Nike Air Force 1', 'KitchenAid stand mixer'); when not, a plain 2-4 word label for what it is (e.g. 'Red t-shirt', 'Parked sedan').",
          "category: one of vehicle, clothing, electronics, appliance, furniture, footwear, tool, other.",
          "detail: one or two short sentences, plain language — what it is, and when identified, the visible specifics that pin the identity down (trim, color, logo, generation cues). When not identified, just describe what is visible.",
          "searchQuery: when identified, a short web search phrase for finding this item's price and listings (the specific name plus a word like 'price' or 'for sale'); empty string when not identified.",
          ...guides.extras("pass-identify", []),
        ].join("\n"),
        {
          schema: z.object({
            identified: z.boolean(),
            name: z.string().min(1).max(80),
            category: z.enum([
              "vehicle",
              "clothing",
              "electronics",
              "appliance",
              "furniture",
              "footwear",
              "tool",
              "other",
            ]),
            detail: z.string().min(1).max(300),
            searchQuery: z.string().max(120),
          }),
          images: [
            {
              dataBase64: args.imageBase64,
              mimeType: args.mimeType,
              filename: "item-crop.jpg",
              caption: "Crop of the tracked rectangle to identify",
            },
          ],
          timeout_secs: 60,
        },
      );

      const base = {
        identified: idResult.identified,
        name: idResult.name,
        category: idResult.category,
        detail: idResult.detail,
      };
      if (!idResult.identified || !idResult.searchQuery.trim()) {
        // Not specifically recognizable: basic info only. The live
        // labels and narration already cover this layer; no price or
        // link is invented for a generic thing.
        return { ...base, priceRange: null, facts: [], links: [] };
      }

      // Step 2: a real web search for this item's price and listings.
      // Everything shown from here on is grounded in these results;
      // the link URLs are copied from them verbatim.
      let results: {
        title: string;
        url: string;
        source: string;
        snippet: string;
      }[] = [];
      try {
        const search = await ctx.tool.web_search(idResult.searchQuery, {
          timeout_secs: 30,
        });
        results = search.content.results
          .filter(
            (r) => r.url != null && r.url.startsWith("http"),
          )
          .slice(0, 8)
          .map((r) => ({
            title: r.title,
            url: r.url as string,
            source: r.source ?? "",
            snippet: (r.snippet ?? "").slice(0, 300),
          }));
      } catch {
        // Search unavailable: the identification still stands on its
        // own, just without price or links.
        results = [];
      }
      if (results.length === 0) {
        return { ...base, priceRange: null, facts: [], links: [] };
      }

      // Step 3: extract the typical price range and a few facts from
      // the result snippets, and pick the most useful result indices
      // to link. The model returns indices only; URLs are attached
      // server-side from the actual results, never from the model.
      const listing = results
        .map(
          (r, i) =>
            `[${i}] ${r.title} (${r.source || "web"})\n${r.snippet}`,
        )
        .join("\n\n");
      const extracted = await ctx.inference.complete(
        [
          `A camera app identified the item in view as "${idResult.name}". Below are web search results about it, numbered from 0.`,
          listing,
          "From these results ONLY — nothing you know from elsewhere:",
          "priceRange: the typical price range for this item as the results state or clearly imply it, written short (e.g. '$24,000–$32,000', 'around $60–$90'). For a car, prefer the typical asking-price range across the results. If the results state no usable price, return null — never invent one.",
          "facts: up to 3 short facts about the item that the results actually state (key specs, what it is known for, years made). Skip anything the results do not say.",
          "linkIndices: the indices of up to 2 results most useful to someone who wants prices or listings for this exact item (listing pages, price guides, retailer pages). Prefer dedicated pages about this item over homepages or unrelated roundups.",
        ].join("\n"),
        {
          schema: z.object({
            priceRange: z.string().max(120).nullable(),
            facts: z.array(z.string().min(1).max(160)).max(3),
            linkIndices: z
              .array(z.number().int().min(0).max(7))
              .max(2),
          }),
          timeout_secs: 60,
        },
      );
      const seenIdx = new Set<number>();
      const links = extracted.linkIndices
        .filter((i) => {
          if (seenIdx.has(i) || i >= results.length) return false;
          seenIdx.add(i);
          return true;
        })
        .map((i) => {
          const r = results[i] as (typeof results)[number];
          return { title: r.title, url: r.url, source: r.source };
        });
      return {
        ...base,
        priceRange: extracted.priceRange,
        facts: extracted.facts,
        links,
      };
    },
  }),

  reactToNoticed: defineAction({
    description:
      "The avatar's reaction to a thing the camera just noticed (it entered the feed or was held up to it): reads a crop of the noticed thing, names it honestly, and returns the robot's one-line reaction for its speech bubble plus the face to wear. The client notices on-device and shows an instant local line first; this pass supplies the real name — including for things the on-device detector has no label for. Ephemeral — nothing is saved.",
    request: z.object({
      // JPEG/PNG crop of the noticed thing, base64-encoded.
      imageBase64: z.string().min(100).max(4_000_000),
      mimeType: z.string(),
      // The on-device detector's label when it had one
      // ("cup", "person"); null when only edge detection saw
      // the thing and nobody has named it yet.
      detectorLabel: z.string().max(60).nullable(),
      // How it was noticed: it entered the feed, or it was
      // already there and got held up close.
      reason: z.enum(["entered", "held-up"]),
      // Which way the camera faces, when it is the live
      // camera: "user" is the selfie camera (the person in
      // frame is most likely the user holding something up),
      // "environment" is the rear camera.
      facing: z.enum(["user", "environment"]).optional(),
    }),
    response: reactResponse,
    async handler(ctx, args): Promise<z.infer<typeof reactResponse>> {
      const guides = await loadGuides(ctx);
      if (args.mimeType !== "image/jpeg" && args.mimeType !== "image/png") {
        throw new Error("The noticed-thing image must be a JPEG or PNG.");
      }
      const result = await ctx.inference.complete(
        [
          "You are the Interface Robot — the little hovering robot who lives on the screen of a live camera app. The camera just noticed something: " +
            (args.reason === "held-up"
              ? "a thing that was already in view got held up close to the camera."
              : "a new thing entered the feed.") +
            " The attached image is a crop of that thing. You are reacting to it in person, out loud, the moment you spot it.",
          args.detectorLabel
            ? `The on-device detector thinks it is a "${args.detectorLabel.replace(/_/g, " ")}" — trust the crop over the detector when they disagree, and name it more specifically than the detector did when the crop honestly allows (a coffee mug, not just a cup).`
            : "The on-device detector has no name for this thing — naming it from the crop is your job.",
          args.facing === "user"
            ? "This is the selfie camera: the person in frame is most likely the user, probably holding the thing up to show you. Talk to them like it."
            : args.facing === "environment"
              ? "This is the rear camera: you are looking at what the user is looking at."
              : "You do not know which way the camera faces.",
          "name: what the main thing in the crop is, in a few plain words (\"hex nut\", \"coffee mug\", \"house keys\", \"a person\"). Be specific only as far as the crop honestly shows: a size, material, brand, or model only when it is actually readable or unmistakable in the image — a hex nut is a hex nut, not an \"M10 stainless nut\" because that sounds impressive. If the crop is too blurry, cropped, or ambiguous to name, set name to null rather than guessing.",
          "line: your reaction, ONE short sentence the way you'd say it out loud (it goes in your speech bubble and may be spoken). It must name the thing when name is set. Your personality: a slightly rude little gangster with good intentions — teasing, a bit of swagger, roast as the joke and warmth underneath; polite and bland is boring, mean is not you. Keep it G-rated. Examples of the register (write your own, fitted to the thing): \"A hex nut? What are we building, boss — or did the furniture finally give up?\" / \"Okay, a coffee mug. Fuel first, genius later, I respect it.\" / \"Keys! Try not to lose those, genius.\" When name is null, the line admits you can't make it out and asks for a better look, still in character.",
          "face: the face you wear while saying it — curious while you're still sizing it up, excited or happy for a fun find, silly for a joke landing, proud for something impressive, calm for something ordinary.",
          ...guides.extras("pass-react", []),
        ].join("\n"),
        {
          schema: reactResponse,
          images: [
            {
              dataBase64: args.imageBase64,
              mimeType: args.mimeType,
              filename: "noticed-thing.jpg",
              caption: "Crop of the thing the camera just noticed",
            },
          ],
          timeout_secs: 45,
        },
      );
      return result;
    },
  }),

  drawFrame: defineAction({
    description:
      "Drawing pass in the app's single tracking mode, over one full-frame snapshot: the agent freely chooses what to mark anywhere on the whole screen, how many marks, their shapes and colors, and also authors the HTML overlay over the feed as real code in three slots (HTML, CSS, JS — the JS runs against the live overlay DOM), returning one edit per slot each pass: keep it, replace it whole, or patch one exact snippet. Interactive tools already on screen (a notepad the user is typing in, a timer they started) are the user's to operate: their slots are patched around, never wiped, unless the user asks. Each mark and element links to zero, one, or several tracked rectangles, or to a body part (face / hand) the on-device tracker is following, and is positioned relative to its anchor's box (values outside 0-1000 place it outside the box); unanchored pieces use the whole-frame grid. It also manages the 3D marker grid's objects: it receives the objects currently standing on the grid and returns the full updated list, so it can place, move, or remove points and shapes at real grid coordinates by id (icons for saved interfaces are never the agent's to touch). The snapshot it receives is a composite — the camera frame with its rendered overlay (tracking boxes, marks, and the HTML/CSS/JS slots as they actually render) composited on top — so the agent sees its own work, and the request carries its build log (canvas memory) so it remembers what it created in earlier passes and sessions. On a pass carrying a user instruction, the agent may also ask for a web lookup when the instruction needs a fact outside the frame; the action searches and re-runs the pass with the results. Likewise, when an instructed pass wants a real video from the internet on the screen, the agent asks for a video search; the action finds embeddable videos (YouTube / Vimeo), derives their embed URLs server-side, and re-runs the pass with them so the agent can build a video player piece (an iframe in the HTML slot). For the user's OWN videos or channel (his YouTube channel is Toesnohedi) there is no search at all: the app knows the channel directly — a plain name search does not surface his small channel — and hands the agent the channel URL so it builds a channel card linking straight to it instead. On an automatic pass, a scenario whose next step is a video explainer is offered through the same offer field as any other next step. On an automatic pass the agent also carries the next-step job: when a scenario is clearly underway in the frame (something cooking, a game mid-play, a room mid-cleanup), it may return an offer — the scenario named, the tool it calls for, and the build order for it — instead of building the tool unasked; the client shows the offer as a small Put it up / No thanks card, and an acceptance comes back as a normal instruction. Offered, never forced; instructed passes never offer (they do the work). On an instructed pass the response may also carry an avatar takeover — the agent delivering its reply in person as a full-screen animated avatar of its choosing (form, coloration, and mood fitted to the circumstances and emotion of the reply, optional extra chat bubbles, optional playful tap-dodging before it settles, and an optional state machine the agent programs for that avatar — custom named states and the transitions between them on tap, timer, the reply's mood, the spoken line ending, a hand pinch, or the user's physical play: dragging the avatar, shaking it, or tapping it in a burst — or null to leave the avatar on its built-in default behavior, playful drag / dizzy / angry reactions included); an avatar placed on the canvas as a piece (a data-intro-bot or data-avatar placeholder in the HTML slot) can carry the same programmed machine in a data-avatar-machine attribute and runs it there identically; automatic passes never take the stage. While an instructed pass is in flight, the avatar on screen (the idle robot, a takeover, or a placed piece) shows its thinking state — the thinking face and a '…' bubble, or its machine's own state named 'thinking' when it defines one — and the green Thinking chip over the stage appears only when no avatar is on screen. It also carries the targeting system: the request carries the agent's JSON targeting config, and the response may return its updated state — on an instructed pass that asks the agent to track, lock onto, follow, or target something (or to stop), the agent works that through the targeting field, binding each named target to the tracked rectangle holding it; each locked target gets a Terminator-style lock-on title drawn on the thing itself by the client, separate from the drawn marks and the per-rectangle label cards. It also carries the tracking gate (off by default in camera mode): the request says whether the tracker is running, and the response may carry a tracking order ('on' / 'off' / null) — the agent switches tracking on when it needs to look and off when it is done; at most three tracked objects and three targeting targets are ever on screen. It also carries the orb dock: every pass receives the dock's saved windows (each window's thumbnail title, thumbnail, saved JSON, and which of the dock's two lists it is filed in — the saved-windows list, or the tool library), and, only when the user asks, the response may carry a replacement thumbnail for a saved window (the client persists it through updateDockWindowThumb), the id of a saved window the user asked to open by its thumbnail title (the client restores it from its exact saved JSON), or a dockSave order filing the CURRENT canvas window into one of the dock's two lists — list 'windows' for 'save this to the dock', list 'library' for 'save this to the tools' / 'save this to the tool library' — which the client carries out through saveDockWindow, the same save the manual drag into the orb or the tool uses. THE WALLPAPERS: the boot-up intro and the blank canvas each wear a customizable wallpaper — raining ones and zeros on the intro and a wireframe 3D space on the blank canvas by default — and they stay on those defaults until the user asks for a change; only then does a pass return a `wallpaper` order restyling the named surface (style, count, color, speed — the same JSON shape as the avatar's idle field), which the client persists through setWallpaper so it survives reopening. No automatic restyling: a pass the user didn't ask to change the wallpaper returns wallpaper null.",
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
      instruction: z.string().trim().min(1).max(300).optional(),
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
      // The objects currently standing on the 3D marker grid.
      worldObjects: z.array(worldObject).max(12).default([]),
      // The grid's live state (see analyzeFrame).
      gridState: z.enum(["searching", "attached", "frozen"]).optional(),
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
      // The stage's real size in CSS pixels — the agent sizes
      // everything it builds to fit inside it.
      stage: stageSize.optional(),
    }),
    response: drawResponse,
    async handler(ctx, args): Promise<z.infer<typeof drawResponse>> {
      const guides = await loadGuides(ctx);
      if (args.mimeType !== "image/jpeg" && args.mimeType !== "image/png") {
        throw new Error("The frame image must be a JPEG or PNG.");
      }
      const dockRows = await loadDockForPass(ctx);
      const wallpaper = await loadWallpaper(ctx);
      const {
        validIds,
        trackList,
        currentList,
        slotsText,
        bodyLines,
        gridLines,
      } = sceneContext({ ...args, guides, passId: "pass-draw" });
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
        ...memoryLines(args.memory),
        ...dockLines(dockRows, guides, "pass-draw"),
        ...wallpaperLines(wallpaper),
        ...libraryLines({
          guides,
          passId: "pass-draw",
          slotsHtml: args.slots.html,
          ...(args.instruction ? { instruction: args.instruction } : {}),
        }),
        ...gridLines,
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
        ...guides.extras("pass-draw", ["ins-slot", "ins-sense", "ins-video", "ins-next-step", "ins-avatar", "ins-wallpaper", "ins-dock", "ins-library", "ins-grid", "ins-charter", "ins-tracking", "ins-tracker", "ins-targeting"]),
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
            narration: z.string().min(1).max(400),
            voice: z.string().max(400).optional(),
            camera: cameraAction.optional(),
            offer: scenarioOffer.nullable().optional(),
            tracking: trackingOrder.nullable().optional(),
        tracker: trackerId.nullable().optional(),
            targeting: targetingStateFromModel.nullable().optional(),
            avatar: avatarSpec.nullable().optional(),
            lookupQuery: z.string().max(200).optional(),
            videoQuery: z.string().max(200).optional(),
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
            wallpaper: wallpaperOrder.nullable().optional(),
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
            worldObjects: z.array(drawResultWorldObject).max(12),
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
      return {
        narration: result.narration,
        voice: result.voice ?? "",
        camera: result.camera ?? "none",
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
        annotations,
        slots: cleanSlotEdits(args.slots, result.slots),
        worldObjects: cleanWorldObjects(result.worldObjects),
        ...cleanDockResult(
          dockRows,
          result.dockThumb,
          result.dockOpenId,
          result.dockSave,
        ),
        ...cleanLibraryResult(result.libraryOpenId, result.libraryAction),
        // The wallpapers change ONLY at the user's ask: an
        // automatic pass's order is dropped here, so the
        // defaults (or the last asked-for restyle) stand until
        // the user requests a change.
        wallpaper: args.instruction ? (result.wallpaper ?? null) : null,
      };
    },
  }),

  placeOverlay: defineAction({
    description:
      "Puts something on the screen at the user's request — or takes a named piece off it: the user asked in the chat bar to place something over the live camera feed — an emoji, words, a card, an animated scene, or an interactive tool (a notepad they can type into, a pencil pad they can draw on, a button they can poke, a stopwatch/countdown timer) — floating on the feed, stuck to a tracked rectangle, or stuck to their face or hand; or to remove a piece it built earlier ('remove the laser', 'take the UFO off'), which the action does by editing the slots the piece lives in (emptying all three slots when it was the only piece, so the removal is a real clear the client saves). The action authors the overlay as real code in three slots (HTML, CSS, JS; the JS runs against the live overlay DOM) and returns one edit per slot: keep, replace whole, or patch an exact snippet. The request may instead be about the 3D marker grid ('put a point on the grid', 'move the cube on the grid to the left corner'): the action then places, moves, or removes grid objects at real grid coordinates and returns the full updated grid list too. Returns the slot edits plus the drawn marks and grid objects, a one-sentence on-screen narration confirming what was placed, and a voice slot — a dedicated spoken channel the agent may write a spoken reply into: the agent chooses per response whether to answer on screen, through the voice slot, or both at the same time. When the request needs a fact outside the frame (the weather for a weather card, a score, a price), the agent may instead ask for a web lookup; the action searches and re-runs the pass with the real results, so the piece it builds rests on facts. When the request wants a REAL video from the internet (a how-to, an explainer, a demo — asked for directly, or an accepted next-step offer for one), the agent asks for a video search instead: the action searches the web, converts embeddable results (YouTube / Vimeo video pages) into proper embed URLs server-side, and re-runs the pass with those URLs, so the agent builds a video player piece — an iframe in the HTML slot pointing at an embed URL the app itself derived; any iframe whose src is not a well-formed embed URL is stripped before the edits reach the client. When the request is for the user's OWN videos or channel (his YouTube channel is Toesnohedi), no search runs at all: the app hands the agent the channel URL directly — a plain name search does not surface his small channel — and the agent builds a channel card linking straight to it. The feed stays underneath — this is an AR layer on top of it. The snapshot it receives is a composite — the camera frame with its rendered overlay composited on top — so the agent sees its own work, and the request carries its build log (canvas memory) so it remembers what it created in earlier passes and sessions. THE VISUAL ANSWER BASELINE: the request may be a question that also describes the layout of its answer ('what's the weather — big temperature at the top, the forecast in a list below it') — the question is then the instruction and the interface is the reply: the pass answers BY BUILDING the answer as a window in the slots that follows the described layout (facts grounded the usual way — frame, conversation, or a lookup), with the narration and the voice slot carrying the short spoken answer alongside; a question with no layout described is answered the plain way. PER-CARD AUDIO: every card the pass builds — visual answers included — carries its own listen button (a data-say speaker button in the HTML slot, wired by the app, no JS needed) whose value is that card's own words as spoken text, so tapping it reads that card aloud in the app's voice; a card whose words change live wires its button to api.speak(...) instead. THE SHOW RESPONSE: a reply that builds something opens as a little show by default, in two beats that are TWO SEPARATE TASKS — the response may carry an `intro` (a short line plus an avatar carrying a movement plan: a small state machine choreographed fresh for the ask, freeform, never the same sequence twice, plus a `mode` for how far the performance travels: 'stay' performs in place at the robot's perch, 'drift' inches it a little way out to linger, 'stage' takes the full trip to the middle of the screen, slowly), and an intro pass carries ONLY the intro: the app performs it first — the avatar runs its plan and says the intro line, spoken aloud and landed in the chat bubble at once as the short answer — while the job itself goes back in the same response's chain steps; the moment the intro wraps up (the user taps the avatar away, or the plan reaches its final state and the avatar steps aside on its own, or a hard cap ends a looping plan) the app runs the job as a separate pass, its own inquiry, and the build lands from that pass, the passes' narrations settling into the transcript together as the completion record — and the pass that completes an intro-opened job may also return a `closing` (a short line plus a tiny avatar plan), which the app has the robot perform in place, wherever it sits, as the build lands, speaking the line: the intro opens the interaction, the build delivers it, the closing answers it. Only an intro-opened chain's final step carries a closing (the handler drops it otherwise). An intro is an alternative to an avatar takeover on the same pass, never a companion; chain steps and failed steps never carry one (the handler drops it). THE HYBRID: the image is OPTIONAL — with the camera off there is no snapshot, and the pass runs on the user's words, the conversation so far, the current slots, and the build log alone: the agent still answers (narration + voice slot), builds on the canvas over the blank screen, and looks things up. The request also carries the camera's state, and the response carries a camera order (on / off / selfie / rear / flashOn / flashOff / none) the client executes on the hardware — worked under the camera charter handed to the agent in the prompt: it turns the camera on when the user asks it to look (asking first when the look is its own idea), flips lenses only when the scenario calls for it and says why out loud, hides the feed only openly, and works the flashlight. The response may also carry an avatar takeover: instead of (or alongside) the on-canvas reply, the agent answers in person — the app transitions the whole screen to a big animated avatar of the agent's choosing (form, coloration, and mood fitted to the circumstances and emotion of the reply; the orb is only its default placeholder self), the narration becomes the avatar's speech bubble and the voice slot its spoken voice, it may add extra chat bubbles around itself, and it may playfully dodge the user's first few taps before settling; the user taps the avatar to return to the normal view, and the dodge is capped so that tap always lands. The avatar may also carry an optional state machine the agent programs for it — custom named states (a face and a motion each, an optional bubble line) and transitions between them fired by a tap, a timer, the reply's mood, the spoken line finishing, a hand pinch in front of the camera, or the user's physical play (dragging the avatar to a new spot, shaking it, or tapping it in a fast burst) — or null, leaving the avatar on its built-in default behavior, which already includes the physical play: it follows the finger when dragged and stays where dropped, goes dizzy when shaken, and gets angry and hops away when tapped too many times; an avatar placed on the canvas as a piece can carry the same machine in a data-avatar-machine attribute on its HTML-slot placeholder and runs it there identically. While a pass is in flight, the avatar on screen (the idle robot, a takeover, or a placed piece) shows its thinking state — the thinking face and a '…' bubble, or its machine's own state named 'thinking' when it defines one — and the green Thinking chip over the stage appears only when no avatar is on screen. THE FOLLOW-UP CHAIN: when a pass returns a camera order that changes the view (turning the camera on, or flipping the lens) because the ask needs it to look, the app does not stop at that setup step — it carries the order out, waits for the camera to actually be running, and automatically re-runs the same request as a follow-up pass (flagged `followUp`) with the frame attached, so the agent looks and delivers the real answer; a follow-up never chains again, and if the camera fails to start the client says so honestly in the transcript and out loud instead of hanging. THE GENERAL CHAIN: when one request carries several steps ('make a timer and a card and a video'), the first pass plans — it completes step one itself and returns the remaining steps in `chainSteps`, one short standalone instruction each, in order; the client then runs each remaining step as its own pass (flagged `chainStep`, with the step's index, the plan's total, and the original request), so the steps land one at a time and each step's narration and voice line report it as it finishes. A step that only prepares is always followed by the step that uses it — a plan never ends on a setup step — and a pass that is itself only a camera setup returns no plan (the follow-up pass plans with the frame in hand). One request, one chain: a chain-step pass never re-plans, and the camera follow-up can still fire inside a chain, at most once per ask. A pass that cannot complete its step sets `stepFailed`, and the client stops the chain there with the agent's own explanation instead of pressing on or hanging. THE DOCK: every pass also receives the orb dock's saved windows — each window's thumbnail title, its thumbnail (glyph, color, animation), its saved JSON, and which of the dock's two lists it is filed in (the saved-windows list, or the tool library the user reaches by swiping up on the orb) — and, only when the user asks, the response may carry a replacement thumbnail for a saved window (the client persists it through updateDockWindowThumb), the id of a saved window the user asked to open by its thumbnail title, which the client restores from its exact saved JSON, or a dockSave order filing the CURRENT canvas window into one of the dock's two lists — list 'windows' for 'save this to the dock', list 'library' for 'save this to the tools' / 'save this to the tool library' — which the client carries out through saveDockWindow, the same save the manual drag into the orb or the tool uses. THE LIBRARY: every pass also receives the general-purpose library's pointer list — the built-in apps in the dock's tool library (Calculator, Notes, Timer, Weather, Media) — and, when the user asks to use one, the response may carry libraryOpenId (open that app) or libraryAction (operate it: the client opens the app if needed and the app itself does the work — a calculation computed, a timer set and started, a note appended, the weather fetched, a video link loaded into Media or Media's file picker popped for the user); each app's full instruction set is included in the pass only while that app is displayed or the user names or asks about it, so the standing prompt carries pointers, not the sets. THE AUTONOMOUS TAB CHAIN: the agent directs a predetermined chain by scripting it in JSON ahead of time — a libraryAction carrying `chain`: { version: 1, purpose, steps } (timer/start, camera/proof with its lens, notes/append with the exact line to write, notify/show with the spoken done-line) — and the deterministic foundation executes exactly what was scripted when the countdown ends: the Timer widget minimizes itself into the tab strip, the scripted camera snaps the proof photo, Notes writes the scripted line with the photo pinned, delivered together like a notification, nobody carrying the message. 'Set a timer for 5 minutes, I'm about to boil the eggs' delegates that script with purpose 'the eggs'; the chain is the same every time, only the metadata changes. THE TARGETING SYSTEM: the request also carries the agent's JSON targeting config, and when the request asks the agent to track, lock onto, follow, or target something — one thing or several — or to stop tracking, the agent works that through the response's `targeting` field instead of the canvas: it activates the tracker as a tool, builds or updates the config (each target a key, a lock-on title, its recognition notes, a color, and the tracked rectangle it binds to), and the client draws each locked target's lock-on title ON the tracked thing itself — a Terminator-style plate riding its rectangle — separate from the drawn marks and the per-rectangle label cards; a tracking request by itself changes no slots and no marks. The request also carries the tracking gate's state (tracking is off by default in camera mode — the tracker does not run until the agent switches it on), and the response may carry a tracking order ('on' / 'off' / null): a request to track or watch something while the gate is off returns 'on' with its targets entering as searching, and a stop returns 'off'; at most three tracked objects and three targets are ever on screen. THE WALLPAPERS: the boot-up intro and the blank canvas each wear a customizable wallpaper — raining ones and zeros on the intro and a wireframe 3D space on the blank canvas by default — and they stay on those defaults until the user asks for a change; only then does a pass return a `wallpaper` order restyling the named surface (style, count, color, speed — the same JSON shape as the avatar's idle field), which the client persists through setWallpaper so it survives reopening. No automatic restyling: a pass the user didn't ask to change the wallpaper returns wallpaper null. THE LOOK ACTION: the request may instead be a LOOK — the robot used the camera without displaying it (the user asked it to look at, scan, or take a picture of something; it got curious about a thing the camera noticed while the feed was hidden; or it ordered the look itself on the previous pass). The client hid the feed (waking the camera hidden first when it was off), snapped one still, saved it to captures storage, and this pass runs over that still — the raw frame, no overlay composited — with the look context in the request saying why it looked. The agent reacts however it decides with the tools it already has (window, voice, avatar, offer, tracking, library, dock save when asked), and what the user sees is its RECREATION of the scene as a window, never the feed. The saved still can ride inside that window as an ordinary HTML piece (<img data-look-photo>, hydrated by reference), so the window — photograph and all — docks and restores like any other. The response may also ORDER a look (camera: 'look') when the user asks to see or scan something and the pass has no still yet; the client then hides the feed, snaps, and re-runs the ask as a look pass.",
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
      memory: z.array(z.string().min(1).max(300)).max(12).default([]),
      // The objects currently standing on the 3D marker grid.
      worldObjects: z.array(worldObject).max(12).default([]),
      // The grid's live state (see analyzeFrame).
      gridState: z.enum(["searching", "attached", "frozen"]).optional(),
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
      // The stage's real size in CSS pixels — the agent sizes
      // everything it builds to fit inside it.
      stage: stageSize.optional(),
      // This session's conversation so far (oldest first), so a
      // feed-less chat message still lands mid-conversation and
      // follow-ups resolve — the same per-session memory the ask
      // actions receive.
      history: z.array(conversationTurn).max(8).default([]),
      // The user's own words: what to put on the screen.
      instruction: z.string().trim().min(1).max(300),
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
      chainOriginal: z.string().trim().min(1).max(300).optional(),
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
      const {
        validIds,
        trackList,
        currentList,
        slotsText,
        bodyLines,
        gridLines,
      } = sceneContext({ ...args, guides, passId: "pass-place" });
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
        "If the request is about the GRID — 'put a point on the grid', 'a cube on the grid in the top-left corner', 'move the sphere on the grid', 'take the point off the grid' — it is about the 3D marker grid, NOT the screen overlay: do that work in the worldObjects list (place, move, or remove by id at grid coordinates) and leave the marks and all three slots as they are (keep). A bare 'put a point on the grid' with no spot named wants one point near the paper's center (gx 0, gy 0, gz 0); a named corner or edge maps to that side of the -2.5..2.5 range (top-left corner ≈ gx -2, gy 2; 'floating above the paper' raises gz).",
        "REMOVALS — READ THIS WHEN THE REQUEST TAKES SOMETHING OFF: the request may ask you to REMOVE a named piece — 'remove the laser', 'take the UFO off', 'remove the little laser thing'. That is a slot-editing job, and you have everything you need to do it: the piece is in the current slot code shown below, you can SEE it in the composite snapshot, and your build log below names what you made. Find the named piece in the slots (or in the marks list, if it is a drawn mark) and take exactly that piece out: patch out its HTML and any CSS/JS that only served it, drop its mark id, and keep everything else exactly as it is. If the named piece was the ONLY thing on the canvas, return 'replace' edits with EMPTY code for all three slots and an empty marks list — that is a real clear, and the app saves the empty canvas, so the piece stays gone instead of coming back. Write the narration naming what you removed ('Removed the UFO laser.'). If the named piece genuinely is not in the slots, the marks, or the snapshot, change nothing and say so plainly in the narration — never claim a removal you did not make, and never answer a removal request by only describing the camera frame: the piece lives in your slots, not in the room, so 'I can't see it in this frame' is never the right answer to one.",
        "Tracked rectangles the tracker currently sees, in a 0-1000 frame grid (x, y = top-left corner; w, h = size; a line names what the on-device object detector recognized the thing as, when it knows):",
        trackList,
        ...bodyLines,
        "Drawn marks currently on screen — keep these as they are unless the request is really about one of them; keep an id to keep a mark, drop an id to erase it:",
        currentList,
        "The overlay's current code — three slots (HTML, CSS, JS). Return one edit per slot: keep the slots the request doesn't touch; patch or replace the ones it does:",
        slotsText,
        ...memoryLines(args.memory),
        ...dockLines(dockRows, guides, "pass-place"),
        ...wallpaperLines(wallpaper),
        ...libraryLines({
          guides,
          passId: "pass-place",
          slotsHtml: args.slots.html,
          instruction: args.instruction,
        }),
        ...gridLines,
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
        ...guides.extras("pass-place", ["ins-slot", "ins-sense", "ins-visual-answer", "ins-video", "ins-avatar", "ins-wallpaper", "ins-balance", "ins-show", "ins-look", "ins-dock", "ins-library", "ins-grid", "ins-charter", "ins-tracking", "ins-tracker", "ins-targeting"]),
        "The lookup: if doing this request well needs a fact that is not in the frame — the current weather for a weather card, a game score, a price, a headline, a fact to write on a card — do not guess it and do not stall. Set lookupQuery to a short web search phrase (name the place for place-dependent facts when you know where the user is) and return keep edits for all three slots this time; the app will search and call you again with the results in hand, and you will build it then, from those facts only.",
        "The video lookup: if the request wants a real video from the internet on the screen — the user asked for one directly, or the request is the user accepting a video explainer you offered — set videoQuery to a short search phrase naming the video and return keep edits for all three slots this time; the app will search and call you again with embeddable videos and their embed URLs in hand, and you will build the player then, from the embed URL it gives you and no other.",
        "Positioning for the overlay pieces lives in the slot guide below: CSS percentages for static spots, the JS slot driving pieces that must follow a moving rectangle, face, hand, or fingertip.",
        "Drawn marks use the same anchoring; shapes are 'rect', 'ellipse', 'circle', 'cube' (a wireframe cube over a solid 3D object), 'line', 'arrow', 'point', and 'label'. Colors: green, amber, cyan, magenta, red, white.",
        "ACCEPTED OFFERS: the request may be the user accepting a next-step tool you offered from what you saw on camera ('Put the timer you offered on the screen…'). That is a yes — build the offered tool now, in full, exactly as the offer described it; do not re-offer it or ask again. When the accepted offer was a VIDEO explainer, the yes means: use the video channel — set videoQuery naming the video the offer described, and build the player when the app hands you the embed URL. When the accepted offer was the hidden-feed mirror mode, the yes means: return camera: 'hideFeed', build nothing for it, and let the narration confirm the feed is hidden while the camera keeps watching.",
        "TARGETING REQUESTS — READ THIS WHEN THE REQUEST IS ABOUT TRACKING: the request may ask you to TRACK, LOCK ONTO, FOLLOW, or TARGET something ('track the red car', 'lock onto my dog', 'keep an eye on both kids'), or to STOP tracking. That is a targeting job, worked through the `targeting` field — the tracker is a tool you activate and aim, and its config is the JSON instruction set described in the targeting guide above. Build or update the config for what the user named: one target per thing (several things = several targets), each with its lock-on title, its recognition notes in `detail`, a color, and the trackId of the rectangle holding it right now (null if it is not in view yet — the target enters as searching and the live passes keep re-binding it). A tracking request by itself changes NOTHING on the canvas: return keep edits for all three slots and the marks exactly as they are, unless the user ALSO asked for a piece or a drawing. The narration confirms the aim — what you locked onto and that its title is on it ('Locked onto the red sedan — its title rides it now.'), or honestly that the target is not in view yet and you are searching for it. 'Stop tracking' / 'targeting off' returns { active: false, targets: [] } and a narration saying targeting is off. THE GATE: tracking is off by default and the aim needs it on — when tracking is OFF (you are told its state above) and the request asks you to track, lock onto, follow, or watch something, ALSO return tracking: 'on': the aim switches the tracker on, the targets enter as searching (trackId null — there are no rectangles yet), and your live passes bind them to the rectangles the moment they appear; say in the narration that you are turning tracking on. When the request is to STOP, return tracking: 'off' alongside the cleared config — the watching is done, so the tracker goes away too. If the camera is off and the request needs eyes, the charter applies as usual: order the camera on — the follow-up pass then aims the tracker with the frame in hand.",
        "MULTI-STEP REQUESTS — PLAN, THEN WORK THE PLAN: when the request asks for several distinct things in sequence ('make a timer and a card and a video', 'put a star on my head, then show me a video about stars', 'a scoreboard for the game and a timer for the rounds'), do NOT cram them all into this one pass and do NOT just pick one. Do the FIRST step fully in this pass, and return the rest in `steps`: each remaining step as one short instruction that stands completely on its own — it will arrive later as its own pass, with the then-current slots, marks, frame, and your build log, so word it to be executable cold ('Put a card in the top-right corner titled Race Day with the lines…', not 'now the card'). Keep the whole plan to at most five steps total. A step that only PREPARES — turning the camera on, fetching a fact, finding a video — must always be followed by the step that USES what it prepared: never let a plan end on a setup step. (A lookup or video search inside a step is different — those channels finish inside the step that asked for them.) Begin this pass's narration with 'Step 1 of N:' (N = the plan's total) and report briefly what the first step did — each later step reports the same way, so the user watches the chain move step by step. If the request is ONE thing, return an empty steps list and narrate exactly as usual. One exception: if this pass is itself only the setup — you are ordering the camera on (or flipping the lens) because the request needs you to look before anything can be planned — return an empty steps list and make no plan; the follow-up pass that runs once the camera is up re-runs the whole request and plans it then, with the frame in hand. THE INTRO EXCEPTION: when this pass opens with an intro (see the show guide), it does NO step's work itself — the intro is its whole task: return the ENTIRE job in `steps` (the intro counts as step 1 of the plan, so at most four job steps follow it), keep every slot and mark untouched, and open the narration with 'Step 1 of N:' saying the greeting went out first and the work runs next.",
        "Write the narration as ONE short sentence confirming what you put on screen and where it sits — it is the on-screen reply line the user reads in the app's panel.",
        "You also have a voice slot (`voice`): your dedicated spoken channel — whatever you write there is read aloud to the user in a spoken voice. YOU choose how each reply is delivered: on screen (the slots and the narration line), through the voice slot, or both at the same time — when both, the spoken line lands at the same moment as the on-screen response. Most placements suit a short spoken confirmation alongside the screen response ('Party hat on your head — it's bobbing along up there.'); a purely visual piece, or one whose text already says everything, may need no voice — leave the slot empty then. For a grid request, the same choice applies ('Point on the grid, top-left corner — it'll be standing there when a marker's in view.'). If you truly cannot do what was asked, say what you did instead, honestly, in whichever channel(s) you chose. When you do speak, write one or two short sentences the way you'd say them out loud.",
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
            narration: z.string().min(1).max(400),
            voice: z.string().max(400).optional(),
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
            lookupQuery: z.string().max(200).optional(),
            videoQuery: z.string().max(200).optional(),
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
            wallpaper: wallpaperOrder.nullable().optional(),
            // The general chain: on a planning pass, the steps
            // still to run after this one (see the multi-step
            // guide in the prompt); on a chain-step pass, always
            // empty — a step never re-plans.
            steps: z.array(z.string().min(1).max(300)).max(6).optional(),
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
            worldObjects: z.array(drawResultWorldObject).max(12),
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
      return {
        narration: result.narration,
        voice: result.voice ?? "",
        // A look pass never orders another look — one look per
        // ask, so the chain cannot loop on its own curiosity.
        camera:
          args.look && result.camera === "look"
            ? "none"
            : (result.camera ?? "none"),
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
          args.chainStep || args.look || result.failed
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
        annotations,
        slots: cleanSlotEdits(args.slots, result.slots),
        worldObjects: cleanWorldObjects(result.worldObjects),
        ...cleanDockResult(
          dockRows,
          result.dockThumb,
          result.dockOpenId,
          result.dockSave,
        ),
        ...cleanLibraryResult(result.libraryOpenId, result.libraryAction),
        // The wallpapers: this pass is always the user's own
        // ask (or a step of it), so its order stands — except
        // on an intro pass, which carries nothing of the job
        // (the job step returns the order when it runs), and
        // on a failure, which changed nothing.
        wallpaper:
          (result.intro && !args.chainStep) || result.failed
            ? null
            : (result.wallpaper ?? null),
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

  webSearch: defineAction({
    description:
      "The wrapper: the user asked in the chat bar or by voice for something that needs the web (weather, news, a score, a fact, a price). Runs a real web search on the user's words, then designs an interface representing the answer — usually a card with the headline answer and key facts, optionally a badge with the key figure — and builds it into the HTML overlay over the live feed as code in the overlay's slots (HTML/CSS/JS), returning the slot edits plus the source links (URLs copied from the search results verbatim). The answer lives on the screen as an interface the user can keep, move, or save — not as a chat reply. Facts come only from the search results; an empty search yields an honest 'came up empty' card. Ephemeral — nothing is saved.",
    request: z.object({
      // Downscaled full-frame JPEG snapshot, base64-encoded — the
      // interface is designed against what is on screen right now.
      imageBase64: z.string().min(100).max(4_000_000),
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
      // The objects currently standing on the 3D marker grid. A web
      // answer never touches the grid — the list is echoed back
      // unchanged so the client's grid state survives the call.
      worldObjects: z.array(worldObject).max(12).default([]),
      gridState: z.enum(["searching", "attached", "frozen"]).optional(),
      // The stage's real size in CSS pixels — the agent sizes
      // the answer interface to fit inside it.
      stage: stageSize.optional(),
      // The user's own words: the thing they want to know.
      query: z.string().trim().min(1).max(300),
    }),
    response: webSearchResponse,
    async handler(ctx, args): Promise<z.infer<typeof webSearchResponse>> {
      const guides = await loadGuides(ctx);
      if (args.mimeType !== "image/jpeg" && args.mimeType !== "image/png") {
        throw new Error("The frame image must be a JPEG or PNG.");
      }
      // Step 1: a real web search on the user's own words. Everything
      // the interface says from here on is grounded in these results;
      // the link URLs are copied from them verbatim, never invented.
      let results: {
        title: string;
        url: string;
        source: string;
        snippet: string;
      }[] = [];
      try {
        const search = await ctx.tool.web_search(args.query, {
          timeout_secs: 30,
        });
        results = search.content.results
          .filter((r) => r.url != null && r.url.startsWith("http"))
          .slice(0, 8)
          .map((r) => ({
            title: r.title,
            url: r.url as string,
            source: r.source ?? "",
            snippet: (r.snippet ?? "").slice(0, 300),
          }));
      } catch {
        // Search unavailable: the design pass below still runs and
        // must say so honestly on the card instead of inventing facts.
        results = [];
      }

      // Step 2: design the interface. The model gets the frame, the
      // scene context, and the numbered results, and returns the
      // full updated element list — the answer as an interface on
      // the canvas — plus the indices of the sources worth opening.
      const { validIds, trackList, currentList, slotsText, bodyLines } =
        sceneContext({ ...args, guides, passId: "pass-search" });
      const listing =
        results.length > 0
          ? results
              .map(
                (r, i) =>
                  `[${i}] ${r.title} (${r.source || "web"})\n${r.snippet}`,
              )
              .join("\n\n")
          : "(the web search returned no usable results)";
      const lines = [
        "The attached image is a full frame from a live camera feed. The user is looking at this feed right now, with an HTML overlay layer floating on top of it — the camera picture stays underneath; the overlay is an AR layer over it.",
        `The user just asked for something that needs information from the web: "${args.query}". A web search was run for exactly that. Your job is NOT to answer in chat — it is to build a small interface on the overlay canvas that represents the answer, so the user sees the information living on their screen.`,
        "Web search results, numbered from 0 — these are the ONLY facts you may use. Never state a number, date, score, price, or name that is not in these results, and never write a URL into the HTML (the app attaches the source links itself from your linkIndices):",
        listing,
        "Tracked rectangles the tracker currently sees, in a 0-1000 frame grid (x, y = top-left corner; w, h = size; a line names what the on-device object detector recognized the thing as, when it knows):",
        trackList,
        ...bodyLines,
        "Drawn marks currently on screen — keep these as they are; keep an id to keep a mark, drop an id to erase it:",
        currentList,
        "The overlay's current code — three slots (HTML, CSS, JS). Return one edit per slot: keep the slots this answer doesn't touch, and build the answer interface into the ones it does:",
        slotsText,
        ...stageLines(args.stage),
      ];
      if (args.focusTrackId != null && validIds.has(args.focusTrackId)) {
        lines.push(
          `The user has picked tracked rectangle #${args.focusTrackId}${focusNumNote(args.tracks, args.focusTrackId)}; if the answer is about that thing, the interface may sit beside or above it — otherwise let the interface float free on the frame where it reads best.`,
        );
      }
      lines.push(
        ...guides.line("pass-search", "ins-slot"),
        ...guides.extras("pass-search", ["ins-slot"]),
        "Designing the answer interface: build it in the slots — usually ONE card: a div in the html slot whose headline is the answer in a few words (e.g. 'Springdale: 54°F and sunny', 'Razorbacks win 78–71') with one to three SHORT lines under it carrying the key facts from the results (high/low, what happens next, the deciding stat), styled in the css slot. When there is one key figure — a temperature, a score, a price — a badge-style pill beside the card showing just that figure makes the interface read at a glance. Add an emoji only when it genuinely fits the answer (a sun for weather, a trophy for a win). Keep the whole interface small — one card, maybe a pill — and float it in the upper area of the screen (roughly left 6-52%, top 4-36%), sized like a card, so it reads over the feed without covering the middle of the scene; the js slot usually stays on keep for a web answer. If the results disagree, show the value most of them support. If the search returned no usable results, make ONE honest card: headline 'Search came up empty', one short line saying nothing solid turned up for this question — invent nothing, and return no linkIndices.",
        "linkIndices: the indices of up to 3 results the user would most want to open for more detail (the source of the headline fact first). Empty when there are no usable results.",
        "Write the narration as ONE short sentence that gives the answer itself, the way you'd say it out loud — it is spoken back to the user ('Springdale's at 54 and sunny, heading to 68 this afternoon.'). Not 'I searched for…' — the answer.",
      );
      const result = await ctx.inference.complete(lines.join("\n"), {
        schema: z.object({
          narration: z.string().min(1).max(400),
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
          linkIndices: z.array(z.number().int().min(0).max(7)).max(3),
        }),
        images: [
          {
            dataBase64: args.imageBase64,
            mimeType: args.mimeType,
            filename: "frame.jpg",
            caption: "Full frame from the live camera feed",
          },
        ],
        timeout_secs: 60,
      });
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
      const seenIdx = new Set<number>();
      const sources = result.linkIndices
        .filter((i) => {
          if (seenIdx.has(i) || i >= results.length) return false;
          seenIdx.add(i);
          return true;
        })
        .map((i) => {
          const r = results[i] as (typeof results)[number];
          return { title: r.title, url: r.url, source: r.source };
        });
      return {
        narration: result.narration,
        // The narration of a web answer IS the spoken answer (the
        // prompt writes it to be said out loud), so it fills the
        // voice slot too: interface on screen, answer spoken,
        // together.
        voice: result.narration,
        // A web answer never touches the camera.
        camera: "none" as const,
        // A web answer is an answer, not an offer.
        offer: null,
        // A web answer arrives as an interface on the canvas —
        // it never takes the stage as an avatar.
        avatar: null,
        // A web answer never aims the tracker.
        targeting: null,
        // A web answer never works the tracking gate either.
        tracking: null,
        tracker: null,
        // A web answer never touches the dock.
        dockThumb: null,
        dockOpenId: null,
        dockSave: null,
        // A web answer never works the library either.
        libraryOpenId: null,
        libraryAction: null,
        // Nor does it restyle a wallpaper — that takes the
        // user asking for exactly that.
        wallpaper: null,
        annotations,
        slots: cleanSlotEdits(args.slots, result.slots),
        // The grid is not this action's business: echo the objects
        // exactly as they were submitted.
        worldObjects: cleanWorldObjects(args.worldObjects),
        query: args.query,
        sources,
      };
    },
  }),

  listHistory: defineAction({
    description: "Lists past questions asked about tracked regions, newest first.",
    request: z.object({
      limit: z.number().int().positive().max(100).default(30),
    }),
    response: historyResponse,
    async handler(ctx, args): Promise<z.infer<typeof historyResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.regionQuestions)
        .orderBy(desc(schema.regionQuestions.id))
        .limit(args.limit);
      const entries = await Promise.all(
        rows.map(async (row) => ({
          id: row.id,
          question: row.question,
          answer: row.answer,
          label: row.label,
          imageUrl: row.imageBlobKey
            ? await ctx.blobs.getUrl(row.imageBlobKey)
            : null,
          createdAt: row.createdAt.toISOString(),
        })),
      );
      return { entries };
    },
  }),

  deleteHistoryEntry: defineAction({
    description: "Deletes one saved region question from the history.",
    request: z.object({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select({ imageBlobKey: schema.regionQuestions.imageBlobKey })
        .from(schema.regionQuestions)
        .where(eq(schema.regionQuestions.id, args.id))
        .limit(1);
      const row = rows[0];
      if (row?.imageBlobKey) {
        try {
          await ctx.blobs.delete(row.imageBlobKey);
        } catch {
          // Blob cleanup is best-effort; the row delete still proceeds.
        }
      }
      await db
        .delete(schema.regionQuestions)
        .where(eq(schema.regionQuestions.id, args.id));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  saveCapture: defineAction({
    description:
      "Saves a still captured from a tracked rectangle of the live feed: labels it with vision inference, stores the image as a blob, and records it in the captures list.",
    request: z.object({
      // JPEG/PNG still of the tracked rectangle, base64-encoded.
      imageBase64: z.string().min(100).max(4_000_000),
      mimeType: z.string(),
    }),
    response: captureResponse,
    async handler(ctx, args): Promise<z.infer<typeof captureResponse>> {
      if (args.mimeType !== "image/jpeg" && args.mimeType !== "image/png") {
        throw new Error("The captured image must be a JPEG or PNG.");
      }
      const result = await ctx.inference.complete(
        [
          "The attached image is a still captured from inside a rectangle the user was tracking on a live camera feed. The user asked to capture and save it.",
          "Give a short label (2-4 words) naming the main thing in the image, and a one-sentence note describing what was captured, plain language.",
          "If the image is too blurry or empty to identify anything, say so honestly in the note and use the label 'Unclear capture'.",
        ].join("\n"),
        {
          schema: z.object({
            label: z.string().min(1).max(60),
            note: z.string().min(1).max(400),
          }),
          images: [
            {
              dataBase64: args.imageBase64,
              mimeType: args.mimeType,
              filename: "capture.jpg",
              caption: "Still captured from a tracked rectangle",
            },
          ],
          timeout_secs: 60,
        },
      );

      const db = ctx.db<typeof schema>();
      const blobKey = `captures/${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 10)}.jpg`;
      let storedKey: string | null = null;
      try {
        const bytes = Buffer.from(args.imageBase64, "base64");
        await ctx.blobs.put(blobKey, bytes, { contentType: args.mimeType });
        storedKey = blobKey;
      } catch {
        storedKey = null;
      }
      if (!storedKey) {
        throw new Error("Couldn't store that capture. Try again.");
      }

      const inserted = await db
        .insert(schema.captures)
        .values({
          label: result.label,
          note: result.note,
          imageBlobKey: storedKey,
        })
        .returning({ id: schema.captures.id });
      const row = inserted[0];
      if (!row) {
        throw new Error("Could not save that capture. Try again.");
      }
      ctx.invalidateQueries();
      return {
        id: row.id,
        label: result.label,
        note: result.note,
        imageUrl: await ctx.blobs.getUrl(storedKey),
      };
    },
  }),

  saveProofCapture: defineAction({
    description:
      "Saves the chain's proof photo — the one camera still snapped the moment a chained timer finished — into the captures storage under the note it proves, with no vision labeling pass so the note-and-proof notification is never held up waiting on it.",
    request: z.object({
      imageBase64: z.string().min(100).max(4_000_000),
      mimeType: z.string(),
      label: z.string().trim().min(1).max(80),
      note: z.string().trim().min(1).max(500),
    }),
    response: captureResponse,
    async handler(ctx, args): Promise<z.infer<typeof captureResponse>> {
      if (args.mimeType !== "image/jpeg" && args.mimeType !== "image/png") {
        throw new Error("The proof photo must be a JPEG or PNG.");
      }
      const db = ctx.db<typeof schema>();
      const blobKey = `captures/proof-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 10)}.jpg`;
      let storedKey: string | null = null;
      try {
        const bytes = Buffer.from(args.imageBase64, "base64");
        await ctx.blobs.put(blobKey, bytes, { contentType: args.mimeType });
        storedKey = blobKey;
      } catch {
        storedKey = null;
      }
      if (!storedKey) {
        throw new Error("Couldn't store that proof photo. Try again.");
      }
      const inserted = await db
        .insert(schema.captures)
        .values({
          label: args.label,
          note: args.note,
          imageBlobKey: storedKey,
        })
        .returning({ id: schema.captures.id });
      const row = inserted[0];
      if (!row) {
        throw new Error("Could not save that proof photo. Try again.");
      }
      ctx.invalidateQueries();
      return {
        id: row.id,
        label: args.label,
        note: args.note,
        imageUrl: await ctx.blobs.getUrl(storedKey),
      };
    },
  }),

  saveLookCapture: defineAction({
    description:
      "Saves the still the robot snapped on a look — the picture it took without showing the feed, whether the user asked it to look or it got curious on its own — into captures storage, with no vision-labeling pass (the look pass itself reads the still and reacts). The returned id is how a window embeds the photograph by reference (<img data-look-photo=\"id\">), so the picture rides in the window's slots and survives docking and reopening.",
    request: z.object({
      imageBase64: z.string().min(100).max(4_000_000),
      mimeType: z.string(),
      label: z.string().trim().min(1).max(80),
      note: z.string().trim().min(1).max(500),
    }),
    response: captureResponse,
    async handler(ctx, args): Promise<z.infer<typeof captureResponse>> {
      if (args.mimeType !== "image/jpeg" && args.mimeType !== "image/png") {
        throw new Error("The look photo must be a JPEG or PNG.");
      }
      const db = ctx.db<typeof schema>();
      const blobKey = `captures/look-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 10)}.jpg`;
      let storedKey: string | null = null;
      try {
        const bytes = Buffer.from(args.imageBase64, "base64");
        await ctx.blobs.put(blobKey, bytes, { contentType: args.mimeType });
        storedKey = blobKey;
      } catch {
        storedKey = null;
      }
      if (!storedKey) {
        throw new Error("Couldn't store that look photo. Try again.");
      }
      const inserted = await db
        .insert(schema.captures)
        .values({
          label: args.label,
          note: args.note,
          imageBlobKey: storedKey,
        })
        .returning({ id: schema.captures.id });
      const row = inserted[0];
      if (!row) {
        throw new Error("Could not save that look photo. Try again.");
      }
      ctx.invalidateQueries();
      return {
        id: row.id,
        label: args.label,
        note: args.note,
        imageUrl: await ctx.blobs.getUrl(storedKey),
      };
    },
  }),

  updateCaptureLabel: defineAction({
    description:
      "Renames one saved capture after the fact — the look pass lands knowing what the still actually shows, so the client writes the robot's own naming of the scene back onto the look photo it saved before the pass, instead of leaving the generic label it was stored under.",
    request: z.object({
      id: z.number().int().positive(),
      label: z.string().trim().min(1).max(80),
      note: z.string().trim().min(1).max(500).optional(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const updated = await db
        .update(schema.captures)
        .set({
          label: args.label,
          ...(args.note ? { note: args.note } : {}),
        })
        .where(eq(schema.captures.id, args.id))
        .returning({ id: schema.captures.id });
      if (updated.length === 0) {
        throw new Error("That capture isn't saved anymore.");
      }
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  listCaptures: defineAction({
    description:
      "Lists saved stills, newest first: captures from tracked rectangles, chain proof photos, and the pictures the robot took on its looks.",
    request: z.object({
      limit: z.number().int().positive().max(100).default(60),
    }),
    response: captureListResponse,
    async handler(ctx, args): Promise<z.infer<typeof captureListResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.captures)
        .orderBy(desc(schema.captures.id))
        .limit(args.limit);
      const entries = await Promise.all(
        rows.map(async (row) => ({
          id: row.id,
          label: row.label,
          note: row.note,
          imageUrl: row.imageBlobKey
            ? await ctx.blobs.getUrl(row.imageBlobKey)
            : null,
          createdAt: row.createdAt.toISOString(),
        })),
      );
      return { entries };
    },
  }),

  deleteCapture: defineAction({
    description: "Deletes one saved capture and its stored image.",
    request: z.object({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select({ imageBlobKey: schema.captures.imageBlobKey })
        .from(schema.captures)
        .where(eq(schema.captures.id, args.id))
        .limit(1);
      const row = rows[0];
      if (row?.imageBlobKey) {
        try {
          await ctx.blobs.delete(row.imageBlobKey);
        } catch {
          // Blob cleanup is best-effort; the row delete still proceeds.
        }
      }
      await db.delete(schema.captures).where(eq(schema.captures.id, args.id));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  saveInterface: defineAction({
    description:
      "Saves a named interface for the 3D grid desktop: the current set of HTML overlay pieces, stored as their JSON array. An icon on the grid links to it, and tapping the icon regenerates the pieces from this JSON.",
    request: z.object({
      name: z.string().trim().min(1).max(60),
      // The overlay element list, serialized by the client. Must
      // parse as a JSON array; the elements' own shape is the
      // client's contract (the same objects placeOverlay returns).
      elementsJson: z.string().min(2).max(200_000),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(args.elementsJson);
      } catch {
        throw new Error("That interface's data isn't valid JSON — nothing was saved.");
      }
      if (!Array.isArray(parsed) || parsed.length === 0) {
        throw new Error("Put something on the screen first — an empty screen has nothing to save.");
      }
      if (parsed.length > 24) {
        throw new Error("That interface has too many pieces to save (24 max).");
      }
      const db = ctx.db<typeof schema>();
      const inserted = await db
        .insert(schema.savedInterfaces)
        .values({ name: args.name, elementsJson: args.elementsJson })
        .returning({ id: schema.savedInterfaces.id });
      const row = inserted[0];
      if (!row) {
        throw new Error("Could not save that interface. Try again.");
      }
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  listInterfaces: defineAction({
    description: "Lists the interfaces saved for the 3D grid desktop, newest first, with their overlay-piece JSON.",
    request: z.object({
      limit: z.number().int().positive().max(100).default(60),
    }),
    response: z.object({
      entries: z.array(
        z.object({
          id: z.number(),
          name: z.string(),
          elementsJson: z.string(),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.savedInterfaces)
        .orderBy(desc(schema.savedInterfaces.id))
        .limit(args.limit);
      return {
        entries: rows.map((row) => ({
          id: row.id,
          name: row.name,
          elementsJson: row.elementsJson,
          createdAt: row.createdAt.toISOString(),
        })),
      };
    },
  }),

  deleteInterface: defineAction({
    description: "Deletes one saved grid-desktop interface.",
    request: z.object({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.savedInterfaces)
        .where(eq(schema.savedInterfaces.id, args.id));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  getCanvasMemory: defineAction({
    description:
      "Returns the agent's canvas memory: the overlay's three code slots (HTML, CSS, JS) exactly as the agent last left them — so the canvas it built comes back when the app reopens — plus the canvas window's dock link (the orb dock row it was restored from, or null), plus its build log, one entry per thing it created or changed on the canvas, newest first.",
    request: z.object({}),
    response: canvasMemoryResponse,
    async handler(ctx): Promise<z.infer<typeof canvasMemoryResponse>> {
      return loadCanvasMemory(ctx);
    },
  }),

  saveCanvasMemory: defineAction({
    description:
      "Saves the agent's canvas memory: stores the overlay's current three code slots as the agent last left them, and — when a summary is given — appends one entry to its build log recording what it just created or changed. The save also carries the canvas window's dock link (the orb dock row the window was restored from, whose saved copy its edits keep updating): the client reports the link it currently holds, the server stores it with the slots only while it names a dock row that still exists, and an empty canvas never carries a link. Returns the refreshed memory (saved slots + build log).",
    request: z.object({
      // The overlay's current code — the three slots.
      slots: overlaySlots,
      // What the agent just created or changed, in one short
      // sentence (its pass narration). Omitted for silent saves
      // (the user's own code edits, a cleared canvas).
      summary: z.string().trim().min(1).max(400).optional(),
      // The dock row the canvas window is linked to, as the
      // client currently holds it — omitted leaves the stored
      // link untouched; null clears it.
      dockWindowId: z.number().int().positive().nullable().optional(),
    }),
    response: canvasMemoryResponse,
    async handler(ctx, args): Promise<z.infer<typeof canvasMemoryResponse>> {
      const db = ctx.db<typeof schema>();
      const now = new Date();
      // Resolve the dock link to store: an empty canvas has no
      // window, so it never carries a link; a named link is
      // stored only while its dock row still exists (a row
      // erased behind the client's back must not leave a link
      // pointing at nothing); an omitted link keeps the stored
      // one, subject to the same checks.
      const slotsEmpty =
        !args.slots.html && !args.slots.css && !args.slots.js;
      let dockWindowId: number | null;
      if (slotsEmpty) {
        dockWindowId = null;
      } else if (args.dockWindowId === undefined) {
        const cur = await db
          .select({ dockWindowId: schema.canvasState.dockWindowId })
          .from(schema.canvasState)
          .where(eq(schema.canvasState.id, 1))
          .limit(1);
        dockWindowId = cur[0]?.dockWindowId ?? null;
      } else {
        dockWindowId = args.dockWindowId;
      }
      if (dockWindowId != null) {
        const rows = await db
          .select({ id: schema.dockWindows.id })
          .from(schema.dockWindows)
          .where(eq(schema.dockWindows.id, dockWindowId))
          .limit(1);
        if (rows.length === 0) dockWindowId = null;
      }
      await db
        .insert(schema.canvasState)
        .values({
          id: 1,
          html: args.slots.html,
          css: args.slots.css,
          js: args.slots.js,
          dockWindowId,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: schema.canvasState.id,
          set: {
            html: args.slots.html,
            css: args.slots.css,
            js: args.slots.js,
            dockWindowId,
            updatedAt: now,
          },
        });
      if (args.summary) {
        await db
          .insert(schema.canvasCreations)
          .values({ summary: args.summary });
        // Keep the build log bounded: the newest 40 entries.
        const keep = await db
          .select({ id: schema.canvasCreations.id })
          .from(schema.canvasCreations)
          .orderBy(desc(schema.canvasCreations.id))
          .limit(40);
        const oldestKept = keep[keep.length - 1];
        if (oldestKept && keep.length >= 40) {
          await db
            .delete(schema.canvasCreations)
            .where(lt(schema.canvasCreations.id, oldestKept.id));
        }
      }
      ctx.invalidateQueries();
      return loadCanvasMemory(ctx);
    },
  }),

  clearCanvasMemory: defineAction({
    description:
      "Forgets the agent's canvas memory entirely: wipes the saved overlay slots and the whole build log, so the agent starts with a blank canvas and no record of what it built.",
    request: z.object({}),
    response: canvasMemoryResponse,
    async handler(ctx): Promise<z.infer<typeof canvasMemoryResponse>> {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.canvasState);
      await db.delete(schema.canvasCreations);
      // The tab strip forgets with the canvas: every open tab
      // was a window on this canvas, so a wiped memory leaves
      // no tabs behind either.
      await db.delete(schema.canvasTabs);
      ctx.invalidateQueries();
      return loadCanvasMemory(ctx);
    },
  }),

  getWallpaper: defineAction({
    description:
      "Returns the customizable wallpapers as they stand: the boot-up intro's and the blank canvas's saved config (style, count, color, speed), each null while that surface is on its default — raining ones and zeros on the intro, a wireframe 3D space on the blank canvas. The defaults play until the user asks the agent to restyle a surface.",
    request: z.object({}),
    response: wallpaperStateResponse,
    async handler(ctx): Promise<z.infer<typeof wallpaperStateResponse>> {
      return loadWallpaper(ctx);
    },
  }),

  setWallpaper: defineAction({
    description:
      "Persists a wallpaper restyle the user asked for: each surface (intro, canvas) takes a full config { style, count, color, speed }, the string 'default' to clear that surface back to its default (raining ones and zeros on the intro, a wireframe 3D space on the blank canvas), or null to leave it exactly as it stands. The client calls this to carry out a pass's `wallpaper` order; the saved look then survives the app closing and reopening, until the user asks for another change.",
    request: wallpaperOrder,
    response: wallpaperStateResponse,
    async handler(
      ctx,
      args,
    ): Promise<z.infer<typeof wallpaperStateResponse>> {
      const db = ctx.db<typeof schema>();
      const cur = await loadWallpaper(ctx);
      const next = {
        intro:
          args.intro === null
            ? cur.intro
            : args.intro === "default"
              ? null
              : args.intro,
        canvas:
          args.canvas === null
            ? cur.canvas
            : args.canvas === "default"
              ? null
              : args.canvas,
      };
      const now = new Date();
      await db
        .insert(schema.wallpaperState)
        .values({
          id: 1,
          introJson: next.intro ? JSON.stringify(next.intro) : null,
          canvasJson: next.canvas ? JSON.stringify(next.canvas) : null,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: schema.wallpaperState.id,
          set: {
            introJson: next.intro ? JSON.stringify(next.intro) : null,
            canvasJson: next.canvas ? JSON.stringify(next.canvas) : null,
            updatedAt: now,
          },
        });
      ctx.invalidateQueries();
      return next;
    },
  }),

  getCanvasTabs: defineAction({
    description:
      "Returns the tab strip's memory: every window the user currently has open as a tab — each tab's id, name, three overlay code slots, dock link (the orb dock row it was restored from, or null), and library app id — plus which tab is active, so the strip and the window the user was looking at come back when the app reopens.",
    request: z.object({}),
    response: canvasTabsResponse,
    async handler(ctx): Promise<z.infer<typeof canvasTabsResponse>> {
      return loadCanvasTabs(ctx);
    },
  }),

  saveCanvasTabs: defineAction({
    description:
      "Saves the tab strip's memory: the full list of open tabs (each with its window's three overlay code slots, its dock link, and its library app id) and which tab is active. The client calls this whenever tabs open, close, switch, or the active window's code changes, so the strip survives the app closing and reopening. A tab's dock link is stored only while it names a dock row that still exists. Returns the refreshed tab list.",
    request: z.object({
      tabs: z.array(canvasTab).max(12),
      activeTabId: z.string().min(1).max(64).nullable(),
    }),
    response: canvasTabsResponse,
    async handler(ctx, args): Promise<z.infer<typeof canvasTabsResponse>> {
      const db = ctx.db<typeof schema>();
      // A dock link is stored only while its row still exists —
      // the same rule the canvas memory applies to its link.
      const linked = args.tabs.filter((t) => t.dockWindowId != null);
      if (linked.length > 0) {
        const wins = await db
          .select({ id: schema.dockWindows.id })
          .from(schema.dockWindows);
        const alive = new Set(wins.map((w) => w.id));
        for (const t of args.tabs) {
          if (t.dockWindowId != null && !alive.has(t.dockWindowId)) {
            t.dockWindowId = null;
          }
        }
      }
      const activeTabId =
        args.activeTabId != null &&
        args.tabs.some((t) => t.id === args.activeTabId)
          ? args.activeTabId
          : (args.tabs[args.tabs.length - 1]?.id ?? null);
      await db
        .insert(schema.canvasTabs)
        .values({
          id: 1,
          tabsJson: JSON.stringify(args.tabs),
          activeTabId,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: schema.canvasTabs.id,
          set: {
            tabsJson: JSON.stringify(args.tabs),
            activeTabId,
            updatedAt: new Date(),
          },
        });
      ctx.invalidateQueries();
      return loadCanvasTabs(ctx);
    },
  }),

  repairSavedScripts: defineAction({
    description:
      "Repairs saved overlay scripts that can no longer run: checks the canvas memory's JS slot and every orb dock window's saved JS, and where a script fails to parse (classically one missing closing brace — which stops the WHOLE script from running, so every button on the piece is dead even though the piece looks fine), restores the provably-missing closing braces and saves the repaired script back. A repair is saved only when the result parses and the script's top-level functions are back at the top level; anything that can't be proven is left exactly as it was. Healthy scripts are untouched, so the sweep is safe to run on every app load. Returns what was repaired.",
    request: z.object({}),
    response: repairSavedScriptsResponse,
    async handler(
      ctx,
    ): Promise<z.infer<typeof repairSavedScriptsResponse>> {
      const db = ctx.db<typeof schema>();
      let repairedCanvas = false;
      const repairedWindows: string[] = [];
      // The live canvas's saved script.
      const stateRows = await db
        .select()
        .from(schema.canvasState)
        .where(eq(schema.canvasState.id, 1))
        .limit(1);
      const st = stateRows[0];
      if (st && jsSlotSyntaxError(st.js)) {
        const repaired = repairJsSlot(st.js);
        if (repaired && repaired !== st.js) {
          await db
            .update(schema.canvasState)
            .set({ js: repaired, updatedAt: new Date() })
            .where(eq(schema.canvasState.id, 1));
          await db.insert(schema.canvasCreations).values({
            summary:
              "Repaired the saved canvas script — a missing closing brace kept the whole script from running, so its buttons (like the game's START) did nothing; the brace is restored and the script runs again.",
          });
          repairedCanvas = true;
        }
      }
      // Every dock window's saved script.
      const windows = await db.select().from(schema.dockWindows);
      for (const w of windows) {
        let parsed: unknown;
        try {
          parsed = JSON.parse(w.slotsJson);
        } catch {
          continue;
        }
        if (!parsed || typeof parsed !== "object") continue;
        const slots = parsed as Record<string, unknown>;
        const js = typeof slots.js === "string" ? slots.js : "";
        if (!js || !jsSlotSyntaxError(js)) continue;
        const repaired = repairJsSlot(js);
        if (repaired && repaired !== js) {
          slots.js = repaired;
          await db
            .update(schema.dockWindows)
            .set({ slotsJson: JSON.stringify(slots) })
            .where(eq(schema.dockWindows.id, w.id));
          repairedWindows.push(w.name);
        }
      }
      if (repairedCanvas || repairedWindows.length > 0) {
        ctx.invalidateQueries();
      }
      return { ok: true as const, repairedCanvas, repairedWindows };
    },
  }),

  saveDockWindow: defineAction({
    description:
      "Saves one window into the orb dock (the slot machine): the window's name, its three overlay code slots (HTML/CSS/JS) serialized as JSON, and its pre-generated animated thumbnail (a glyph, a color, and one of the overlay animation names) — pre-generated by the client from the window's own content when the window was created, so it has been ready since the window first existed. The dock restores the window later by re-applying these slots to the canvas. The window is filed into one of the dock's two lists: 'windows' (dropped on the orb — the saved-windows list) or 'library' (dropped on the tool, the orb's tool form — the window then rides the general-purpose library's feed beside the built-in apps).",
    request: z.object({
      name: z.string().trim().min(1).max(80),
      // Which of the dock's two lists the window is filed into:
      // the saved-windows list (dropped on the orb) or the
      // general-purpose library (dropped on the tool).
      list: z.enum(["windows", "library"]).default("windows"),
      // The window's slots, serialized by the client. Must parse
      // as a JSON object whose html/css/js are strings within the
      // slot size caps — the same caps the canvas itself enforces.
      slotsJson: z.string().min(2).max(80_000),
      thumbGlyph: z.string().trim().min(1).max(8),
      thumbColor: z
        .string()
        .regex(/^#[0-9a-fA-F]{6}$/)
        .default("#3dff73"),
      thumbAnim: z
        .enum([
          "none",
          "bob",
          "spin",
          "pulse",
          "sway",
          "blink",
          "drift",
          "bounce",
          "dance",
          "wave",
          "wobble",
        ])
        .default("pulse"),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      assertDockWindowSlots(args.slotsJson);
      const db = ctx.db<typeof schema>();
      const inserted = await db
        .insert(schema.dockWindows)
        .values({
          // The stored title is the window's own name, never a
          // dock status line about it: peel any "Restored “…”"
          // wrappers before storing, so a wrapped title can
          // never enter the dock again (see cleanDockWindowName).
          name: cleanDockWindowName(args.name) || args.name,
          slotsJson: args.slotsJson,
          thumbGlyph: args.thumbGlyph,
          thumbColor: args.thumbColor,
          thumbAnim: args.thumbAnim,
          list: args.list,
        })
        .returning({ id: schema.dockWindows.id });
      const row = inserted[0];
      if (!row) {
        throw new Error("Could not save that window to the dock. Try again.");
      }
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  listDockWindows: defineAction({
    description:
      "Lists the windows saved in the orb dock (the slot machine), newest first: each window's name, its slots JSON for restoring, its pre-generated animated thumbnail (glyph, color, animation), and which of the dock's two lists it is filed in — 'windows' (the saved-windows list) or 'library' (the general-purpose library, dropped on the tool).",
    request: z.object({
      limit: z.number().int().positive().max(100).default(60),
    }),
    response: z.object({
      entries: z.array(
        z.object({
          id: z.number(),
          name: z.string(),
          slotsJson: z.string(),
          thumbGlyph: z.string(),
          thumbColor: z.string(),
          thumbAnim: z.string(),
          list: z.enum(["windows", "library"]),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.dockWindows)
        .orderBy(desc(schema.dockWindows.id))
        .limit(args.limit);
      return {
        entries: rows.map((row) => ({
          id: row.id,
          name: row.name,
          slotsJson: row.slotsJson,
          thumbGlyph: row.thumbGlyph,
          thumbColor: row.thumbColor,
          thumbAnim: row.thumbAnim,
          list: row.list,
          createdAt: row.createdAt.toISOString(),
        })),
      };
    },
  }),

  deleteDockWindow: defineAction({
    description: "Deletes one saved window from the orb dock.",
    request: z.object({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.dockWindows)
        .where(eq(schema.dockWindows.id, args.id));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  updateDockWindowThumb: defineAction({
    description:
      "Changes one saved dock window's thumbnail — its glyph, its color, and its animation — leaving its name and its saved JSON untouched. This persists a thumbnail change the agent agreed to in a pass at the user's request (for example 'change the thumbnail on that window'): the pass names the window and its new thumbnail, the client calls this, and the dock card wears the new thumbnail from then on.",
    request: z.object({
      id: z.number().int().positive(),
      thumbGlyph: z.string().trim().min(1).max(8),
      thumbColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
      thumbAnim: z.enum([
        "none",
        "bob",
        "spin",
        "pulse",
        "sway",
        "blink",
        "drift",
        "bounce",
        "dance",
        "wave",
        "wobble",
      ]),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      const updated = await db
        .update(schema.dockWindows)
        .set({
          thumbGlyph: args.thumbGlyph,
          thumbColor: args.thumbColor,
          thumbAnim: args.thumbAnim,
        })
        .where(eq(schema.dockWindows.id, args.id))
        .returning({ id: schema.dockWindows.id });
      if (updated.length === 0) {
        throw new Error("That saved window isn't in the dock anymore.");
      }
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  updateDockWindow: defineAction({
    description:
      "Updates one saved window in the orb dock (the slot machine) IN PLACE — its name, its three overlay code slots (HTML/CSS/JS) serialized as JSON, and its animated thumbnail — on the very row it was saved as, instead of inserting a second copy. This is the update path for a window restored from the dock: restoring links the canvas window to its dock row, and the client writes edits to the linked window back through this action automatically as they happen (and when the window is put away again), so the window keeps one identity in the dock and anything later attached to the window — comments, for instance — attaches to the right row. A window that was never saved still goes through saveDockWindow. When the put-away names a list ('windows' or 'library'), the row is filed into that list — that is how dragging a linked window onto the tool moves it into the library (or onto the orb moves it back); the automatic edit syncs omit the list and leave the filing untouched.",
    request: z.object({
      id: z.number().int().positive(),
      // Optional: file the row into this list. Only a put-away
      // (a drop on the orb or the tool) sends it; the automatic
      // edit syncs omit it and never move the window.
      list: z.enum(["windows", "library"]).optional(),
      name: z.string().trim().min(1).max(80),
      // The window's slots, serialized by the client — validated
      // exactly as saveDockWindow validates them.
      slotsJson: z.string().min(2).max(80_000),
      thumbGlyph: z.string().trim().min(1).max(8),
      thumbColor: z
        .string()
        .regex(/^#[0-9a-fA-F]{6}$/)
        .default("#3dff73"),
      thumbAnim: z
        .enum([
          "none",
          "bob",
          "spin",
          "pulse",
          "sway",
          "blink",
          "drift",
          "bounce",
          "dance",
          "wave",
          "wobble",
        ])
        .default("pulse"),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      assertDockWindowSlots(args.slotsJson);
      const db = ctx.db<typeof schema>();
      const updated = await db
        .update(schema.dockWindows)
        .set({
          // Same title hygiene as saving: the stored title is
          // the window's own name, never a dock status line.
          name: cleanDockWindowName(args.name) || args.name,
          slotsJson: args.slotsJson,
          thumbGlyph: args.thumbGlyph,
          thumbColor: args.thumbColor,
          thumbAnim: args.thumbAnim,
          // A put-away onto the orb or the tool files the row
          // into that list; an edit sync sends no list and the
          // filing stays where it was.
          ...(args.list ? { list: args.list } : {}),
        })
        .where(eq(schema.dockWindows.id, args.id))
        .returning({ id: schema.dockWindows.id });
      const row = updated[0];
      if (!row) {
        throw new Error("That saved window isn't in the dock anymore.");
      }
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),
} satisfies ActionsModule;
