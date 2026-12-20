# Interface Robot — standalone repo

## Environment — read this first (live memory, added 2026-12-16)

This whole stack runs **on the user's Android phone** (discover the model with `getprop ro.product.model`,
Android 15, aarch64), inside **Termux** with a **proot-distro Linux**
(Ubuntu userland, kernel string `6.17.0-PRoot-Distro`). There is no
separate computer/server: the phone *is* the host. Work accordingly:

- Repo: `/root/interface-robot` — the ONE checkout (a second
  worktree at `/root/interface-robot-phone-setup` existed until
  2026-12-19; removed — don't recreate it). Phone-setup work and
  its live-memory task list live on this repo's `phone-setup`
  branch (see `docs/queued-tasks.md` there — the active-memory
  file for parked tasks waiting on Wi-Fi/auth; update it in place
  as tasks complete, and remove finished tasks so it only carries
  what's still queued). Read branch files with
  `git show phone-setup:<path>` or by switching branches.
- Server: Bun (`bun run start` → `server/src/server.ts`) on
  `127.0.0.1:3000` (**loopback only** — bound in `server.ts`,
  hardened 2026-12-17; not reachable from the LAN), SQLite at
  `data/app.db`, blobs at `data/blobs/`.
  Toolchain on PATH: `bun` (`~/.bun/bin`), `opencode` v2.5.x
  (`~/.opencode/bin`), `git`, `gh`. **No tmux, no systemd** — proot
  has no init system, so a **supervisor** owns the long-running
  processes: `scripts/phone-supervisor.sh` (runtime copy in the
  main tree at `/root/interface-robot/scripts/`; committed source
  on this `phone-setup` branch) runs
  inside the detached proot session launched by the native
  Termux:Boot script (`~/.termux/boot/01-interface-robot`) or the
  native Termux `~/.bashrc` hook, health-checks server+bridge
  every few seconds, and relaunches either when it dies (logs:
  `/tmp/opencode/phone-supervisor.log`). **Never start the server
  from a foreground login/agent session** (proot `--kill-on-exit`
  kills its ptrace-traced children when the session exits — setsid
  does not escape tracing; this was the 2026-12-18 "server only
  runs when the agent starts it" failure). To restart: kill the
  PID numerically (`pgrep -f "server[.]ts"`, then `kill <pid>` —
  pattern kills like `pkill -f server.ts` match the agent's own
  shell command line) and the supervisor revives it within
  seconds; verify with `GET /health`. If the supervisor itself is
  down, reopen native Termux (bashrc hook relaunches it) — still
  never foreground-start.
- proot quirks that have already bitten us (don't rediscover them):
  recursive `fs.watch` does **not** see directories created after the
  watch starts (hence the mtime poll in `server.ts` for delegation
  hot-reload — keep it); file writes from agent tools can lag in
  visibility; scratch space is `/tmp/opencode`.
- Resources are phone-class: phone-class — check `free -h` and `df -h` on the device; don't hoard build artifacts/caches.
  The client is served from `client/dist/`, so after any client change
  run `bun run build` and tell the user to refresh the app.
- Network exists (OpenAI API, Open-Meteo, GitHub via `gh`/git), but
  several phone-setup tasks are deliberately parked awaiting home
  Wi-Fi or browser auth — check `queued-tasks.md` before assuming
  something is broken vs. simply parked.
- Shizuku + shell access (verified 2026-12-16, recovery re-verified
  2026-12-17): Shizuku v13.6.0 is installed and runs via Wireless
  debugging (it stops on reboot — restart it from the app each
  boot). Shell access from the container is via the system adbd in
  TCP mode on loopback port 5555: `adb connect 127.0.0.1:5555`
  registers a device (serial may appear as `127.0.0.1:5555` or
  `emulator-5554` depending on adb server vintage) whose
  `adb -s <serial> shell` is uid 2000. **Per-boot recovery:**
  (1) confirm server+bridge up (`curl 127.0.0.1:3000/health` —
  opening native Termux auto-launches the supervisor via its
  `.bashrc` hook; never foreground-start), (2) user enables
  Wireless debugging + starts Shizuku in its app (pairing
  notification flow), (3) `adb connect 127.0.0.1:5555` from the
  container — the bridge's dynamic discovery then finds it with no
  bridge restart. Don't fight the Android wireless-pairing dialog
  from here — its code/port reset every time it opens. Note:
  starting Shizuku leaves adbd listening on LAN :5555 (plaintext,
  but new adb keys need on-device authorization; ours is already
  authorized and persists) — never approve unknown debugging
  prompts. `~/rish` (+ dex, from the Shizuku APK assets,
  writable-check removed for proot) is the alternate transport
  (binder-based; needs battery Unrestricted for Termux + Shizuku).
- Sidecar server (roadmap Phase 1, `docs/roadmap.md` in the
  phone-setup repo): `server/src/sidecar.ts`, started by `server.ts`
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

  **Where we left off (2026-12-19) — pick up here:** the full
  live-memory block is in `/root/interface-robot/AGENTS.md` (same
  section) — read it before doing anything. Headlines: server
  supervision is live and verified (supervisor in the detached
  session relaunches server+bridge; Termux:Boot + native
  `~/.bashrc` hook relaunches on boot/Termux-open; kill→revive
  ~5s). Closing/killing the Termux app kills the supervisor too
  (Android app-kill) — reopen Termux to recover (~3s); Home/
  backgrounding survives. Phase 1+2 merged/pushed; chat cartridge
  explainer sits unpushed on `feat/cartridge-chat-guide`.
  Consolidated to ONE checkout 2026-12-19: this branch stays
  separate (no merge into main); supervisor runtime copy lives at
  `/root/interface-robot/scripts/phone-supervisor.sh` and the
  native boot script points there. Don't commit/push unasked
  beyond what the user approves.
- Device automation bridge (built 2026-12-16, queued task): `~/bridge.py`
  serves `http://127.0.0.1:8765` — endpoints `GET /health|/ui|/screenshot`,
  `POST /tap|/swipe|/text|/key|/shell`. **Auth:** every endpoint
  except `/health` requires header `X-Bridge-Token` matching
  `~/.bridge-token` (mode 600; loopback alone is not a trust
  boundary — any local app or website POST could otherwise reach
  `/shell`). It discovers the Shizuku adb
  device **dynamically** (parses `adb devices`, probes candidates,
  caches, re-discovers on failure) — never hardcode `emulator-5554`:
  the serial/port can change when Shizuku restarts. Read `~/bridge.py`
  before using these endpoints. Decision (2026-12-16): the bridge is
  **harness/OpenCode-owned, deliberately NOT wired into the robot's
  tool definitions** — the robot stays avatar + chat + canvas +
  task delegation (it reaches device work by delegating to OpenCode
  through the terminal, like slot builds). The bridge itself is
  verified: /health, /ui hierarchy, PNG screenshot, and a supervised
  Calculator tap loop (7+5=12 via POST /tap from hierarchy bounds);
  browser DOM works via `adb -s <dynamic serial> forward tcp:9222
  localabstract:chrome_devtools_remote` + CDP (`/json/list`,
  Runtime.evaluate, DOM.getDocument — Bun has a global WebSocket).
  It dies with
  the Shizuku service; restart via
  `setsid nohup python3 ~/bridge.py > /tmp/opencode/bridge.log 2>&1 </dev/null &`.
  UI regression pattern (proven 2026-12-16): forward devtools
  (tcp:9222), CDP `Page.bringToFront` on the localhost:3000 target,
  DOM-focus the chat input + `Input.insertText`, click Send, then
  poll DOM text for the expected reply and absence of
  "Invalid arguments", and confirm with a bridge screenshot.
- Brain/model setup (2026-12-16): robot brain = direct OpenAI adapter
  (`LLM_PROVIDER=openai`, `LLM_MODEL=gpt-5.6-luna`, key in `.env`),
  with a built-in fallback chain in the adapter:
  `LLM_FALLBACK_MODELS=opencode/muse-ember-1.1-free` — on primary
  failure (quota/auth/transport) the same pass retries via the local
  OpenCode service within the pass's time budget, silently. (Verified
  2026-12-17 with a deliberately invalid primary key: the host answered
  in ~2s.)
  OpenCode default model = `opencode/muse-ember-1.1-free`
  (`opencode.jsonc`; switched back from `openai/gpt-5.6-luna` for
  OpenCode on 2026-12-17 at the owner's word — the Luna fallback
  inside OpenCode didn't work, the host is the reliable default there.
  The OpenAI credential is still stored via `opencode auth` for
  on-demand `--model openai/gpt-5.6-luna` use). Keys live only in `.env` /
  the OpenCode credential store — never print or commit them.
- Open source: free to use, properly documented — `OPEN_SOURCE.md`
  (repo root) is the register. Add a row there for every new
  dependency *before* it ships (name, version, license, upstream);
  binary distributions must carry the license notices. Copyleft
  (GPL-family) is fine used on-device (Termux, proot) but needs an
  owner decision before anything copyleft gets linked/shipped.
- The repo working tree is usually dirty with the user's in-flight
  work. Don't commit, push, or clean up unasked. (GitHub state
  2026-12-17: `main` and `phone-setup` both pushed and in sync with
  origin via HTTPS/`gh`; local working branch is `main`.)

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
configured-location via Open-Meteo (no key). Media: Open file shows the user's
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

Tracked docs stay general. Personal/device details live only in git-ignored `AGENTS.local.md` or `.env`; public docs use discover-your-own commands. Before pushing, grep tracked files for personal details and stop if found.
