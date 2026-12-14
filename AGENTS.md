# Interface Robot — standalone repo

A camera-first canvas app where an agent builds interfaces on live
video. React client in `client/`, server actions in
`server/src/actions.ts` (entry) and `server/src/actions/` (domain
modules), Drizzle schema in `server/src/schema.ts`,
migrations in `drizzle/`. This repo is the standalone home of the app
(it started as a Muse Space; `space.json` is kept as a record of that
origin — the standalone server does not read it).

## One-to-one rule

The Spaces version and this version share one codebase: same client,
same 36 actions, same prompts and schemas. The harness adapter is the
single point of difference. Keep it that way — a behavior difference
between the two versions must be a harness difference, never an app
difference. The actions entry and modules differ from the Space version only in
their import lines (`../sdk-shim` / `../privileged` in the modules,
`./sdk-shim` in the entry) plus the harness-aware wording substitution
(`ctx.runtime` — the seam supplies the platform paragraph and voice
wording, substituted into the chat guide text as passes load it from
the wiring-map ledger; absent a runtime description the guide's own
Space wording stands, so the Space keeps its wording).
`client/src/app-shared.tsx` and `client/src/robotmap.tsx` differ in the
FIELDS import (generated field-props instead of the SDK macro).

## Build, run, test

```sh
bun install
cp .env.example .env   # fill in keys (see below); never commit .env
bun run build          # client bundle -> client/dist/
bun run start          # serves client + POST /actions on $PORT (default 3000)
bun run dev            # build + start
bun run typecheck      # client + server
bun run migrate        # replay drizzle/0001-0012 (also runs on start)
```

Smoke test (stub agent, no keys needed):

```sh
IR_STUB_AGENT=1 bun ./scripts/smoke-test.ts http://localhost:3000
```

## The harness seam

`server/src/seam.ts` is the interface the app calls instead of Muse's
`ctx`: `inference.complete`, `web_search`, `db`, `blobs`, `speak` —
plus `runtime`, the harness-provided wording for the platform paragraph
and the voice (see HARNESS.md). Adapters live in `server/src/adapters/`. The app owns the prompts and
the zod schemas; the harness owns the model call. See `HARNESS.md`
for the contracts and `API.md` for the 36 actions.

- To add a provider, add an adapter behind the seam — never change
  the action names, schemas, prompts, or handler logic to fit a
  provider.
- `server/src/adapters/muse-reference.ts` documents what the Spaces
  version would implement through the same seam. It cannot run here.
- Without keys, adapters fail honestly with a message naming the
  missing key. `IR_STUB_AGENT=1` returns deterministic "[stub]"-marked
  replies for UI smoke tests only — never a live agent reply.

## Keys

The app needs API keys for live agent behavior, all in `.env`
(see `.env.example`): `LLM_API_KEY` (+ `LLM_BASE_URL`, `LLM_MODEL`),
`SEARCH_API_KEY`, `TTS_API_KEY` (+ `TTS_VOICE`). Never invent a key,
sign up for a service, or put a real value in the repo. `data/` (the
local SQLite file and blob store) is private local state — never
commit it.

## Driving the running app

Any harness drives it over HTTP: `POST /actions` with JSON
`{action, args}` (see `API.md`). Slots, dock windows, and targeting
config are JSON, readable/writable through those actions (or directly
in the SQLite DB at `data/app.db`). OpenCode wiring lives in
`opencode.jsonc` (default model, least-privilege shell permissions,
the `robot-driver` agent).

## The tool library

The dock's second list (`client/src/library.ts`): Calculator, Notes,
Timer, Weather, Media. The agent opens and operates them through
the library channel (`libraryOpenId` / `libraryAction` on `drawFrame` /
`placeOverlay` — see API.md). Each app has its own instruction set,
surfaced only while displayed or asked about; the main set carries a
one-line pointer per app. Never rebuild a library app in the slots — open
or operate the built-in one. Notes persists in localStorage; Weather is
Springdale-only via Open-Meteo (no key). Media (renamed from Video
player, 2026-12-10): the demo clip is gone; Open file shows the user's
own photos/videos and plays their audio from the device picker — nothing
uploaded. Media analysis (2026-12-10, on request only): the Analyze
button / Ask box / `analyze` / `ask` ops run `analyzeMedia` on the
opened file — photo read, video frames sampled across the clip,
follow-ups from session history; embeds can't be analyzed and audio
is played, not listened to (no speech-to-text anywhere in this app).
Section analysis (2026-12-10): the Live AI loop's second mode,
`analyzeSection` — the camera chip's menu holds the toggle; the length
is set on a clock timer in the menu's Settings tab (10s default,
15 max); sound arrives as measured
loudness/pitch only, never heard or transcribed. Each section ends on a
named LAST FRAME (final still at the section's end, tracks snapshotted
in that moment); overlays anchor to its layout. The library is reached by swiping up on the displayed orb,
which only flips the orb into the tool — tap the tool to open the
library, tap again to put it away; the mode is a saved state and the
dock chip wears the matching icon. Windows dragged onto the tool file
into the library (`dock_windows.list`, migration 0008).

## The tab strip

Open windows live as tabs in a strip under the stage (`App.tsx` tab
section; `getCanvasTabs` / `saveCanvasTabs`, `canvas_tabs` table,
migration 0009, max 12 tabs). Tabs accumulate — opening another window
adds a tab instead of replacing what's up — and a tab closes only on
purpose (its ×, putting its window away in the dock, erasing it, or
clearing the screen); closing the active tab hands the canvas to the
most recently used remaining tab. "new tab" / "close tab" / "next tab"
work by voice or text. The strip persists server-side, so open tabs
come back when the app reopens. Background tabs keep running (added
2026-12-11): every open tab stays mounted — its DOM, script closure,
and timers never torn down on a switch — so switching tabs changes
only which window is displayed. The draggable edge and shrunk overlay
tabs are next layers, not this build.

## Reaction, wallpapers, hover idle (added 2026-12-11)

- **Reaction foundation (step 1):** `client/src/notice.ts` (pure
  watcher over the merged detections) + the `reactToNoticed` action.
  Camera on + React on (default) → genuinely new things get noticed,
  the perch robot turns and reacts in its bubble, naming what it sees.
  Baseline scene learning, flicker/camera-swing suppression, cooldowns.
  The look action (below) builds on this noticing event.
- **Wallpapers:** `getWallpaper` / `setWallpaper`, `wallpaper_state`
  table (migration 0010). Intro default raining ones and zeros, blank
  canvas default wireframe 3D space; defaults stay until the user asks
  for a change — a pass's `wallpaper` order is the only restyle path.
- **Hover idle field:** the avatar spec/state `idle` field
  (`{ style, count, color, hover }`, default the Jetsons cone of
  unconnected tapering rings) and `data-avatar-idle` on placed pieces.
  Null = default look.

## The wiring map / instruction ledger (the core, added 2026-12-12)

Chat mode holds a diagram of the robot's brain
(`client/src/robotmap.tsx`): instruction sets, brain passes, senses,
library tools, foundation, storage — extracted one-to-one from the
source (`server/src/robotMapSeed.ts` is the seed/reset point). The
stored document (`map_doc`, migration 0011; `getMap` / `seedMap` /
`saveMap` / `resetMap`) IS the instruction ledger: instruction pieces
carry their actual guide text, and instruction→pass wires decide
which passes receive each guide. Every pass loads guides through
`loadGuides()` in `server/src/actions/map.ts`; the `*_GUIDE` constants are
the built-in defaults a never-written piece falls back to. Editing the
diagram or its JSON changes what the robot runs on the next pass — so
when you change a guide constant or a pass's composition in code, keep
the seed map and `GUIDE_WIRING` in step, or the diagram stops being
one-to-one. Chat answers about how the robot works light the pieces
they mean (`showMap` / `mapFocus` on `chatReply`).

## Chains and the look action (added 2026-12-11/12)

- **Autonomous tab chains:** the agent scripts a chain in JSON
  (`chain` on the timer `libraryAction`: purpose, steps, proof camera,
  exact note line, spoken done-line); the client foundation executes
  it deterministically — Timer widget → minimize → proof photo
  (`saveProofCapture`) → Notes writes the scripted line with the proof
  pinned. Chains live in client memory; closing the app mid-countdown
  ends the delegation.
- **Look action:** camera as a hidden sense — on request, curiosity,
  or a pass ordering `camera: "look"`, the client snaps a still
  without showing the feed (`saveLookCapture`; windows embed it by
  reference via `data-look-photo`), and the agent reacts with its
  tools, usually a recreation window. The avatar hosts both ends
  (reaction at the start, closing seal on landing), guaranteed by the
  foundation. It never wakes a sleeping camera unasked.

## Menu registry + tap-to-talk (added 2026-12-13)

The hamburger sheet is a four-tab menu (Controls / Camera / Windows /
Settings) rendered from the plain-data control registry in
`client/src/registry.ts` — one home per control, availability as a
greyed-with-reason rule instead of disappearance, protected entries
(chat chip, menu button, camera off) that no arrangement may remove.
Panels is a contextual inspector. Voice input is tap-avatar-to-talk
(the perch robot is the microphone, visible listening state; no mic
button in the input bar). Conversation-history caps
(`conversationTurn`: question 1000, answer 2000) trim instead of
reject — never lower them below what the app itself produces, or one
long answer locks the chat (the 1200-character lockout).

## Don't break

- The 41 action names and their zod request/response schemas.
- The ledger contract: instruction text lives in the map document,
  wires decide delivery, `*_GUIDE` constants are only defaults, and
  the seed map stays one-to-one with the code's composition.
- The 0–1000 coordinate grid; the 3-target / 3-track hard caps.
- The slot size caps (HTML 24,000 / CSS 16,000 / JS 24,000 chars).
- The slot edit modes (`keep` / `replace` / `patch`) and the rule that
  slot CSS never sets `position`, `inset`, `width`, or `height` on
  `#ov-root`.
- Per-session-only conversation memory (never persisted server-side).
- `client/src/generated-field-props.ts` is generated — run
  `bun run build:client` to regenerate, don't hand-edit it.
