# Interface Robot — standalone repo

## Environment — read this first (live memory, updated 2026-12-19)

This stack now runs **on the user's computer** (a Linux computer — discover the exact machine with `hostnamectl`, `uname -a`, and `cat /etc/os-release`). It migrated off the Android
phone (Termux / proot) on 2026-12-18; the phone-era operating
notes replaced here remain in git history. Do **not** apply
phone/proot instructions on this machine. Work accordingly:

- Repo: the checkout you are in (`pwd`, `whoami`). There is **no**
  sibling phone-setup repo on this machine — its `docs/queued-tasks.md`
  and `docs/roadmap.md` are not present (checked 2026-12-19), so don't
  treat parked phone tasks as live here.
- Server: Bun (`bun run start` → `server/src/server.ts`) on
  `127.0.0.1:3000` (**loopback only** — bound in `server.ts`,
  hardened 2026-12-17; not reachable from the LAN), SQLite at
  `data/app.db` (present), blobs at `data/blobs/`.
  At the 2026-12-19 check it was running detached under init
  (PPID 1, started 2026-12-18 23:25 via an SSH session) — a detached
  `setsid nohup bun run start > /tmp/opencode/ir-server.log 2>&1 </dev/null &`
  start survives session disconnect on this desktop; no systemd unit
  is configured for the app. Scratch space is `/tmp/opencode`.
  To restart: find the PID numerically (`pgrep -f "server[.]ts"`) and
  `kill <pid>` — pattern kills like `pkill -f server.ts` match the
  agent's own shell command line too. (The mtime poll in `server.ts`
  for delegation hot-reload stays — it is harmless here.)
- Toolchain on PATH: `bun` 1.5.0 (`~/.local/bin/bun`), `opencode`
  v2.6.4 (`~/.local/bin/opencode`), `git` 2.53.0, `python3` 3.14.4.
  **Not installed** (checked 2026-12-19): `node` (Bun-only here),
  `gh`, `adb`, `tmux` — GitHub work goes through `git` over HTTPS
  until `gh` is installed.
- Resources are desktop-class: 14 GiB RAM, 16 threads, 468 GB disk
  (~432 GB free at the 2026-12-19 check) — no phone-class limits.
  The client is served from `client/dist/`, so after any client change
  run `bun run build` and tell the user to refresh the app. If a UI
  change doesn't appear after a refresh, suspect the PWA service
  worker cache: bump `CACHE` in `client/sw.js` (done 2026-12-19,
  v1 → v2, for the terminal-chip dot removal), rebuild, and have the
  user close/reopen the app and refresh again.
- Network exists (OpenAI API, Open-Meteo, GitHub via `git`).
- Phone shell access is **not present on this computer** (checked
  2026-12-19): no `adb`, no Shizuku, no `~/rish`, nothing listening
  on :5555. The phone-era Shizuku/adbd recovery procedure was
  removed with the migration — if phone device work is ever needed
  again from here, it must be set up and verified on this machine
  first; don't assume the old per-boot flow applies.
- Sidecar server (roadmap Phase 1; the phone-setup repo's
  `docs/roadmap.md` is not on this machine): `server/src/sidecar.ts`, started by `server.ts`
  alongside the main app, loopback-only on `127.0.0.1:3002`
  (`SIDECAR_PORT`). Cartridges are jailed folders under
  `data/cartridges/` (`SIDECAR_DIR`): served, file-watched (hot
  swap), with an atomic state bridge (`state.json`). The client view
  is `client/src/cartridge-mount.tsx`, mounted via
  `?cartridge=<id>`; cartridge code runs sandboxed (iframe,
  allow-scripts only) so a cartridge crash never takes the app down.
  **Phase 2 (cartridge store):** `server/src/cartridge-store.ts` is
  the single storage layer both the sidecar and the tests use —
  manifest.json + entry slots (default index.html/style.css/main.js,
  legacy slots.* still read) + per-cartridge state.json, folder jail
  (symlinks refused), atomic writes, and `registry.json` as shelf
  ORDER only (folders are truth; `pinned` flags live there too).
  The sidecar API manages them: `GET|POST /api/cartridges`,
  `GET|DELETE /api/cartridge/:id`, `PUT /api/cartridge/:id/pin`,
  `GET|PUT /api/cartridge/:id/state`, `GET .../file/*`,
  `WS .../stream` (hot-swap + state echo to every mounted view).
  The dock is deliberately NOT migrated to the registry yet
  (roadmap: migrate only after the slice proves). Tests:
  `SIDECAR_DIR=/tmp/opencode/cartridge-test bun test
  scripts/cartridge-store.test.ts`.
- Device automation bridge: **not present on this computer**
  (checked 2026-12-19: no `~/bridge.py`, no `~/.bridge-token`,
  nothing on `127.0.0.1:8765`). The phone-era bridge (token-auth'd
  `X-Bridge-Token`, dynamic Shizuku device discovery, CDP-over-adb
  UI regression pattern) was harness/OpenCode-owned and phone-only;
  it is unavailable here unless reinstalled against a real device.
  The standing decision still holds either way: device work stays
  harness-owned, never wired into the robot's tool definitions.
- Brain/model setup **on this computer** (checked 2026-12-19):
  this checkout's `.env` contains only `TERMINAL_HOST=pty`, and the
  running server's environment has no `LLM_*` / `TTS_*` / `SEARCH_*`
  keys either (names only, value-blind check). The phone-era setup
  (direct OpenAI adapter, `LLM_MODEL=gpt-5.6-luna`, key in `.env`,
  verified 2026-12-17 on the phone) does **not** describe this
  machine. OpenCode's default here is `opencode/muse-ember-1.1-free`
  (`opencode.jsonc`) and OpenCode is installed/authenticated (this
  harness runs on it), so the adapter's built-in local-OpenCode
  fallback (`LLM_FALLBACK_MODELS=opencode/muse-ember-1.1-free`) may
  carry live replies — but that was **not re-verified on this
  machine**; confirm with one real pass before promising live agent
  behaviour, and only add provider keys to `.env` at the owner's
  word. Keys live only in `.env` / the OpenCode credential store —
  never print or commit them.
- Open source: free to use, properly documented — `OPEN_SOURCE.md`
  (repo root) is the register. Add a row there for every new
  dependency *before* it ships (name, version, license, upstream);
  binary distributions must carry the license notices. Copyleft
  (GPL-family) is fine used on this machine but needs an owner
  decision before anything copyleft gets linked/shipped.
- The repo working tree is usually dirty with the user's in-flight
  work. Don't commit, push, or clean up unasked. (Git state checked
  2026-12-19: local branch `main`, origin
  `https://github.com/sombraglitch/interface-robot.git` (HTTPS;
  `gh` not installed here). The uncommitted work at that check:
  terminal-chip bottom-dot removal + service-worker cache v2, on top
  of earlier in-flight client edits.)

A camera-first canvas app where an agent builds interfaces on live
video. React client in `client/`, server actions in
`server/src/actions.ts` (entry) and `server/src/actions/` (domain
modules), Drizzle schema in `server/src/schema.ts`,
migrations in `drizzle/`. This repo is the standalone home of the app
(it started as a hosted prototype; `space.json` is kept as a record of that
origin — the standalone server does not read it).

## One-to-one rule

The hosted version and this version share one codebase: same client,
same 45 actions, same prompts and schemas. The harness adapter is the
single point of difference. Keep it that way — a behavior difference
between the two versions must be a harness difference, never an app
difference. The actions entry and modules differ from the hosted version only in
their import lines (`../sdk-shim` / `../privileged` in the modules,
`./sdk-shim` in the entry) plus the harness-aware wording substitution
(`ctx.runtime` — the seam supplies the platform paragraph and voice
wording, substituted into the chat guide text as passes load it from
the wiring-map ledger; absent a runtime description the guide's own
hosted wording stands, so the hosted version keeps its wording).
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

`server/src/seam.ts` is the interface the app calls instead of the host's
`ctx`: `inference.complete`, `web_search`, `db`, `blobs`, `speak` —
plus `runtime`, the harness-provided wording for the platform paragraph
and the voice (see HARNESS.md). Adapters live in `server/src/adapters/`. The app owns the prompts and
the zod schemas; the harness owns the model call. See `HARNESS.md`
for the contracts and `API.md` for the 45 actions.

- To add a provider, add an adapter behind the seam — never change
  the action names, schemas, prompts, or handler logic to fit a
  provider.
- `server/src/adapters/muse-reference.ts` documents what the hosted versions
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
your location-only via Open-Meteo (no key). Media: Open file shows the user's
own photos/videos and plays their audio from the device picker — nothing
uploaded. Media analysis (on request only): the Analyze
button / Ask box / `analyze` / `ask` ops run `analyzeMedia` on the
opened file — photo read, video frames sampled across the clip,
follow-ups from session history; embeds can't be analyzed and audio
is played, not listened to (no speech-to-text anywhere in this app).
Section analysis: the Live AI loop's second mode,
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
come back when the app reopens. Background tabs keep running:
every open tab stays mounted — its DOM, script closure,
and timers never torn down on a switch — so switching tabs changes
only which window is displayed.

## Reaction, wallpapers, hover idle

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

## The wiring map / instruction ledger (the core)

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

## Chains and the look action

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

## Menu registry + tap-to-talk

The hamburger sheet is a four-tab menu (Controls / Camera / Windows /
Settings) rendered from the plain-data control registry in
`client/src/registry.ts` — one home per control, availability as a
greyed-with-reason rule instead of disappearance, protected entries
(chat chip, menu button, camera off) that no arrangement may remove.
Panels is a contextual inspector. Voice input is tap-avatar-to-talk
(the perch robot is the microphone, visible listening state; no mic
button in the input bar). Conversation-history caps
(`conversationTurn`: question 1000, answer 2000) trim instead of
reject — never lower them below what the app itself produces, and
never reject over-long history; either can lock a conversation out.

## Don't break

- The 45 action names and their zod request/response schemas.
- The ledger contract: instruction text lives in the map document,
  wires decide delivery, `*_GUIDE` constants are only defaults, and
  the seed map stays one-to-one with the code's composition.
- The 0–1000 coordinate grid; the 3-target / 3-track hard caps.
- The slot size caps (HTML 36,000 / CSS 24,000 / JS 48,000 chars —
  `SLOT_CAPS` in `server/src/actions/shared.ts`, raised 2026-12-17
  from 24k/16k/24k now that slot sizes are discoverable in pass
  prompts and per-import verdicts; keep every enforcement point on
  the constant).
- The slot edit modes (`keep` / `replace` / `patch`) and the rule that
  slot CSS never sets `position`, `inset`, `width`, or `height` on
  `#ov-root`.
- Per-session-only conversation memory (never persisted server-side).
- `client/src/generated-field-props.ts` is generated — run
  `bun run build:client` to regenerate, don't hand-edit it.

## Personal details

Tracked docs stay general. Personal/device details live only in git-ignored `AGENTS.local.md` or `.env`; public docs use discover-your-own commands. Before pushing, run `scripts/privacy-check.sh` (also wired in `.githooks/pre-push` — activate with `git config core.hooksPath .githooks`); it fails on credential-like or personal-detail patterns in tracked files, and `--history` audits all commits.
