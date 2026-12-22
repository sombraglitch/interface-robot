# Tracking / camera detachment audit (2026-12-22)

Environment: a Linux computer (details discovered locally), Bun server on
127.0.0.1:3000 (confirmed up, HTTP 200), client served from `client/dist/`,
phone as the display over the tailnet door per the roadmap. This audit was
read-only against the code and the running server: no mutating probes, no
live data touched. `bun run typecheck` passes and `scripts/privacy-check.sh`
reports the tracked tree clean.

The question, from `docs/roadmap.md` (current position, 2026-12-21): tracking
is one of the pieces that will separate, and before the shell each piece gets
a seam audit (render paths, who owns the state, which copy is live), like the
canvas chip audit.

## TL;DR

- **One copy, in the main app document.** The camera stream, every tracker
  engine, the track store, noticing, targeting, sections, and the look all
  live in the robot page (`App.tsx` through `use-camera.ts`,
  `use-trackers.ts`, `use-reaction.ts`, `use-sections.ts`, `use-look.ts`,
  `use-passes.ts`). The server holds **no** camera or tracking session state:
  it receives frames, tracks, targeting, and camera state as arguments to a
  stateless pass, and persists only captures.
- **The camera itself cannot detach to the server.** `getUserMedia`, the
  `<video>` element, the torch constraint, and the section microphone are
  device APIs of whichever browser has the hardware. Detaching tracking means
  moving the *compute* and/or the *track store*, never the camera.
- **The tracker's outputs are already detachment-shaped.** The engine speaks
  `Track[]`, `BodyParts`, and `BodyPose` in processing-frame pixels; the agent
  boundary speaks the 0-1000 grid. A detached engine needs the processing
  frame in and those values out, nothing else.
- **The real seams are elsewhere:** the processing loop writes `procSize`
  back into App state, `trackingOn` is a second state kept equal to
  `activeTracker === "objects"` by hand in three places, the camera stream
  has an implicit single-owner rule, and same-origin `localStorage` settings
  would be shared (and raced) by any second document running an engine.
- **Recommended order:** worker-first (same document, main-thread relief),
  then a track-store port other documents can read. A full tracking *app*
  that owns the camera is only justified if the camera is physically at that
  document's device.

## 1. Ownership map

| Piece | Owner today | Where | Live copies |
| --- | --- | --- | --- |
| Camera stream, facing, torch, mirror mode, feed elements | `useCamera` | `client/src/use-camera.ts` | 1 stream, 1 video + 1 photo element |
| Processing frame (320px canvas) | object loop | `use-trackers.ts` (processing effect) | 1 |
| Object detector engine | `useTrackers` (lazy) | `objectdetect.ts` | 1 instance |
| Hand/face landmark engine | `useTrackers` (lazy) | `pose.ts` | 1 instance |
| Full-body pose engine | `useTrackers` (lazy) | `bodypose.ts` | 1 instance |
| Track store | React state `tracks` | `use-trackers.ts` | 1 (+ its ref mirror) |
| Hand/face parts, pose parts | React state | `use-trackers.ts` | 1 each (+ ref mirrors) |
| Noticing | `NoticeWatcher` | `notice.ts`, driven by the object loop, owned by `useReaction` | 1 |
| Reaction / avatar line | `useReaction` | `use-reaction.ts` | 1 |
| Targeting config | App state, written by passes | `App.tsx`, `use-passes.ts` | 1 (+ ref) |
| Live labels, focus, narration | App state | `App.tsx` | 1 each |
| Section capture + sound meter | `useSections` | `use-sections.ts` | 1 engine, 1 meter |
| Look action (hidden still) | `useLook` | `use-look.ts` | 1 |
| Agent passes / payload builders | `usePasses` | `use-passes.ts` | 1 |
| Server camera actions | `cameraActions` | `server/src/actions/camera.ts` | stateless per request |
| Persisted stills | `captures` table + blobs | `schema.ts`, `blobs.ts` | durable, not live |
| Detached canvas document | `canvas-main.tsx` | separate document | **no** camera/tracks |
| Detached avatar document | `avatar-main.tsx` | separate document | directives only |
| Detached dock / terminal | `dock-main.tsx`, `terminal-main.tsx` | separate documents | no camera |

The detached documents are separate *views*: the canvas slot api there
explicitly returns empty tracks and body parts ("no camera, so no tracks or
body parts"), the avatar receives reaction/intro directives over the sidecar
bridge and performs them, and the dock/terminal never touch the feed. The
avatar is the face, never the worker: all detection happens in the main app.

## 2. Data flow (the one pipeline)

1. **Feed.** `useCamera` opens the device stream into `videoRef` (or a picked
   photo into `imgRef`, or a picked video into the same video element) and
   publishes `source` / `running` / `facing` / `feedHidden` / `torch`.
2. **Processing.** The object loop draws the feed into a 320×N canvas every
   110 ms while tracking is on (250 ms when only noticing), runs the
   `ObjectDetector` a few times a second (200 ms tracking / 300 ms noticing),
   runs the edge detector every tick, merges both (`mergeDetections`, capped
   at 3), feeds the `Tracker` while `trackingOn`, and always feeds the
   `NoticeWatcher` while noticing.
3. **Other trackers.** The hand/face loop and the body-pose loop each run at
   120 ms, but only while that tracker is the active one (one at a time).
4. **State.** `tracks`, `bodyParts`, `poseParts`, and their statuses become
   React state; ref mirrors exist for the timer callbacks.
5. **Render.** A single 2D canvas effect draws rectangles, numbers, targeting
   lock-ons, body/hand guides, the pose skeleton, and drawn marks; a rAF loop
   draws the hand-occlusion canvas; HTML cards (live labels, pins, zoom) and
   stage chips follow the same state.
6. **Passes.** `usePasses` snapshots the frame (plain or composite) and builds
   the payloads: tracks in the 0-1000 grid, body/pose in the grid, targeting,
   camera state, tracking gate, active tracker. `POST /actions` carries them.
7. **Orders back.** A pass may return `tracking`, `tracker`, `camera`, or
   `targeting`; the client applies them through `applyTrackingOrder`,
   `applyTrackerOrder`, `applyCameraAction`, and `applyTargeting`. The server
   never holds the result.
8. **Persistence.** Only stills persist (`saveCapture`, `saveProofCapture`,
   `saveLookCapture`, plus region Q&A history). Tracks, targeting, labels,
   and sections are session-only.

## 3. Render paths

| Surface | Source state | Notes |
| --- | --- | --- |
| Feed video / photo | `useCamera` refs, `fit` | Cover-fit; selfie mirrors with a CSS transform. Mirror mode sets the wrapper `visibility: hidden` so the stream keeps decoding. |
| 2D tracking canvas | `tracks`, `targeting`, `bodyParts`, `poseParts`, `drawings`, `activeTracker` | One effect; `procToStage` converts processing pixels to stage pixels. |
| Hand occlusion canvas | `bodyParts.hands` + raw video | rAF loop, z-16, clipped hand silhouette; never blocks touches. |
| Live label cards / pins | `liveLabels`, `pins`, `tracks` | HTML, `cardLeft` handles the selfie mirror. |
| Zoom view | one track + `cropRegion` | Re-crops at 300 ms. |
| Tracker chip / camera chip / feed-hidden banner | `activeTracker`, `source`, `feedHidden` | Stage UI, outside the feed transform. |
| Panels inspector | `activeTracker`, `targeting`, `trackingOn`, `tracks` | Read-only summary plus the tracking-off button. |
| Overlay slot api (main app) | `buildTracksForSlot`, `buildBodyPayload` | 0-1000 grid, per-tab script scope. |
| Overlay slot api (detached canvas) | none | Returns empty tracks/body by design. |

## 4. Which copy is live

Exactly one engine and one store are live: the main app document. Every
"second copy" is a ref mirror of the same owner's state, written on the same
render:

| State | Mirrors | Single writer |
| --- | --- | --- |
| `tracks` | `tracksRef` | `setTracks` in the object loop / resets |
| `trackingOn` | `trackingOnRef`, and the `activeTracker` pair | the tracker switch + scene resets |
| `bodyParts` / `poseParts` | `bodyPartsRef` / `posePartsRef` | the landmark loops |
| `targeting` | `targetingRef` | `setTargeting` |
| `procSize` | `procSizeRef` | the object loop's sizing block |
| `source` / `facing` / `feedHidden` / `torchOn` | matching refs | `useCamera` |

The rule a detachment must preserve: a ref mirror is only a synchronous read
of the one owner's state. It must never become a second writer.

## 5. Invariants and seams

- **The gate invariant.** `trackingOn` is true exactly while
  `activeTracker === "objects"` (the switch enforces it). It is written in
  `setActiveTrackerRef`, and reset to off in `resetScene` /
  `clearSceneOnStop` together with `activeTracker = "off"`.
- **One tracker at a time.** Hands and Body loops return early unless they
  are the active tracker; the object loop is gated by `trackingOn` (or the
  noticing exception).
- **Tracking is off by default** on a fresh feed; the agent or the user turns
  it on.
- **One camera owner.** Start/stop/flip/hide/wake/sleep all go through
  `useCamera`. The look action is the only autonomous waker, and its charter
  says it never wakes a sleeping camera unasked. Sections open a
  **mic-only** stream while the camera stream is video-only; there is still
  one mic and one voice at a time.
- **The pixels stay local** except the stills a pass already sends to the
  brain (frame snapshots, crops, section stills).
- **The agent boundary.** 0-1000 grid, 3 tracks, 3 targeting targets, the
  same pass fields, the same 45 actions.
- **Honesty.** Detector labels only when the model said so; edge-only tracks
  carry no label; no fake hands, skeleton, or objects; section sound is
  measured, never heard, and there is no transcription.

## 6. Findings, ranked

1. **Main-thread contention is the real cost.** Edge detection, MediaPipe
   inference, the occlusion rAF loop, and the composite snapshot (DOM
   rasterization) all share the main thread. The code comments already admit
   tracker ticks queue behind the snapshot. This is the strongest case for
   detaching the compute into a worker.
2. **`trackingOn` is a second state kept in sync by hand.** Three sites must
   stay in step (`setActiveTrackerRef`, `resetScene`, `clearSceneOnStop`). A
   detached tracker that reports its own mode would desync unless the two
   are collapsed into one reducer or `trackingOn` is derived from
   `activeTracker` first.
3. **The camera stream's single-owner rule is implicit.** `useCamera` owns
   it, but the look action mutates facing/feed-hidden through refs and
   sections opens another (audio) stream. A separate tracking document that
   called `getUserMedia` would be a second camera consumer; phones are
   notoriously unreliable with concurrent camera streams.
4. **Same-origin settings are shared.** React on/off and section mode/length
   live in `localStorage`; any second document on the origin would read and
   write the same keys. A detached engine needs one settings owner and a
   read-only view for the rest.
5. **`procSize` flows both ways.** The object loop *consumes* `srcSize` and
   *writes* `procSize` into App state (`setProcSize`), while every payload
   builder (`buildTracksPayload`, `buildBodyPayload`) reads `procSizeRef`.
   Detaching the loop means the processing dimensions must still reach the
   main document's builders.

Lower-priority notes:

- **Photo caching.** The detector engines cache by image `src` + size; a
  detached engine must receive a stable key or it re-runs on every still.
- **The detached canvas api stays honest.** It returns empty tracks today;
  if tracking detaches, that document should only gain tracks if it is
  meant to have them, through an explicit port, not by accident.
- **Sections and tracking already coordinate** through `sectionsEngaged`
  (`liveMode && running && trackingOn && moving feed`); a detached tracker
  must keep the frame loop's stand-down and the one-pass-at-a-time rule.

## 7. Detachment options

**A. Worker-first (recommended first slice).** Move the detectors and the
pure smoothing (`detectBoxes`, `ObjectDetectorEngine`, `LandmarkTracker`,
`PoseEngine`, `Tracker`, `NoticeWatcher`) into a worker. The main document
keeps the camera, the `<video>` element, and all React state. Frames go in as
`ImageBitmap` / `OffscreenCanvas` at the existing 320px processing size;
`Track[]`, `BodyParts`, and `BodyPose` come out. Preconditions: verify
MediaPipe tasks-vision runs in a worker with the pinned wasm CDN; keep
monotonic timestamps; transfer frames rather than copy; keep the same caps
and the same payload shapes. The camera never moves and there is still one
engine.

**B. Track-store port.** Give `tracks` / `body` / `pose` / statuses a small
`subscribe()` port so other documents (the detached canvas, the avatar as a
face) can read the same live values over the sidecar bridge, the way avatar
directives already travel. The main app remains the only owner and writer.
Serialize in the existing units, throttle to the render rate, and drop
updates when there is no feed.

**C. Full tracking app document.** A `tracking.html` that owns its own camera
and engine, with the main app hands-off. Only justified when the camera is
physically at that document's device (a phone display, a TV setup), and it
requires an explicit handoff of feed hiding, look wake/sleep, sections, and
the settings keys. High cost; not justified by today's measurements.

What "detached" does **not** mean here: shipping camera frames to the Bun
server. The server has no camera, and a round trip for pixels would be worse
than a worker for every metric.

## 8. What must not change

The 45 action names and schemas; the 0-1000 grid; the 3-track / 3-target
caps; the slot caps and edit modes; one tracker at a time; tracking off by
default; the pass payload fields and gate semantics; the look charter (never
wake a sleeping camera unasked, never show the feed); section honesty
(measured sound only, no transcription); the single camera and microphone
owner; the app never owning the agent runtime; the avatar doing no work; the
orb as the only voice, with spoken lines still going through the shared
`speakVoice` lock.

## 9. Verification plan for the first slice

1. Baseline: `bun run typecheck` (passes today), `scripts/privacy-check.sh`
   (clean today).
2. Recorded-video proof: use a picked video as the simulated feed (no camera
   needed), run N seconds in-thread, then in the worker, and compare the
   emitted track sequences (IoU-matched boxes, labels), body/pose landmark
   counts, and the pass payload JSON at fixed timestamps.
3. Main-thread proof: compare long tasks / dropped ticks over the same clip.
4. Isolation proof for any document split: a throwaway server with a temp
   DB (`DATABASE_URL=file:/tmp/opencode/...`), two documents open, assert one
   engine, identical tracks through the port, and settings written only by
   the main app.
5. Phone width: this audit changes no UI. If a later slice touches the
   tracker chip or a tracking panel, re-check at phone width (about 390 px).
