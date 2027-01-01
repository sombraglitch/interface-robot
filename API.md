# API — the 62 actions

The complete server action surface. The client (`client/src/api.ts`) is
typed directly against these: it POSTs `{action, args}` to `./actions` and
expects the typed response. **Do not rename an action or change a schema —
the client build breaks.**

All schemas are zod, defined in the domain modules under
`server/src/actions/` (registered by the `server/src/actions.ts` entry).
Field limits below
are the zod constraints (e.g. `max(1500)` means the request is rejected
past that length). Images are base64 JPEG/PNG, max 4,000,000 chars each.
Coordinates are a 0–1000 relative grid (x, y = top-left; w, h = size).
At most 3 tracked rectangles and 3 targeting targets, everywhere.

## Shared types

```ts
conversationTurn = { question: string (1–1000), answer: string (1–2000) }
                   // history is memory, not input to police: caps cover
                   // everything the app itself produces, and anything
                   // longer is trimmed for the prompt, never rejected
gridBox          = { x, y, w, h: number (0–1000) }
gridHand         = gridBox & { fingertips?: [{x, y}] (≤5), pinching?: boolean }
drawShape        = "rect" | "ellipse" | "circle" | "cube" | "line" | "arrow" | "point" | "label"
drawColor        = "green" | "amber" | "cyan" | "magenta" | "red" | "white"
cameraAction     = "none" | "on" | "off" | "selfie" | "rear"
                 | "flashOn" | "flashOff" | "hideFeed" | "showFeed" | "look"
lookContext      = { reason: "asked" | "curious" | "agent",
                     triggerLabel?: string (≤60) | null,
                     triggerReason?: "entered" | "held-up" | null,
                     captureId: int | null }   // the saved look still
chainScript      = { version?: 1, purpose?: string (≤200),
                     steps: chainStep[] (1–6) }
chainStep        = { app: "timer" | "camera" | "notes" | "notify",
                     op: string (≤40), seconds?: number,
                     text?: string (≤500),
                     camera?: "selfie" | "rear" | "current" | "off" }
robotMapNode     = { id: string (1–64), label: string (1–80),
                     kind: "instruction" | "pass" | "tool" | "sense"
                         | "foundation" | "storage",
                     detail: string (≤1200, default ""),
                     text?: string (≤20000),  // the piece's ACTUAL
                       // instruction text; missing = built-in
                       // default, empty = switched off
                     x: number (-4000–8000), y: number (-4000–8000) }
robotMapEdge     = { from: string (1–64), to: string (1–64),
                     label?: string (≤60) }
robotMap         = { version: int (1–99, default 1),
                     nodes: robotMapNode[] (≤400),
                     edges: robotMapEdge[] (≤900) }
                     // validated: unique node ids, every edge
                     // endpoint exists
robotMapResponse = { map: robotMap | null, version: number,
                     updatedAt: string | null }
trackingOrder    = "on" | "off"
trackerId        = "off" | "objects" | "hands" | "body"
gridPose         = gridBox & { joints?: { nose, leftShoulder, rightShoulder, leftElbow,
                     rightElbow, leftWrist, rightWrist, leftHip, rightHip, leftKnee,
                     rightKnee, leftAnkle, rightAnkle: { x, y } | null } }
cameraState      = { feed: "camera" | "photo" | "none" | "video",
                     feedHidden: boolean, torchOn: boolean, torchSupported: boolean }
stageSize        = { w, h: int (0–10000) }            // stage in CSS pixels
overlaySlots     = { html: string (≤24000), css: string (≤16000), js: string (≤24000) }
slotEdit         = { mode: "keep" | "replace" | "patch", code: string, find: string }
slotEdits        = { html: slotEdit, css: slotEdit, js: slotEdit }
drawAnnotation   = { id: string (1–40), shape: drawShape, color: drawColor,
                     label: string (≤60), note: string (≤200),
                     anchorTrackIds: int[] (≤6),
                     bodyPart: "face" | "hand" | null, bodyIndex: int (0–3),
                     x, y: number (-600–1600), w, h: number (-1600–1600) }
                     label?: string (≤40) }
scenarioOffer    = { scenario: string (≤160), tool: string (≤80), instruction: string (≤300) }
targetingTarget  = { key: string (1–24), title: string (≤48), detail: string (≤160),
                     color: drawColor, trackId: int | null }
targetingState   = { active: boolean, targets: targetingTarget[] (≤3) }
avatarSpec       = { form: "orb" | "robot" | "blob" | "star" | "ghost" | "heart" | "intro",
                     color: drawColor,
                     mood: "happy" | "excited" | "silly" | "proud" | "sleepy" | "calm"
                         | "curious" | "idle" | "dancing" | "dizzy" | "angry" | "thinking",
                     bubbles: string[] (≤3, each ≤120), dodge: boolean,
                     machine: { start: string, states: [{ name, face, motion, line }],
                                transitions: [{ from, to, on, seconds, mood }] } | null }
introSpec        = { line: string (1–240), mode: "stay" | "drift" | "stage"
                       (default "stage"), avatar: avatarSpec }
askSource        = { title: string, url: string, source: string }
```

## Responses

```ts
askResponse        = { id: number, label: string, answer: string, sources: askSource[] }
speechResponse     = { audioBase64: string, mimeType: string }
chatReplyResponse  = { reply: string (1–1500) }
historyResponse    = { entries: [{ id, question, answer, label, imageUrl: string | null, createdAt }] }
okResponse         = { ok: true }
analyzeResponse    = { narration: string, focusTrackId: number | null,
                       offer: scenarioOffer | null, tracking: trackingOrder | null,
                       tracker: trackerId | null, targeting: targetingState | null,
                       labels: [{ trackId, label, note, relevance: "high" | "medium" | "low" }] (≤3),
                       }
drawResponse       = { narration: string, voice: string, camera: cameraAction,
                       offer: scenarioOffer | null, tracking: trackingOrder | null,
                       targeting: targetingState | null, tracker: trackerId | null,
                       avatar: avatarSpec | null,
                       dockThumb: { id, glyph, color, anim } | null,
                       dockOpenId: number | null,
                       dockSave: { list: "windows" | "library" } | null,
                       annotations: drawAnnotation[] (≤12), slots: slotEdits,
                       }
placeResponse      = drawResponse & { chainSteps: string[] (≤6, each ≤300), stepFailed: boolean,
                       intro: introSpec | null, closing: { line: string, avatar: avatarSpec } | null }
captureResponse    = { id: number, label: string, note: string, imageUrl: string | null }
captureListResponse= { entries: [{ id, label, note, imageUrl: string | null, createdAt }] }
canvasMemoryResponse = { slots: { html, css, js } | null, dockWindowId: number | null,
                         creations: [{ id, summary, createdAt }] }
repairSavedScriptsResponse = { ok: true, repairedCanvas: boolean, repairedWindows: string[] }
canvasTab          = { id: string (1–64), name: string (1–80), slots: overlaySlots,
                       dockWindowId: int+ | null, libraryId: string (1–64) | null }
canvasTabsResponse = { tabs: canvasTab[] (≤12), activeTabId: string | null }
```

## Vision Q&A

### `askAboutRegion` → `askResponse` · persists to `region_questions`

Answers a question about a cropped region of the feed. When the crop can't
hold the fact, runs a web lookup and composes a second-pass answer with
sources. Saves the Q&A (crop image to blobs).

```ts
request = { imageBase64: string (100–4_000_000), mimeType: string,
            question: string (1–500), history: conversationTurn[] (≤8, default []),
            facing?: "user" | "environment" }
```

### `askAboutScene` → `askResponse` · persists to `region_questions`

Same as `askAboutRegion` for the whole frame ("what is that?" with nothing
tapped). Same request shape.

### `reactToNoticed` → `reactResponse` · ephemeral

Names a thing the camera just noticed (entered the feed or held up
close) from its crop and returns the robot's one-line reaction. Trusts
the crop over the on-device detector's label when they disagree; `name`
is null when the crop honestly can't be named — the line admits it
instead of guessing.

```ts
request = {
  imageBase64: string (100–4_000_000), mimeType: string,
  detectorLabel: string (≤60) | null,
  reason: "entered" | "held-up",
  facing?: "user" | "environment",
}
response = {
  name: string (1–60) | null,
  line: string (1–160),
  face: "curious" | "excited" | "happy" | "silly" | "proud" | "calm",
}
```

## Live loop

### `analyzeFrame` → `analyzeResponse` · ephemeral

One full-frame snapshot: narration, per-rectangle labels with relevance,
`focusTrackId`, an optional next-step offer, tracking order, tracker order
(one tracker at a time), and targeting updates.
Nothing is saved.

```ts
request = { imageBase64: string (100–4_000_000), mimeType: string,
            facing?: "user" | "environment",
            tracks: [{ id: int+, num?: int+, label?: string (≤40),
                       x, y, w, h: number (0–1000) }] (≤3),
            cameraState?: cameraState, targeting?: targetingState,
            trackingOn?: boolean, activeTracker?: trackerId }
```

### `analyzeSection` → `analyzeResponse` · ephemeral

One recorded section of the live feed (the Live AI loop's sections
mode, toggled by the clock chip in the camera chip's drop-down): stills sampled in order
across the section — the final still captured at the section's very end and named
outright as the LAST FRAME — plus the section's sound as device measurements.
Returns what HAPPENED across the section as the narration, with the
same labels, focus, offer, tracking order, tracker order, and targeting
maintenance as a frame pass — the client applies it through the same path.
Overlays, focus picks, and labels anchor to the last frame's layout;
earlier stills are history.

```ts
request = { frames: [{ dataBase64: string (100–4_000_000), mimeType: string,
                       atSec: number (0–15) }] (2–5, in order),
            sectionSecs: int (3–15),   // timer: 10 default, 15 max
            lastFrame?: { atSec: number (0–15),   // which still is the last
                          stillIndex: int (0–4) }, // frame and when it was taken;
                                                   // absent on older clients (falls
                                                   // back to the final still)
            facing?: "user" | "environment",
            tracks: [{ id: int+, num?: int+, label?: string (≤40),
                       x, y, w, h: number (0–1000) }] (≤3),
                       // snapshotted in the last frame's moment: positions
                       // IN the last frame
            cameraState?: cameraState, targeting?: targetingState,
            trackingOn?: boolean, activeTracker?: trackerId,
            audio?: { perSecond: number[] (0–1, ≤15),
                      lowShare, midShare, highShare: number (0–1) } }
            // audio is MEASUREMENTS only (per-second loudness + pitch-band
            // shares); absent when no sound could be measured. The agent
            // never hears the section and there is no transcript.
```

### `analyzeMedia` → `{ label, answer, sources }` · ephemeral

Analyzes a file the user opened in the Media library app — only when
asked (Analyze button, Ask box, or the `analyze` / `ask` library ops).
The client sends stills it grabbed from the file: the photo itself
for an image, up to five frames sampled in order across a video.
Nothing is persisted — the analysis lives only in the session's panel.

```ts
request = { kind: "image" | "video" | "audio",
            fileName: string (1–200),
            frames: [{ dataBase64: string (100–3_000_000),
                       mimeType: string }] (≤5, default []),
            question?: string (1–500),   // absent = opening "what's in this?" read
            history?: conversationTurn[] (≤8, default []),
            audioFacts?: { durationSec?: number (>0, ≤86400),
                           format?: string (1–60) } }
response = { label: string, answer: string, sources: askSource[] }
```

Honest limits: a YouTube/Vimeo link playing in the embed cannot be
analyzed (no stills can be pulled from an embed). For `kind:
"audio"` the action runs no inference — it returns the plain
statement that audio can't be listened to yet, plus the measured
facts (`audioFacts`). There is no speech-to-text in this app.

## Authoring

### `drawFrame` → `drawResponse` · ephemeral (canvas saves are separate)

Drawing pass over a composite snapshot (frame + rendered overlay). Returns
marks, one slot edit per slot, camera order, offer, tracking
and tracker orders, and targeting updates, and an optional avatar takeover. On an instructed
pass it may ask for a web lookup or a video search; the action searches and
re-runs the pass with the results.

```ts
request = { imageBase64: string (100–4_000_000), mimeType: string,
            tracks: [{ id: int+, num?: int+, label?: string (≤40) } & gridBox] (≤3),
            annotations: drawAnnotation[] (≤12), slots: overlaySlots,
            focusTrackId: number | null,
            instruction?: string (1–300),
            bodyParts?: { face: gridBox | null, hands: gridHand[] (≤2),
                          pose?: gridPose | null },
            facing?: "user" | "environment",
            memory: string[] (≤12, default []),
            cameraState?: cameraState, targeting?: targetingState,
            trackingOn?: boolean, activeTracker?: trackerId, stage?: stageSize,
            libraryResult?: string (≤2000) }   // last library op's
                                              // reported line, sent
                                              // once on an instructed
                                              // pass (see Library
                                              // channel below)
```

### `placeOverlay` → `placeResponse` · ephemeral (canvas saves are separate)

Puts something on screen at the user's request (or removes a named piece).
Authors the overlay slots, returns marks, narration, voice
slot, camera order, avatar takeover, chain steps, tracker order, dock
open/thumb/save fields, and `intro` (the show-response opening — a short
line plus an avatar movement plan the app performs first, the build's job
riding the response's chain steps as its own pass afterwards; `mode` says
how far it travels — stay in place, drift a little, or take the stage;
chain steps and failures never carry one), and `closing` (the avatar
answering again — a short line plus a tiny plan, performed in place as
the build lands — returned only by the final step of an intro-opened
chain; the handler gates it to exactly that pass). The image is **optional** — with the camera off the pass runs
feed-less. A camera-order pass auto-follows-up with the frame attached.

Both `drawFrame` and `placeOverlay` responses also carry the library
channel — see [Library channel](#library-channel) below: `libraryOpenId`
(open a built-in app by id) and `libraryAction` (operate it). Responses
also carry `slotNotes: string[]` — plain-words notes for slot edits that
did not land as written (over-cap edits are dropped to keep, never
truncated; unmatched or ambiguous patches; unparseable JS; sanitized
HTML). The client surfaces them and appends them to the build-log
summary so the next pass's memory states what really landed.

```ts
request = { imageBase64?: string (100–4_000_000), mimeType: string,
            tracks: [{ id: int+, num?: int+, label?: string (≤40) } & gridBox] (≤3),
            annotations: drawAnnotation[] (≤12), slots: overlaySlots,
            focusTrackId: number | null,
            bodyParts?: { face: gridBox | null, hands: gridHand[] (≤2),
                          pose?: gridPose | null },
            facing?: "user" | "environment",
            memory: string[] (≤12, default []),
            cameraState?: cameraState, targeting?: targetingState,
            trackingOn?: boolean, activeTracker?: trackerId, stage?: stageSize,
            history: conversationTurn[] (≤8, default []),
            instruction: string (1–300),
            followUp?: boolean,
            chainStep?: int (2–8), chainTotal?: int (2–8),
            chainOriginal?: string (1–300), chainIntro?: boolean,
            detailHint?: boolean,   // detailed-question hint (tier two)
            libraryResult?: string (≤2000),   // last library op's
                                              // reported line, consumed
                                              // once (see Library
                                              // channel below)
            look?: lookContext }    // this pass IS a look: the image
                                    // is the still it snapped, feed
                                    // never shown; a feed-less pass
                                    // may instead order camera: "look"
                                    // and the client follows up with
                                    // the still attached
```

### Library channel · on `drawFrame` / `placeOverlay` responses

The dock's second list holds five built-in general-purpose apps
(`client/src/library.ts`): Calculator, Notes, Timer, Weather, Media.
The agent opens and operates them through two response fields —
it never rebuilds a library app in the slots.

```ts
libraryOpenId: string | null   // app id to open by name ("open the calculator")
libraryAction: { appId: string, op: string,
                 expression?: string, text?: string,
                 seconds?: number, url?: string,
                 chain?: chainScript,        // agent-scripted
                   // autonomous tab chain (timer → proof → note)
                 chainTo?: string, chainText?: string } | null
                   // chainTo/chainText: legacy shorthand, expanded
                   // into a chainScript server-side
```

| App id | Ops |
| --- | --- |
| `calculator` | `calculate` (expression), `clear` |
| `notes` | `append` (default), `note`, `replace`, `read`, `clear` |
| `timer` | `start` (seconds — sets *and* starts), `set`, `stopwatch`, `pause`, `reset`, `read` |
| `weather` | `check`, `refresh`, `read` |
| `media` | `load` (url), `open`, `stop`, `analyze`, `ask` (text), `read` |

The old `video` id still opens Media (mapped server-side, for saved
windows and habits from before the rename); the `demo` op is gone with
the demo clip. An action missing a field its op cannot run without
(`calculate` without `expression`, `append`/`note` without `text`,
`start`/`set` without `seconds` ≥ 1 after rounding, `load` without
`url`, `ask` without `text` — `LIBRARY_REQUIRED_PARAMS` in
`library-commands.ts`) is dropped server-side before it reaches the
client, so nothing runs on a stale default. The app's own reported
line (its calculation, timer state, the notes' contents, a failure)
rides back on the **next instructed pass** as the request's optional
`libraryResult` (consumed once, then cleared): the pass prompt carries
it as ground truth, so narration never has to guess a result the same
pass has not seen yet. `open` pops the device file picker for the user — the
agent cannot pick a file itself. Validated server-side by
`cleanLibraryResult` against the catalog in
`server/src/actions/dock.ts` (`LIBRARY_CATALOG`): unknown app/op dropped,
fields capped; a video URL must at least be an http(s) link (Media
itself enforces YouTube/Vimeo for links; device files play by kind —
image, video, or audio — from an object URL, nothing uploaded). The
client opens the app first when it isn't the live one, then hands the
action to the app's control surface
(`root.__lib.exec`); re-opening the live app is a no-op. Per-app
instruction sets ride along only while the app is displayed or named —
see [HARNESS.md](HARNESS.md#the-tool-library-the-docks-second-list).

## Chat

### `chatReply` → `chatReplyResponse` · read-only toward the canvas, nothing persisted

Answers one message in chat mode — the separate plain chat page, and
home of the wiring map. Read-only toward the canvas: answers questions
about the app and the platform; cannot see the camera, draw, or change
anything there. What it CAN do is show itself: it reads the stored
wiring-map document, and when the talk turns to how the robot works it
returns `showMap` with the node ids its answer is about, so the client
opens the diagram in chat and lights those pieces and their wires
while the reply explains them. Ids are filtered server-side to pieces
that exist in the stored map; `mapFocusLabels` is filled in by the
handler (never written by the model) for the reply's "Show on the map"
button. History is per-session (client-held, sent per call).

```ts
request  = { message: string (1–1000), history: conversationTurn[] (≤8, default []) }
response = { reply: string (1–1500), showMap: boolean,
             mapFocus: string[] (≤6, each 1–64),
             mapFocusLabels: string[] (≤6, each ≤80) }
```

## Wiring map (the instruction ledger)

The diagram in chat mode and the raw JSON editor read and write one
document in the `map_doc` table. That document IS the robot's
instruction ledger: instruction pieces carry their actual guide text
(`text` on the node; missing = the built-in default, empty = switched
off) and instruction→pass wires decide which brain passes receive
each guide. Every pass loads its guides from this document, so a
`saveMap` edit changes what the robot runs on the next pass.

### `getMap` → `robotMapResponse`

Returns the stored wiring-map document (nodes, edges, positions, guide
texts) with its save version. `map` is null until first seeded.

```ts
request = {}
```

### `seedMap` → `robotMapResponse` · persists to `map_doc` (insert-once)

Loads the extracted wiring map into chat mode, only when no map exists
yet; never overwrites edits. The chat page calls it on first open.

```ts
request = {}
```

### `saveMap` → `robotMapResponse` · persists to `map_doc`

Saves an edited wiring-map document after validating it (unique node
ids, every edge endpoint exists, size caps). Diagram edits and raw
JSON edits both land here — and go live on the next pass.

```ts
request = { map: robotMap }
```

### `resetMap` → `robotMapResponse` · persists to `map_doc`

Replaces the stored map with the originally extracted map — original
instruction texts and wiring included — discarding edits.

```ts
request = {}
```

### `speakReply` → `speechResponse` · ephemeral

Synthesizes reply text into spoken audio (MP3, base64) in the voice
chosen by `TTS_VOICE`, via the privileged `synthesizeSpeech` contract,
which standalone runs in-process against the TTS API adapter.

```ts
request = { text: string (1–1500) }
```

### `quickReply` → `quickReplyResponse` · ephemeral

The fast lane for a simple conversational message in the canvas chat
bar (a greeting, thanks, "how fast can you respond", "are you there"):
ONE inference pass returns the answer — at whatever length the agent
judges it honestly needs — plus the same intro performance a show
response opens with (a short line, an avatar with a movement plan, a
travel mode), which the app performs as the reply lands: the avatar
moves and says the short answer. The intro is the whole delivery — no
second inquiry, no chain, no job, no closing, no canvas work. The
client routes only messages its conservative matcher recognizes as
simple conversation here; anything that builds, looks, fetches, or
needs real detail goes through `placeOverlay` and its balance triage
instead. Nothing is persisted.

```ts
request = { message: string (1–500), history: conversationTurn[] (≤8, default []) }
response = { answer: string (1–2000), intro: introSpec }
```

## History

### `listHistory` → `historyResponse`

Lists past region questions, newest first.

```ts
request = { limit: int+ (≤100, default 30) }
```

### `deleteHistoryEntry` → `okResponse`

Deletes one saved region question.

```ts
request = { id: int+ }
```

## Captures

### `saveCapture` → `captureResponse` · persists to `captures` + blobs

Saves a still captured from a tracked rectangle: labels it with vision
inference, stores the image as a blob, records it in the captures list.

```ts
request = { imageBase64: string (100–4_000_000), mimeType: string }
```

### `saveProofCapture` → `captureResponse` · persists to `captures` + blobs

Saves a chain's proof photo — the still snapped the moment a chained
timer finished — with no vision-labeling pass, so the note-and-proof
notification is never held up waiting on one.

```ts
request = { imageBase64: string (100–4_000_000), mimeType: string,
            label: string (1–80), note: string (1–500) }
```

### `saveLookCapture` → `captureResponse` · persists to `captures` + blobs

Saves the still the robot snapped on a look — asked or curious — with
no vision-labeling pass (the look pass itself reads the still). The
returned id is how a window embeds the photograph by reference
(`<img data-look-photo="id">`), so the picture rides in the window's
slots and survives docking and reopening.

```ts
request = { imageBase64: string (100–4_000_000), mimeType: string,
            label: string (1–80), note: string (1–500) }
```

### `updateCaptureLabel` → `okResponse`

Renames one saved capture after the fact — the look pass lands knowing
what the still actually shows, so the client writes the robot's own
naming back onto the look photo.

```ts
request = { id: int+, label: string (1–80), note?: string (1–500) }
```

### `listCaptures` → `captureListResponse`

Lists saved stills, newest first: captures from tracked rectangles,
chain proof photos, and the pictures the robot took on its looks.

```ts
request = { limit: int+ (≤100, default 60) }
```

### `deleteCapture` → `okResponse`

Deletes one saved capture and its stored image.

```ts
request = { id: int+ }
```

## Canvas memory

### `getCanvasMemory` → `canvasMemoryResponse`

Returns the canvas memory: the overlay's three code slots exactly as the
agent last left them, the dock link (`dockWindowId`, or null), and the build
log, newest first.

```ts
request = {}
```

### `saveCanvasMemory` → `canvasMemoryResponse` · persists to `canvas_state` + `canvas_creations`

Saves the overlay's current slots; when a summary is given, appends one
build-log entry. Carries the dock link (stored only while it names a dock
row that still exists; an empty canvas never carries a link). Returns the
refreshed memory.

```ts
request = { slots: overlaySlots, summary?: string (1–400),
            dockWindowId?: int+ | null }
```

### `clearCanvasMemory` → `canvasMemoryResponse`

Forgets the canvas memory entirely: wipes the saved slots and the whole
build log. Also forgets the tab strip (`canvas_tabs` row is deleted).

```ts
request = {}
```

### `getCanvasTabs` → `canvasTabsResponse`

Returns the tab strip's memory: every window the user currently has open
as a tab — each tab's id, name, three overlay code slots, dock link (the
orb dock row it was restored from, or null), and library app id — plus
which tab is active, so the strip and the window the user was looking at
come back when the app reopens. Tabs whose dock link names a dock row
that no longer exists come back with the link dropped.

```ts
request = {}
```

### `saveCanvasTabs` → `canvasTabsResponse` · persists to `canvas_tabs`

Saves the tab strip's memory: the full list of open tabs and which tab is
active. The client calls this whenever tabs open, close, switch, or the
active window's code changes. A tab's dock link is stored only while it
names a dock row that still exists. Returns the refreshed tab list. At
most 12 tabs.

```ts
request = { tabs: canvasTab[] (≤12), activeTabId: string (1–64) | null }
```

### `repairSavedScripts` → `repairSavedScriptsResponse` · persists repairs

Repairs saved overlay scripts that no longer parse: checks the canvas
memory's JS slot and every dock window's saved JS, restores provably-missing
closing braces, and saves the repaired script back. A repair is saved only
when the result parses and top-level functions are back at the top level;
anything unprovable is left exactly as it was. Safe to run on every app
load.

```ts
request = {}
```

## Wallpapers

The intro and blank-canvas wallpapers. Each surface's saved config is
`{ style, count, color, speed }` — style `wireframe` / `binary-rain` /
`starfield` / `grid` / `motes` / `waves` / `none`, count 0–48, color a
draw color or null (neon green), speed `still` / `slow` / `steady` /
`fast` — or null while the surface is on its default (raining ones and
zeros on the intro, a wireframe 3D space on the blank canvas). An
instructed pass restyles a surface only when the user asks, via a
`wallpaper` order on its response; the client persists it with
`setWallpaper`.

### `getWallpaper` → `{ intro, canvas }`

```ts
request = {}
response = { intro: wallpaperSpec | null, canvas: wallpaperSpec | null }
```

### `setWallpaper` → `{ intro, canvas }` · persists to `wallpaper_state`

Each surface takes a full config, `"default"` to clear it back to its
default, or null to leave it as it stands.

```ts
request = {
  intro: wallpaperSpec | "default" | null,
  canvas: wallpaperSpec | "default" | null,
}
response = { intro: wallpaperSpec | null, canvas: wallpaperSpec | null }
```

## Menu arrangement (the UI Manager)

The control registry (`client/src/registry.ts`) is the menu's default
arrangement. The stored document reorders it per group: the four menu tabs
(`controls`, `camera`, `windows`, `settings`) and the `stage` entries (tracked
in the inventory). Protected controls — the chat chip, the menu button, camera
off (`camera-power`) — can never be hidden or moved away: normalization keeps
them at their registry position whatever the document says. Unknown ids are
dropped; omitted controls keep their current stored relative order, and new
registry controls appear at the end.

### `getMenuArrangement` → `{ version, tabs }`

```ts
request = {}
response = {
  version: 1,
  tabs: Record<"controls" | "camera" | "windows" | "settings" | "stage", string[]>,
}
```

### `saveMenuArrangement` → `{ version, tabs }` · persists to `menu_arrangement`

Partial: name only the groups you want ordered; unnamed groups keep their
stored order, and within a named group controls you leave out keep their
current stored relative order after the named ones (registry order only when
nothing was stored yet). Protected controls stay at their registry positions.
Returns the normalized document that was stored.

```ts
request = {
  version?: 1,
  tabs?: Record<string, string[]>,   // control ids, max 200 per group
}
response = { version: 1, tabs: Record<group, string[]> }
```

## Chip arrangement (the UI Manager)

The stage chips' and floating shell pieces' stored arrangement: per chip
(`dock`, `camera`, `chat`, `terminal`, `canvas`, `avatar`) its spot — the
chip's center as percents of the stage, or null for its fixed home — plus the
basket (chips put away in the tray; every stage chip including chat may be
basketed), whether the basket tray itself is hidden (`trayHidden`; the basket
contents stay intact), the basket tray / restore pill's persisted spot
(`basketTray`; center percents, or null for the default bottom-left anchor)
and tint (`basketTrayColor`; default/green/amber/pink/blue, null = default),
each preview card's persisted spot (`preview.terminal`, `preview.chat`,
`preview.camera`; left/top as percents of the viewport, or null for its default
anchor), and the input bar's persisted spot (center percents) and tint color.
The client keeps its localStorage spots as an instant-paint cache; a device
with local spots and no stored document migrates them up on first read
(`stored: false`).

### `getChipArrangement` → `{ version, spots, basket, preview, inputBar, trayHidden, basketTray, stored }`

```ts
request = {}
response = {
  version: 1,
  spots: Record<"dock"|"camera"|"chat"|"terminal"|"canvas"|"avatar", {x,y} | null>,
  basket: string[],
  preview: {
    terminal: {x,y} | null,
    chat: {x,y} | null,
    camera: {x,y} | null,
  },
  inputBar: {
    spot: {x,y} | null,
    color: "default"|"green"|"amber"|"pink"|"blue" | null,
  },
  trayHidden: boolean,
  basketTray: {x,y} | null,
  basketTrayColor: "default"|"green"|"amber"|"pink"|"blue" | null,
  stored: boolean,
}
```

### `saveChipArrangement` → same · persists to `chip_arrangement`

Partial: unmentioned chips keep their spot; an explicit null sends that chip
home; `basket` replaces the put-away list; `trayHidden` hides or restores the
basket tray without changing the basket contents; `basketTray` moves the tray /
restore pill (center percents) or returns it to its default anchor with an
explicit null; `basketTrayColor` tints the tray / restore pill (explicit null
returns it to default). Preview spots and input-bar fields are partial the same
way: an
unmentioned preview/input-bar field keeps its stored value, and an explicit
null returns that preview to its default anchor or that input-bar field to its
default. Coordinates clamp to 0–100, unknown ids are dropped.

```ts
request = {
  version?: 1,
  spots?: Record<string, { x: number, y: number } | null>,
  basket?: string[],
  preview?: {
    terminal?: { x: number, y: number } | null,
    chat?: { x: number, y: number } | null,
    camera?: { x: number, y: number } | null,
  },
  inputBar?: {
    spot?: { x: number, y: number } | null,
    color?: "default"|"green"|"amber"|"pink"|"blue" | null,
  },
  trayHidden?: boolean,
  basketTray?: { x: number, y: number } | null,
  basketTrayColor?: "default"|"green"|"amber"|"pink"|"blue" | null,
}
```

## Shell layout (the UI Manager)

The whole shell's composition in one document: which page the app opens on,
transcript and canvas visibility, the terminal window's mode/font/folder,
the dock's list mode, and the avatar's skin/scale/mute. Menu order and chip
spots keep their own documents. `stored` is false while nothing has been
saved yet, so the client keeps its local values (and migrates them up).
Saves are partial and merge; enums are closed and numbers clamp (font size
10–20, orb scale to the orb's own limits). A pass `layout` order naming
`dock.mode` applies it through the dock dispatch seam
(`interface-robot:dock-command`): the dock opens showing that list —
`library` raises the tool library, `windows` the saved windows. Restoring
a stored document at boot only sets the mode (the dock stays put away
until its chip, a command, or an order raises it). The avatar's
`skin` and `scale` apply live to the mounted orb (events
`interface-robot:set-avatar-skin` / `:set-avatar-scale`); `muted`
stays the user's switch alone and can never come from a pass order.

### `getShellLayout` → `{ version, chat, canvas, terminal, terminalPage, canvasPage, dock, avatar, capabilities, stored }`

`terminalPage` belongs to the detached terminal page (`terminal.html`): its
`mode` (`small` window with controls vs `termux` clean fullscreen) and return
chip's `chipPos` (`{ x, y }` or `null` for the default spot). `localStorage`
there stays the instant-paint cache and migrates up when nothing is stored
yet (`stored` false) and the device has explicit local choices.
`canvasPage` is the same arrangement for the detached canvas page
(`/canvas`): `mode` (`solid` main screen vs `overlay` pass-through) and
its chip's `chipPos`, owned by that page and migrated up the same way;
the main stage's `canvas.hidden` above is a separate key.

`capabilities.placements` is the generic capability placement ledger for the
freeform canvas. Each entry is `{ capabilityId, surface, x, y, size, color,
label }`: `capabilityId` names a registered client capability descriptor or a
non-stage `CONTROL_REGISTRY` menu control id; `surface` is `"canvas"` (default;
rendered by a host layer **inside the canvas surface**, above the HTML creation,
clipped to the canvas bounds, with `x`/`y` relative to the canvas, and
hiding/moving with the canvas) or `"stage"` (always-on stage layer, stays
visible when the canvas is hidden); `x`/`y` are percents (0–100), `size` is the
control height in px (clamped 24–80), `color` is a hex accent (invalid values
fall back to `#3dff73`), and `label` overrides the descriptor label when
non-empty. The default placement is the real `transcript.toggle` control on the
`canvas` surface. Descriptor-backed controls render through `descriptor.current()`
and invoke the same capability id on tap; menu-control ids render the real menu
row component. There is no per-capability renderer branch. Entries with an
unknown capability id render nothing.

A Robot pass may place, update, or remove a placement by returning
`capabilityPlacements` on `drawFrame`/`placeOverlay`:
`{ op: "place" | "update" | "remove", capabilityId, surface?, x?, y?, size?,
color?, label? }[]`. `update` changes only the supplied fields (move, recolor,
resize, relabel, or change surface) and preserves omitted fields. Automatic
passes and intro/failed steps drop the order; controls are only placed or
changed on a user request.

User-only descriptors (the catalog's `permission.avatarSubset === false` ids:
`dock.library`, `dock.windows`, `avatar.muteOn`, `avatar.muteOff`) are
normalized to `surface: "stage"` server-side on every placement order — a
canvas surface or omitted surface is repaired to stage because only the user
tapping the host stage placement invokes them. Canvas slot HTML/JS and overlay
widget HTML/JS may never present them as controls: the server blocks authored
`data-capability="<user-only id>"` / `api.invokeCapability("<user-only id>")`
output, and if a pass returns that without a matching stage placement it drops
the slot/widget/placement output and replaces the narration with an honest
nothing-changed line (the canvas is left unchanged, and the client marks any
legacy authored DOM button `data-capability-blocked="user-only"` /
inactive/disabled). The bridge fence is unchanged: canvas, agent, and observer
callers are refused; only caller `"user"` on a host stage placement may invoke.

User-only stage placements render in the App-root host layer (`data-host-slot-layer`, fixed `z-[75]`, above overlay widgets `z-[65]` and below the approval dialog `z-[80]`), never inside the authored canvas or an overlay widget. The host owns label, state, and styling: user-only placements are normalized to `surface: "stage"`, host size steps of 44px/56px (44px minimum touch target), and the semantic accent tokens (`accent`, `pin`, `danger`, `neutral` mapped to `theme.css` variables — raw model hex colors/CSS are ignored). Controls clamp inside reserved viewport bounds (8px edges, 96px bottom reserve clear of the input bar/tab strip). Activation requires a trusted user gesture (`event.isTrusted`); synthetic `.click()` events are ignored with an honest notice and no state change. Authored CSS is scoped to its own `[data-ov-root]` root; host-targeting selectors and global `html`/`body`/`:root` rules or `@import` are rejected, and inline `<style>`/`<link>` tags in authored HTML are stripped.

The avatar mute pair is the first formal UI Manager-declared host-slot piece. Its entries in `shell_layout.capabilities.placements` are canonical five-field declarations only: `{ capabilityId, surface: "stage", accent: "accent" | "pin" | "danger" | "neutral", size: "md" | "lg", zone: "top-left" | "top-center" | "top-right" | "middle-left" | "center" | "middle-right" | "bottom-left" | "bottom-center" | "bottom-right" }`. There is no stored label, color, HTML/CSS/JS, or x/y for a host slot: the host resolves the label from the descriptor, reads live state from `descriptor.current()`, and persists state in the existing `shell_layout.avatar.muted` ledger. Server normalization rejects/drops declarations carrying extra keys, raw CSS/HTML or hex values, unknown/non-user-only ids, or duplicates; generic non-user-only placements keep the existing `{capabilityId,surface,x,y,size,color,label}` shape. Robot `capabilityPlacements` remains the placement-order channel: user-only ops are mapped to the canonical declaration (x/y → zone, px size → `md`/`lg`, color → semantic accent, label ignored) and never pre-mute. No new table or migration is required.

### Overlay widgets in Robot passes

Every `drawFrame` / `placeOverlay` prompt carries the current overlay widgets as
compact JSON `[{id,name,label,capabilityId,x,y,size,hidden}]` (read from the
separate `overlay_widgets` ledger, so widgets survive canvas replacement/hide/
modals/reload; `capabilityId` is `null` for general-purpose widgets). The guide
tells the Robot to distinguish the **canvas creation** (HTML/CSS/JS slots in
`canvas_state`/`canvas_tabs`) from an **overlay widget** (a row in
`overlay_widgets`): a request to "create a widget" / "create a game widget"
authors freeform HTML/CSS/JS into a **new overlay_widgets row**, never the
canvas; an edit request naming an existing widget updates that row by its
existing id and never creates a duplicate canvas piece or duplicate widget.

A Robot pass may return `overlayWidgetOps` (max 10) on
`drawFrame`/`placeOverlay`:

```ts
op = {
  op: "create" | "update" | "hide" | "remove",
  id?: number,                    // required for update/hide/remove
  name?: string (1-80),          // unique; create requires it
  capabilityId?: string | null,  // optional: omit/null = general-purpose widget;
                                   // a present id is validated server-side
  slotsJson?: string,            // JSON {"html","css","js"} under SLOT_CAPS (whole)
  slots?: {                       // granular update: one slot or exact snippet
    html?: { mode: "keep" | "replace" | "patch", code?: string, find?: string },
    css?:  { mode: "keep" | "replace" | "patch", code?: string, find?: string },
    js?:   { mode: "keep" | "replace" | "patch", code?: string, find?: string },
  },
  x?: number, y?: number,        // percents 0-100 (clamped)
  size?: number,                  // 24-80 scale input (44 = 1x), whole widget
  color?: string,                // hex; clamped/normalized
  label?: string (0-80),
  hidden?: boolean,              // hide op only, default true
}
```

The host applies the ops **server-side** and reports the outcome as
`overlayWidgetOps: [{ op, id, ok, error? }] | null` on the response (a
failed op never aborts the others and never changes a row). `update`, `hide`,
and `remove` target an existing row by `id`, or by an exact widget `name`
resolved through the deterministic widget index when `id` is omitted; `hide`
only sets `hidden`, while `remove` deletes the row.

The Robot prompt also carries `CURRENT OVERLAY WIDGET CODE`: for each widget
whose serialized `slotsJson` fits under the deterministic prompt cap
(`OVERLAY_WIDGET_SLOTS_PROMPT_CAP`, 12,000 chars across widgets; widgets named
in the instruction are prioritized, then id ascending), the exact current
`slotsJson` plus its `color`. Widgets over the cap are named as omitted so the
Robot never guesses a `find` snippet. `color` is only the chrome/title-bar
border and drag-handle accent — it never changes authored HTML/CSS/JS content;
content, body, button, game, text, and layout changes must be a `slots`
patch/replace or full `slotsJson`. A loose style request (“change it blue”)
defaults to the authored body; `color` is only for an explicit handle/frame/
chrome request.

When `overlayWidgetOps` contains a failed op, the server reconciles the
pass narration/voice: all failed → an honest nothing-changed reply naming the
error; partial → the model's reply qualified with the failure; the client also
shows a `Widget edit failed: …` notice. All ok → unchanged. If an instruction
names an existing widget but the model returns canvas `slots` edits with no
widget op, the canvas edits are dropped, the response `slots` are keep-edits,
`slotNotes` carries the reason, the narration states nothing was changed on the
canvas, and the client surfaces it as an error notice — no duplicate canvas
creation is saved or rendered. `update` preserves
every omitted field; `create` is refused when a widget with the same name
already exists or the 30-widget cap is reached. `update` may carry `slots`
instead of whole `slotsJson`: `mode: "replace"` replaces just that slot,
`mode: "patch"` replaces one exact `find` snippet with `code` inside that slot
and preserves every other slot/field. A stale patch (`find` missing) or
ambiguous patch (`find` appearing more than once) fails that op with an honest
`{ok:false, error}` naming the slot and changes nothing — it never silently
rewrites the whole widget. Supplying both `slotsJson` and `slots` is refused. General-purpose widgets (a
game, timer, notes, etc.) have **no `capabilityId`** — omit it or send null; a
present id is validated server-side against the deterministic registry (all
registered capability descriptor ids plus non-stage `CONTROL_REGISTRY` control
ids, `client/src/overlay-widget-registry.ts`). Automatic passes (drawFrame
without an instruction), intro-only passes, and failed steps cannot mutate
widgets — their ops are dropped and the response field is null. There is no
avatar index for widgets yet.

Authored HTML buttons may invoke capabilities with
`<button data-capability="<id>">…</button>`; a JS slot may call
`api.invokeCapability(id, params)` for the same host bridge. Both run through
the bridge as caller `"canvas"`: only descriptor-backed ids work, the caller is
subject to the descriptor's subset and explicit-ask gates, and the host writes
`aria-pressed` / `data-capability-active` back and fires
`interface-robot:capability-state`. Today the registered descriptor ids are
`transcript.show`, `transcript.hide`, `transcript.toggle`, `chat.show`,
`chat.hide`, `canvas.show`, `canvas.hide`, `menu.open`, `menu.close`,
`inputbar.hide`, `inputbar.show`, `preview.terminal.open`,
`preview.terminal.close`, `preview.chat.open`, `preview.chat.close`,
`preview.camera.open`, `preview.camera.close`, `basket.tray.hide`,
`basket.tray.show`, `dock.open`, `dock.close`, `dock.library`,
`dock.windows`, `terminal.show`, `terminal.putAway`, `tracking.off`,
`camera.flashOff`, `panels.show`, `panels.hide`, `captures.open`,
`captures.close`, `history.open`, `history.close`, `tracking.handOcclusionOff`,
`tracking.autoLabelOff`, `voice.canvasOff`, `voice.chatOff`, `clipboard.on`,
`clipboard.off`, `chatmap.show`, `chatmap.hide`, `feed.pause`, `feed.resume`, `avatar.muteOn`, and `avatar.muteOff`. For
`avatar.muteOn` / `avatar.muteOff` are user-only fenced (`avatarSubset:false`): canvas, agent, and observer callers are refused; only caller `"user"` (user surface / stage placement) can invoke, and the mute persists in `shell_layout.avatar.muted` (the Robot's layout order still has no `avatar.muted` field). While muted, the orb suppresses all bubbles (automated, model, and observer) as well as voice; unmuting restores normal bubbles. Drag drop and programmatic move end give a simple bounce with no canned position bubble, and the position zone stays in the model's self-state context only. The user-only ids (`dock.library`, `dock.windows`, `avatar.muteOn`, `avatar.muteOff`) cannot be authored as slot or overlay-widget controls at all: the server blocks `data-capability` / `invokeCapability` output for them and routes real placement through `capabilityPlacements` with `surface: "stage"` (see the placements section above). `feed.pause` / `feed.resume` are paired over the live feed's running state (session-only) and obey the explicit off-feed rule: when `source === "none"`, both descriptors are inactive and invoking either is an honest no-op — it never wakes the camera or starts a feed. For `transcript.toggle`, `active=true`
means transcript shown/ON and `active=false` means hidden/OFF. Authored CSS
should derive its ON/OFF label and animation
only from `[data-capability-active="true"|"false"]` / `aria-pressed` (or the
`interface-robot:capability-state` event), never from a locally guessed state
variable. A non-descriptor id (including a menu-control placement id such as
`panels` or `approval-gates`) fails with `Unknown capability "<id>".` and
changes nothing; those ids work only through the placement ledger's real
menu-row renderer until a descriptor is registered.

```ts
request = {}
response = {
  version: 1,
  chat: { page: "canvas" | "chat", transcriptHidden: boolean },
  canvas: { hidden: boolean },
  terminal: { fullscreen: boolean, termux: boolean, fontSize: number, cwd: string },
  terminalPage: { mode: "small" | "termux", chipPos: { x: number, y: number } | null },
  canvasPage: { mode: "solid" | "overlay", chipPos: { x: number, y: number } | null },
  dock: { mode: "windows" | "library" },
  avatar: { skin: "orb" | "retro" | "3d", scale: number, muted: boolean },
  capabilities: {
    placements: Array<
      | {
          capabilityId: string,
          surface: "stage",
          accent: "accent" | "pin" | "danger" | "neutral",
          size: "md" | "lg",
          zone: string
        }
      | {
          capabilityId: string,
          surface: "canvas" | "stage",
          x: number,
          y: number,
          size: number,
          color: string,
          label: string
        }
    >,
    previewShells: Array<{
      kind: "terminal" | "chat" | "camera",
      surface: "stage",
      accent: "accent" | "pin" | "danger" | "neutral",
      size: "md" | "lg",
      zone: "home" | "top-left" | "top-right" | "bottom-left" | "bottom-right" | "center"
    }>,
    chromePieces: Array<{
      kind: "transcript" | "inputbar",
      surface: "shell",
      accent: "accent" | "pin" | "danger" | "neutral",
      size: "md" | "lg",
      zone: "home"
    }>,
  },
  stored: boolean,
}
```

`capabilities.previewShells` is the formal UI Manager declaration for the
terminal/chat/camera preview host primitive. Each entry may carry only
`kind`, `surface: "stage"`, `accent`, `size`, and `zone`; the host resolves
the label from the kind (`Terminal` / `Chat` / `Camera`), reads the live open
state (`previewTerminalOpen` / `previewChatOpen` / `previewCameraOpen`), and
persists the card's moved spot in the existing `chip_arrangement.preview`
document (a persisted spot overrides the declaration's `zone` fallback). Raw
CSS/HTML, hex colors, unknown kinds, and extra keys are rejected. The existing
`preview.<kind>.open` / `preview.<kind>.close` descriptors remain the
capability surface; `fullscreen` / `move` are fixed host command-table actions
for the declared kind (never declaration-supplied command ids), and the
camera preview stays feed-only (blank with no video / no `getUserMedia` when
there is no feed or the feed is hidden). One camera viewpoint is enforced
host-side: while the declared camera preview is mounted, the stage feed
wrapper is hidden (`visibility: hidden`; the media element keeps playing and
tracking keeps running) with a `Camera preview open · stage feed hidden`
notice, and `preview.camera.fullscreen` closes the preview before handing off
to the canvas page. When the instruction explicitly forbids turning the
camera on (`instructionForbidsCameraOn`), `gatedCameraOrder` deterministically
suppresses every camera-wake order from the Robot pass; a direct preview ask
without that qualifier may still order the camera on and is required to
announce it honestly.

`capabilities.chromePieces` is the formal UI Manager declaration for host-rendered shell chrome. It accepts two kinds, `transcript` and `inputbar`, each with exactly five closed fields: `{ kind: "transcript" | "inputbar", surface: "shell", accent: "accent" | "pin" | "danger" | "neutral", size: "md" | "lg", zone: "home" }`. No label, text, placeholder, HTML/CSS/JS, hex color, command id, or pixel coordinates are accepted. Extra keys, invalid tokens, unknown kinds, and duplicate kinds are rejected/dropped. Missing `chromePieces`, an explicit empty list, or a list with only invalid declarations normalizes to both defaults: `{ kind: "transcript", surface: "shell", accent: "accent", size: "md", zone: "home" }` and `{ kind: "inputbar", surface: "shell", accent: "accent", size: "md", zone: "home" }` — neither mandatory piece can be removed by an empty or invalid declaration.

`client/src/App.tsx` resolves both declarations. The transcript primitive renders in a host-owned `data-chrome-piece="transcript"` section with `data-chrome-piece-surface`, `-accent`, `-size`, `-zone`; `accent` maps to `theme.css` variables (`accent`, `pin`, `danger`, `neutral`), `size` maps to `md` = 11rem (`max-h-44`) or `lg` = 16rem (`max-h-64`), and `zone: "home"` stays docked above the input bar. `shell_layout.chat.transcriptHidden` remains the persisted visibility state, `chatLog` stays session-only (12-entry cap), and entry status/sources/retry/listen remain host-owned.

The input bar is a mandatory host primitive at the bottom layer. Its form and restore pill carry `data-chrome-piece="inputbar"` and the same `surface`/`accent`/`size`/`zone` attributes. The host owns text, send, voice/interim, routing, focus, keyboard, menu and accessibility behavior. `size` maps to `md` = 560px (max 92vw) or `lg` = 680px (max 96vw); `accent` maps to `theme.css` variables and is the canonical accent source: legacy `chip_arrangement.inputBar.color` stays stored but never overrides the declaration (it is cleared when a declaration lands), while `chip_arrangement.inputBar.spot` remains the persisted drag position; transparent background and drag/recolor paths are preserved, and `inputbar.recolor` maps legacy tint names onto the declaration accent. Hiding remains session/descriptor state (`inputbar.hide` / `inputbar.show`), never declaration removal. Robot `layout.chromePieces` uses the same strict five-field declaration for both kinds; automatic draws and intro/failed steps drop layout orders, and empty/invalid Robot orders change nothing. Transcript/input-bar size, accent or declaration asks inject the exact shape, token meanings (`pin` is the amber accent token, not a position; `zone:"home"` only), and current declarations; canvas/widget substitutions are dropped and a missing valid order is replaced with an honest nothing-changed narration.

### `saveShellLayout` → same · persists to `shell_layout`

```ts
request = { ...same sections, every field optional }
```

## Dock

### `saveDockWindow` → `{ id: number }` · persists to `dock_windows`

Saves one window into the orb dock: name, slots serialized as JSON, and its
pre-generated animated thumbnail (glyph, color, animation).

```ts
request = { name: string (1–80),
            list: "windows" | "library" (default "windows"),
            slotsJson: string (2–80_000),
            thumbGlyph: string (1–8), thumbColor: string (/#[0-9a-fA-F]{6}/, default "#3dff73"),
            thumbAnim: "none" | "bob" | "spin" | "pulse" | "sway" | "blink"
                     | "drift" | "bounce" | "dance" | "wave" | "wobble" (default "pulse") }
```

`list` files the window into one of the dock's two lists: the
saved-windows list (dropped on the orb) or the tool library (dropped on
the tool, the orb's tool form).

The agent can ask for the same save by chat or voice: `drawFrame` /
`placeOverlay` responses may carry `dockSave: { list: "windows" |
"library" } | null` — "save this to the dock" files the current canvas
window in the saved-windows list, "save this to the tools" / "save this
to the tool library" files it in the tool library. The client carries it
out through this same `saveDockWindow` path (the manual drag uses it
too); `cleanDockResult` validates the list name server-side. Note the
wording trap: the built-in apps are tools to open and operate, while
"save to the tools" files the window — never a `libraryAction`.

### `listDockWindows` → `{ entries: [{ id, name, slotsJson, thumbGlyph, thumbColor, thumbAnim, list, createdAt }] }`

Lists dock windows, newest first, with slots JSON for restoring and the
thumbnail.

```ts
request = { limit: int+ (≤100, default 60) }
```

### `deleteDockWindow` → `okResponse`

Deletes one saved window from the orb dock.

```ts
request = { id: int+ }
```

### `updateDockWindow` → `{ id: number }` · persists to `dock_windows`

Updates one saved window **in place** — name, slots JSON, thumbnail — on
the very row it was saved as. This is the update path for a window restored
from the dock: restoring links the canvas window to its dock row, and the
client writes edits back through this action automatically.

```ts
request = { id: int+, name: string (1–80), slotsJson: string (2–80_000),
            list: "windows" | "library" (optional — a put-away drop files/moves
              the row; automatic edit syncs omit it and never move a window),
            thumbGlyph: string (1–8), thumbColor: string (/#[0-9a-fA-F]{6}/, default "#3dff73"),
            thumbAnim: "none" | "bob" | "spin" | "pulse" | "sway" | "blink"
                     | "drift" | "bounce" | "dance" | "wave" | "wobble" (default "pulse") }
```

### `updateDockWindowThumb` → `okResponse` · persists to `dock_windows`

Changes one saved dock window's thumbnail (glyph, color, animation),
leaving its name and saved JSON untouched.

```ts
request = { id: int+, thumbGlyph: string (1–8),
            thumbColor: string (/#[0-9a-fA-F]{6}/),
            thumbAnim: "none" | "bob" | "spin" | "pulse" | "sway" | "blink"
                     | "drift" | "bounce" | "dance" | "wave" | "wobble" }
```

## Settings

### `getApprovalGates` → `{ enabled: boolean }`

Returns the approval-gates setting: `enabled: true` (the default) means
the agent asks before external / computer actions (edits, shell, web,
browser); `false` means it runs them without asking. Capability routing
reads this (`loadApprovalGates` in `server/src/actions/settings.ts`)
before deciding whether to ask.

```ts
request = {}
```

### `setApprovalGates` → `{ enabled: boolean }` · persists to `approval_gate_state`

Saves the Settings toggle's choice server-side so it survives sessions.

```ts
request = { enabled: boolean }
```

### `getSupervisorStatus` → supervisor report · read-only, nothing persisted

Returns the supervisor's typed status report: per supervised piece
(`main`, `terminal`) the pidfile record, whether the PID is alive, its
classified state (`ok`, `stale`, `stale+orphan`, `unhealthy`, `orphan`,
`down`, `asleep`, `pid-mismatch`), and port health, plus the sidecar and
brain reachability. `ok` is true only when every piece is healthy or
intentionally asleep and the sidecar answers. This is a display
projection: it starts, stops, and signals nothing, and writes no state —
lifecycle stays behind the supervisor's gated shell/MCP commands.

```ts
request = {}
response = {
  version: 1,
  pidfiles: string,
  ok: boolean,
  pieces: [{ piece, pid, port, alive, state, health }],
  sidecar: { url, reachable, status?, error? },
  brain: { url, reachable, status?, error? } | { configured: false },
}
```

## Terminal

### `listTerminalSessions` / `openTerminalSession` / `closeTerminalSession`

Control plane for the terminal window: session registry metadata
(id, title, command, cwd, owner, state, cols, rows) in
`terminal_registry`. Live PTYs run only behind the terminal-host seam
(`server/src/actions/terminal-host.ts`; stub in main reports unavailable,
the laptop branch implements the real host + WS `/terminal/:sessionId`
data plane documented in `server/src/actions/terminal.ts`).

## Overlay widgets (foundation)

The persistent overlay-widget ledger: floating widgets that live above canvas
creations and the captures/history modals, stored in `overlay_widgets`
(migration 0018) — separate from `canvas_state` / `canvas_tabs` so they
survive canvas replacement, a hidden canvas, open modals, and reload until
explicitly hidden or removed. Rendered by `client/src/overlay-widget-layer.tsx`
at App root: fixed inset-0 `z-[65]`, `pointer-events-none` on the layer with
`pointer-events-auto` children, above captures/history/menu (`z-[60]`) and
below the orb (`z-[70]`). Each widget has a unique
`data-ov-root="widget-<id>"` and never claims `id="ov-root"`.

```ts
overlayWidget = {
  id: number,
  name: string (1–80),
  capabilityId: string | null,   // null = general-purpose widget (no capability)
  slotsJson: string,             // JSON { html, css, js } under SLOT_CAPS
  x: number (0–100), y: number (0–100),
  size: number (24–80),          // whole-widget scale input: 44 = 1x (24→0.55x, 80→1.82x)
  color: string (hex), label: string (0–80),
  hidden: boolean,
  createdAt: string, updatedAt: string,
}
```

### `listOverlayWidgets` → `{ widgets: overlayWidget[] }` · read-only

Lists every widget, oldest first.

### `saveOverlayWidget` → `overlayWidget` · persists to `overlay_widgets`

Creates (omit `id`, capped at 30 widgets) or updates (pass `id`) one widget.
`capabilityId` is OPTIONAL: omitted/null (stored as `""`, returned as `null`)
marks a general-purpose widget (game/timer/notes) with no capability; a present
id is validated server-side against the deterministic registry: registered
capability descriptor ids plus non-stage `CONTROL_REGISTRY` control ids
(`client/src/overlay-widget-registry.ts`). `slotsJson` must parse as
`{ html, css, js }`, each under `SLOT_CAPS` (36,000 / 24,000 / 48,000), not
all empty, and at most 216,000 serialized chars. `x`/`y` clamp to 0–100; `size`
clamps to 24–80 and is the whole-widget frame/content scale input (44 = 1×) —
the drag handle stays a fixed 44px and authored content fills the frame at
phone width; invalid colors fall back to `#3dff73`. Update preserves omitted
fields (including `capabilityId`).

```ts
request = { id?: number (int > 0), name: string, capabilityId?: string | null,
            slotsJson: string, x?: number, y?: number, size?: number,
            color?: string, label?: string }
```

### `hideOverlayWidget` → `overlayWidget` · persists to `overlay_widgets`

Explicitly hides (default `hidden: true`) or shows (`hidden: false`) one widget.
Hidden widgets stay stored and survive canvas replacement/reload; only this
explicit call changes the flag.

```ts
request = { id: number (int > 0), hidden?: boolean (default true) }
```

### `removeOverlayWidget` → `okResponse` · persists to `overlay_widgets`

Permanently deletes one widget's definition, target id and placement.
Idempotent.

```ts
request = { id: number (int > 0) }
```


## Web Push notifications

The PWA uses standard Web Push with VAPID. The main service worker (`/sw.js`) owns `push`, `notificationclick` (opens the deep link only; never approves), and `pushsubscriptionchange`. Browser subscription endpoints are stored in the shared `push_subscriptions` table (migration 0019). VAPID env: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (private key never leaves the server). There is one general notify API with an extensible category enum whose first values are `opencode.approval`, `opencode.done`, `opencode.failed`; OpenCode's `/api/event` stream plus `GET /api/permission/request` reconcile feed it. Approval notifications deep-link to the app's manual approval surface; no action or service-worker path auto-approves.

### `getPushPublicKey` → `{ publicKey, configured }` · read-only

Returns the base64url VAPID public key (or `null`) and whether push is configured. The private key is never returned.

```ts
request = {}
response = { publicKey: string | null, configured: boolean }
```

### `subscribePush` → `{ ok: true, id }` · persists to `push_subscriptions`

Upserts a browser subscription by endpoint. The endpoint must be an HTTPS URL on a supported push-service host (Chrome/FCM, Mozilla, Apple, Windows); `keys.p256dh` and `keys.auth` are required. Capped at 10 subscriptions.

```ts
request = { endpoint: string, expirationTime?: number | null,
            keys: { p256dh: string, auth: string }, label?: string }
response = { ok: true, id: number }
```

### `unsubscribePush` → `okResponse` · persists to `push_subscriptions`

Deletes one stored subscription by endpoint.

```ts
request = { endpoint: string }
```

### `notify` → `{ ok: true, sent, failed, pruned }` · Web Push fan-out

Validates and sends one notification to every stored subscription. `category` is an extensible enum (`opencode.approval` | `opencode.done` | `opencode.failed`). `deepLink` must be a same-origin path (single leading `/`). `actions` are at most two navigation-only buttons — action ids that try to approve/deny are refused. Dead push endpoints (404/410) are pruned and counted. No secrets are carried in the payload.

```ts
request = {
  category: "opencode.approval" | "opencode.done" | "opencode.failed",
  title?: string, body?: string, deepLink?: string,
  actions?: [{ action: string, title: string }],
  data?: Record<string, unknown>,
}
response = { ok: true, sent: number, failed: number, pruned: number }
```

### `listOpenCodeApprovals` → `{ requests }` · read-only proxy

Calls OpenCode `GET /api/permission/request` server-side (using `BRAIN_URL`/`BRAIN_TOKEN`, never exposing the token) and returns the real pending `Permission.Request` rows (`id`, `sessionID`, `action`, `resources`, optional `save`, `metadata`, `source`, `message`).

### `replyOpenCodePermission` → `okResponse` · manual decision proxy

Forwards exactly the user-tapped decision to OpenCode `POST /api/session/{sessionID}/permission/{requestID}/reply` as `{ decision, message }`. `decision` is `"once"` (this request only), `"always"` (approve and save the proposed durable project rule), or `"reject"` (reject this and every other pending permission request in that session). Never called automatically by a notification tap or the service worker.

```ts
request = { sessionID: string, requestID: string,
            decision: "once" | "always" | "reject", message?: string }
```
