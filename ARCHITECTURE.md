# Architecture

How Interface Robot fits together: the client, the standalone
server, and the seam between the app and whichever agent harness
drives it — see [HARNESS.md](HARNESS.md) for the seam contract.

## The two halves

```
┌────────────────────────────── CLIENT (browser) ──────────────────────────────┐
│ React 19 app — client/src/                                                  │
│  App.tsx        stage, chips, tabs, chains (11,973 lines)       │
│  use-dock.ts    dock state hook (slot machine, drag/drop, library)        │
│  use-chat.ts    chat page hook (session chat, map dock, auto-voice)       │
│  use-camera.ts  camera source / feed-lifecycle hook                         │
│  use-trackers.ts tracker loops + mode state hook (objects/hands/body)       │
│  use-reaction.ts reaction engine hook (noticing, naming, avatar reaction)   │
│  use-sections.ts section engine hook (recorded sections, live AI loop)     │
│  use-look.ts    look action hook (hidden camera, recreation window)       │
│  use-passes.ts  analyze / draw / place passes hook (agent inquiries)      │
│  app modules    app-shared, tab-chains, dock, voice-input, settings,       │
│                 wallpaper, avatar-face, avatar, intro, placed-avatar,      │
│                 intro-idle, avatar-takeover, tab-overlay, menu-rows        │
│  robotmap.tsx   the wiring-map diagram in chat mode (the ledger UI)         │
│  registry.ts    the control registry — every menu control as plain data     │
│  library.ts     the five library apps (Calculator/Notes/Timer/Weather/Media)│
│  templates/     structured templates: manifest.json + one folder of        │
│                 editable slot code per template (answer-card)               │
│  notice.ts      the noticing watcher (reaction + curiosity)                 │
│  tracker.ts     Sobel edge detection + connected components (fallback)      │
│  objectdetect.ts MediaPipe ObjectDetector (EfficientDet-Lite0, COCO)        │
│  pose.ts        MediaPipe HandLandmarker + FaceLandmarker                   │
│  bodypose.ts    MediaPipe PoseLandmarker (body tracker)                     │
│  mediapipe.ts   shared lazy loader for the MediaPipe trackers               │
│  voice.ts       browser SpeechRecognition input                             │
│  api.ts         typed RPC client — POSTs {action, args} to ./actions        │
└──────────────────────────────────────────────────────────────────────────────┘
                                    │  POST ./actions
                                    ▼
┌────────────────────────────── SERVER ────────────────────────────────────────┐
│ server/src/actions.ts  entry registering all 52 actions (284 lines)        │
│ server/src/actions/    domain modules: chat, map, camera, canvas,          │
│   canvas-state, wallpaper, dock, shared, avatar, guides, search, slots,    │
│   templates (the structured-template engine), terminal, settings          │
│ server/src/schema.ts   Drizzle tables (13)                                   │
│ server/src/privileged.ts  TTS contract (runs in-process via the seam's TTS  │
│   adapter standalone; host `tts` CLI was the Muse-only Space mechanism)      │
│ drizzle/0001–0017      migrations (SQLite dialect)                           │
│ ctx.* (the seam)       inference, db, blobs, web_search, executePrivileged  │
└──────────────────────────────────────────────────────────────────────────────┘
```

The client is typed directly against the server actions: `api.ts` imports
`type { Actions }` from `server/src/actions.ts` and `createActionClient`
returns a proxy that POSTs `{action, args}` to `./actions`. **Any rename or
shape change to an action breaks the client build.** The 52 actions, their
names, and their zod schemas are the contract — see [API.md](API.md).

## Client: what runs in the browser

- **Stage** — the camera feed (or a picked photo/video, or nothing — the
  hybrid: chat and canvas work with the feed off). The overlay root
  (`#ov-root`) holds the agent-authored HTML/CSS/JS slots. Slot CSS must
  never set `position`, `inset`, `width`, or `height` on `#ov-root`.
- **Tracker** — two sources merge into one `Tracker`: MediaPipe
  ObjectDetector first (whole objects, ~80 COCO classes, labels like "car"),
  the hand-rolled edge detector as fallback for unknown things. Hard cap: 3
  tracked objects, enforced at every boundary. Rectangles are numbered 1, 2,
  3 on screen; voice commands use those numbers.
- **Tracking gate** — tracking is OFF by default in camera mode. The edge
  detector / live loop do not run until the agent activates tracking; the
  gate resets off for every fresh feed. Hand tracking, snapshots, and other
  functions still work while the gate is off.
- **Live AI loop** — while tracking is on, the loop watches the feed and
  narrates, labels, and offers the next step. Two analysis modes,
  switched by the clock chip in the camera chip's drop-down: single frames
  (`analyzeFrame`, the original) or recorded sections (`analyzeSection`)
  — 10 seconds by default, 15 at most, clock timer in the menu's
  Settings tab; the
  section's sound is folded in as measured loudness and pitch-band
  shares, never heard or transcribed. Sections run on the camera and
  picked videos; a photo keeps the frame loop.
- **Menu + control registry** — the hamburger sheet is four tabs
  (Controls / Camera / Windows / Settings) rendered from
  `client/src/registry.ts`, where every control is one plain-data entry
  { id, label, tab, kind, availability rule, shortcut surfaces,
  protected flag }. One home per control; stage chips and the camera
  dropdown are shortcuts; unavailable controls stay visible, greyed
  with their reason, instead of existing only while the camera is on.
  Protected entries (chat chip, menu button, camera off) are the
  guardrail a future JSON arrangement layer must honor — the registry
  is the clean default it rearranges. Panels is a contextual inspector
  (selection, zoom, targeting, drawings), not a second menu. Voice
  input is tap-avatar-to-talk: the perch robot is the microphone, with
  a visible listening state; there is no mic button in the input bar.
- **Media analysis** — Media (the library's media app) analyzes an
  opened file only when asked: `analyzeMedia` reads a photo or samples
  frames across a video, with follow-up questions answered from session
  history held client-side. Embeds can't be analyzed; audio is played,
  not listened to (no speech-to-text in this app).
- **Slots** — three code slots (HTML ≤ 36,000 chars, CSS ≤ 24,000, JS ≤
  48,000 — `SLOT_CAPS` in `server/src/actions/shared.ts`). Each pass the agent returns one edit per slot: `keep`, `replace`,
  or `patch` (one exact snippet). JS runs against the live overlay DOM with
  access to tracked rectangles, face, hands, fingertips, and pinch state.
  Every agent-written script is parse-checked before shipping; a provably
  missing brace is repaired, otherwise the previous working script is kept.
- **Chips** — dock, camera, chat. Draggable anywhere on stage; positions
  persist. Camera chip's drop-down is a row of little icon chips: camera on/off
  (crossed out while off), the sections clock chip with the set length
  inside it, the selfie face chip, and the Media button (native
  picker for a photo or video, treated as the feed). Chat chip opens chat
  mode, a separate page — read-only toward the canvas, and home of the
  wiring map (below).
- **Orb dock** — tap the side chip to open the slot machine; scroll saved
  windows sideways; tap to restore; drag a window card into the glowing orb
  to save; pinching a window small turns it into its icon. Restored windows
  are linked to their dock row — agent or code-panel edits auto-update that
  row. The × on the canvas clears the window from screen but never touches
  the dock copy. The dock's second list is the tool library (Calculator,
  Notes, Timer, Weather, Media): swipe up on the displayed orb flips it
  into the tool — displayed only, tap the tool to open the library — and
  the mode is a saved state (the chip wears the matching icon). Dragging
  a window onto the tool files it into the library (`dock_windows.list`).
- **Avatar** — state machines defined as JSON (states: face, body motion,
  optional bubble line; triggers: tap, timer, reply mood, speech end,
  pinch, drag, shake, tap-frenzy). The idle robot glides to center and
  becomes a takeover avatar, then glides back. Thinking state lives in the
  avatar machine (eyes up, fist under chin, "…" bubble); the green Thinking
  chip is fallback only. Build replies open as a little show by default:
  an intro line plus an avatar movement plan plays first while the build
  is held underneath, landing as the intro ends (tap to skip).
- **Pinch zoom** — overlay-only, 0.25×–4×, pan at scale ≠ 1, decoupled from
  feed/tracking/hand layers. Browser page pinch is suppressed.
- **Autonomous tab chains** — a delegation registry in the client: the
  agent scripts a chain in JSON (purpose, steps, proof camera, exact
  note line, spoken done-line) and the deterministic foundation
  executes it. The baseline chain: Timer runs as a corner widget (and
  keeps counting in a background tab), minimizes into the tab strip
  when it finishes, snaps a proof photo, and Notes opens and writes
  the result with the proof pinned — note and image delivered together
  like a notification. "Cancel the chain" calls it off; chains live in
  memory, so closing the app mid-countdown ends the delegation.
- **Look action** — the camera as a hidden sense. On request ("look at
  this" / "scan the room" / "take a picture", or the Look eye in the
  camera menu) or out of curiosity (the noticing watcher, feed
  hidden), the robot wakes the camera without showing the feed, snaps
  and saves one still (`saveLookCapture`), and reacts with its
  existing tools — usually a recreation window of the scene with the
  photograph embedded by reference, dockable and restorable with the
  picture intact. A camera that woke only for a look sleeps again
  after; the avatar hosts both ends (small reaction at the start,
  closing seal when the recreation lands, foundation-guaranteed).
- **Wiring map / instruction ledger** — chat mode holds a diagram of
  the robot's brain (`client/src/robotmap.tsx`): instruction sets,
  brain passes, senses, library tools, foundation pieces, and storage
  tables as nodes, their composition as wires. This is the core of the
  app: the stored map document (`map_doc` table) IS
  the instruction ledger. Every instruction piece carries its actual
  guide text in the document; the wires from a piece into a brain pass
  decide which passes receive it. Each pass loads its guides from the
  document (`loadGuides` in `server/src/actions/map.ts`), so editing the
  diagram or its JSON in chat — rewriting text, rewiring, deleting,
  adding a new piece — changes what the robot runs on the next pass.
  The `*_GUIDE` constants in `server/src/actions/guides.ts` are the built-in defaults a
  never-written piece falls back to; the seed
  (`server/src/robotMapSeed.ts`, extracted one-to-one from the source)
  is the reset point. Chat answers about how the robot works light up
  the pieces they mean (`showMap` / `mapFocus` on `chatReply`).
- **Structured templates** — proven window shapes kept as real
  editable code under `client/src/templates/` (one folder per
  template: `template.html` / `template.css` / `template.js` with
  `{{field}}` holes), managed by `manifest.json` there (enabled,
  order, typed fields with limits/defaults, motion/audio, checklist).
  `drawFrame` and `placeOverlay` may return a nullable
  `template: { id, fields }` beside their slot edits; the generic
  engine in `server/src/actions/templates.ts` validates the fill
  against the manifest and injects it deterministically into the
  template code (bundled as text imports), shipping rendered slots.
  Always optional: `template: null`, an invalid fill, the catalog
  wire cut in the wiring map (`ins-templates`, 72 pieces / 115 wires),
  or `enabled: false` in the manifest all mean freeform
  slot code exactly as before. The dock saves the rendered slots
  like any window.
- **Voice** — replies synthesized server-side (`speakReply`) by the API voice
  or the local eSpeak NG voice (a Settings choice; one shared
  speaking/listening lease keeps the robot and the orb from overlapping);
  input via browser SpeechRecognition. Voice on by default
  for asks. A dedicated voice slot lets the agent answer on screen, by
  voice, or both.

## Server: the 52 actions

Grouped by what they touch. Full request/response schemas:
[API.md](API.md).

| Group | Actions |
|---|---|
| Vision Q&A | `askAboutRegion`, `askAboutScene` |
| Live loop | `analyzeFrame`, `analyzeSection` |
| Media analysis | `analyzeMedia` |
| Authoring | `drawFrame`, `placeOverlay` |
| Chat | `chatReply`, `quickReply`, `speakReply` |
| Wiring map | `getMap`, `seedMap`, `saveMap`, `resetMap` |
| History | `listHistory`, `deleteHistoryEntry` |
| Captures | `saveCapture`, `saveProofCapture`, `saveLookCapture`, `updateCaptureLabel`, `listCaptures`, `deleteCapture` |
| Canvas memory | `getCanvasMemory`, `saveCanvasMemory`, `clearCanvasMemory`, `repairSavedScripts` |
| Tab strip | `getCanvasTabs`, `saveCanvasTabs` |
| Wallpapers | `getWallpaper`, `setWallpaper` |
| Reaction | `reactToNoticed` |
| Dock | `saveDockWindow`, `listDockWindows`, `deleteDockWindow`, `updateDockWindow`, `updateDockWindowThumb` |
| Settings | `getApprovalGates`, `setApprovalGates` |
| Menu arrangement | `getMenuArrangement`, `saveMenuArrangement` |
| Supervisor status | `getSupervisorStatus` (read-only projection) |
| Chip arrangement | `getChipArrangement`, `saveChipArrangement` |
| Shell layout | `getShellLayout`, `saveShellLayout` |
| Terminal | `listTerminalSessions`, `openTerminalSession`, `closeTerminalSession` |

Eleven actions have the agent's inference at their core (`askAboutRegion`,
`askAboutScene`, `analyzeFrame`, `analyzeSection`, `analyzeMedia`, `drawFrame`, `placeOverlay`, `saveCapture`,
`chatReply`, `quickReply`, `reactToNoticed`). Their instruction
sets live in the wiring-map document (the ledger, above) with built-in
defaults in `server/src/actions/guides.ts`; only the *caller*
(`ctx.inference.complete`) changes between harnesses.

Two request patterns to know:

- **Composite snapshot** — `drawFrame` / `placeOverlay`
  receive the camera frame with the rendered overlay composited on top, so
  the agent sees its own work. `placeOverlay` runs feed-less (no image)
  when the camera is off.
- **Chains** — one request can carry several steps. The first pass completes
  step one and returns the rest in `chainSteps`; the client runs each as its
  own pass. A camera-order pass (turn camera on / flip lens) auto-follows-up
  with the frame attached. A plan never ends on a setup step. Autonomous
  tab chains (above) are the client-side counterpart: a JSON script the
  agent writes ahead of time, executed by the deterministic foundation
  across tabs with no pass in between.

## Database (Drizzle, SQLite dialect)

`server/src/schema.ts`, migrations `drizzle/0001–0017` (replay in order; do
not squash without replaying the backfill logic — 0001's `entries` table is
dropped by 0002; 0007 backfills `dock_window_id` by matching `slots_json`;
0008 adds `dock_windows.list`, default `"windows"`; 0009 adds the
`canvas_tabs` table; 0010 adds the `wallpaper_state` table; 0011 adds
the `map_doc` table; 0012 drops the `saved_interfaces` table; 0013 adds
the `approval_gate_state` table; 0014 adds the `terminal_registry` table;
0015 adds the `menu_arrangement` table; 0016 adds the `chip_arrangement` table; 0017 adds the `shell_layout` table).

| Table | Purpose |
|---|---|
| `region_questions` | Q&A history: question, answer, label, `image_blob_key` |
| `captures` | Saved stills: label, note, `image_blob_key` |
| `canvas_state` | Single row (id=1): html/css/js slots + `dock_window_id` link |
| `canvas_creations` | Build log: one row per thing created/changed (newest 30 returned by `getCanvasMemory`; newest 10 ride along in passes) |
| `dock_windows` | Orb dock: name, `slots_json`, thumb glyph/color/anim, `list` (`"windows"` \| `"library"`) |
| `canvas_tabs` | Tab strip: single row (id=1): `tabs_json` (every open tab — id, name, slots, dock link, library app id), `active_tab_id` |
| `wallpaper_state` | Customizable wallpapers: intro + blank-canvas specs |
| `terminal_registry` | Terminal session registry JSON (metadata only; scrollback never stored) |
| `map_doc` | The wiring-map / instruction-ledger document: single row, the JSON the chat-mode diagram edits — instruction texts and wires included |
| `approval_gate_state` | Single row (id=1): the approval-gates toggle, read by capability routing (`loadApprovalGates`) |
| `menu_arrangement` | Single row (id=1): the UI Manager's menu arrangement JSON (per-group control order; protected entries enforced) |
| `chip_arrangement` | Single row (id=1): the stage chips' spots, basket (any chip, including chat), tray visibility/spot/tint, preview spots, and input-bar spot/tint |
| `shell_layout` | Single row (id=1): the shell composition JSON (page, visibility, terminal mode/font/cwd, detached terminal page `terminalPage` mode/chipPos, detached canvas page `canvasPage` mode/chipPos, dock mode, avatar skin/scale/mute) |

Images live in blob storage; only `image_blob_key` is stored in SQL.
Conversation memory is per-session only, held by the client and sent per
call — never persisted server-side.

## The JSON seams (the harness interface)

Everything the agent touches is JSON, and that is what makes the app
harness-agnostic:

- **Slots** — `{html, css, js}` with per-slot `keep` / `replace` / `patch`
  edits. The overlay is the instruction set; the client renders it.
- **Dock windows** — `{name, slotsJson, thumbGlyph, thumbColor, thumbAnim, list}`.
  A window is a JSON snapshot; restoring re-applies its slots.
- **Targeting config** — `{active, targets: [{key, title, detail, color,
  trackId}]}` (max 3 targets). The agent activates and aims the tracker
  through this JSON; passes re-bind targets to live tracks.
- **Avatar machines** — JSON state machines (`start`, `states`, `transitions`).
- **The instruction ledger** — the wiring-map document itself:
  `{nodes: [{id, label, kind, detail, text?}], edges: [{from, to, label?}]}`
  in `map_doc`. Instruction nodes carry their guide text; instruction→pass
  wires decide delivery. This is the deepest JSON seam: a harness that
  reads and writes this document rewires the agent itself.
- **Chain scripts** — the agent's pre-written JSON for an autonomous tab
  chain (purpose, steps, proof camera, note line, spoken line), executed
  by the deterministic foundation.

A harness reads and writes these shapes; the app owns the prompts and the
schemas. See [HARNESS.md](HARNESS.md).

## The standalone server vs. the Spaces runtime

- `@hatch/space-sdk` — action RPC (`defineAction`, `createActionClient`,
  `POST ./actions`), build tooling, the `ctx` object. Installed as a `file:`
  dependency (`file:/opt/hatch/skills/spaces/ts-runtime/dist/space-sdk.tgz`)
  — **not an npm package, cannot be cloned from GitHub as-is**. Replaced by
  a small HTTP server exposing the same 52 actions at the same paths/shapes,
  plus a plain client build (replacing `client/build.mjs`'s SDK delegate).
- `space.json` — runtime `typescript`, `platformVersion` 33, entry
  `client/dist/index.html`. Kept in this repo as a record; the standalone
  server does not read it.
- `server/.generated/privileged.contract.ts` — build-generated by the SDK;
  the replacement build must generate or drop it.
- `ctx.invalidateQueries` — becomes ordinary client-side React Query
  invalidation after the RPC layer is replaced.
- `bunfig.toml` — the Space's Bun install config (own install cache dir
  `.bun-cache`). The cache-dir setting is Space-specific; the standalone
  install can use the default cache.
