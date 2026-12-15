# Interface Robot

A camera-first canvas where an AI agent builds interfaces on live video.

Point your phone's camera at the world. An on-device tracker (MediaPipe
object detection, with edge detection as fallback) draws numbered rectangles
around the things it sees — at most three at a time. The agent inside the app
watches the feed, answers questions about what it sees, draws marks over the
scene, and authors real HTML/CSS/JS pieces on top of it: cards, tools,
timers, games, video players. Windows it builds can be saved into the orb
dock and restored later; every save is plain JSON, and JSON is the app's
instruction set — any agent harness that can read and write that JSON can
drive this app.

> **Status: standalone server works — live agent behavior needs API keys.**
>
> The core is the **wiring map**: a diagram of the robot's own brain —
> every instruction set, brain pass, sense, library tool, foundation
> piece, and storage table, and how they connect — living inside chat
> mode. It is the robot's **instruction ledger**: each instruction
> piece carries its actual guide text in the map's JSON document, and
> the wires from an instruction set into a brain pass decide which
> passes receive it. Edit a piece's text, rewire it, delete it, or add
> a new one in the diagram (or in the raw JSON underneath), and the
> robot runs the edited version on the very next pass. Ask the robot
> how it works and it pulls the diagram up and lights the pieces its
> answer is about.
>
> Around that core: a local SQLite database and standalone Bun server
> serving all 38 actions, with provider-configurable adapters for the
> LLM/vision brain, web search, and text-to-speech; a five-app tool
> library the agent operates through the library channel; autonomous
> tab chains scripted ahead of time by the agent in JSON; and the look
> action — the camera as a hidden sense that captures a still on
> request or out of curiosity and builds its recreation of the scene
> instead of showing the feed. The smoke test passes 56/56 checks
> against the stub agent (see [Verify it works](#verify-it-works)).
>
> What still needs you: API keys in `.env` for live agent replies
> (`LLM_API_KEY`), web lookups (`SEARCH_API_KEY`), and spoken replies
> (`TTS_API_KEY`). Without keys the AI actions fail honestly with a
> message naming the missing key — nothing is faked. A real-browser
> camera test (tracking gate, target lock) needs a device with a
> camera; the server-side checks below all pass.

## What it does

- **Live tracking** — camera feed fills the stage; three trackers run one at
  a time — Objects (detector-first rectangles, edges as fallback), Hands
  (hand + face landmarks), Body (full-body pose skeleton for form work).
  A tracker toggle on the stage cycles Off → Objects → Hands → Body, and
  the agent activates one at a time by chat or voice. Tracking is off by
  default; the agent switches it on when it needs to look. The Live AI loop
  has two modes,
  switched by the clock chip in the camera chip's drop-down: single frames (the
  original), or sections — recorded stretches of the feed (10 seconds by
  default, 15 at most, set by a clock timer in the menu's Settings
  tab) that the agent reads as
  what *happened* across the stretch, with the section's sound folded in
  as measured loudness and pitch character, never a claim to hear.
- **Ask about anything** — tap a rectangle and ask, or ask about the whole
  scene. Vision answers, and when the frame can't hold the fact, a web
  lookup grounds the answer with sources.
- **Visual answers** — ask a question and describe the layout of its answer ("a big title at the top, the answer in a card in the middle, a fun fact at the bottom") and the agent answers by building the answer as a window in that shape, with the short answer spoken alongside. A question with no layout described is answered the plain way. Every card the agent builds carries its own listen button — tap it and that card reads itself aloud in the app's voice. Spoken replies are audio only — their words live in the chat bubble and the transcript, never drawn across the stage. Build replies open as a
little show by default: a short line plus an avatar movement plan plays
first — spoken aloud, landing in the chat bubble at once — and the job
runs afterwards as its own pass; when it lands, the avatar answers once
more with a closing line ("here it is"). The plan is choreographed fresh each
time, never a fixed script.
- **Draw and build** — the agent marks the scene and authors overlay pieces
  in three code slots (HTML, CSS, JS) that run live against the overlay DOM.
- **Orb dock** — save a built window, scroll saved windows like a feed,
  tap to restore. Restored windows stay linked: edits update the dock copy.
  The agent can save the current window by chat or voice too — "save this
  to the dock" files it with the saved windows, "save this to the tools"
  files it in the tool library.
- **Tab strip** — open windows live as tabs in a strip under the stage:
  each tab shows its window's icon and name, the active one lit green.
  Opening another window adds a tab instead of replacing what's up;
  tabs stay open until you close them (× on the tab, putting the window
  away in the dock, erasing it, or clearing the screen), and closing the
  tab you're on hands the canvas to the window you used most recently.
  "new tab" / "close tab" / "next tab" work by voice or text too. The
  strip is saved server-side, so open tabs come back when the app
  reopens — one window displayed at a time, and every open tab stays
  mounted and running in the background (switching back finds its
  window exactly as left, mid-countdown included).
- **Wiring map (the instruction ledger)** — chat mode holds a diagram
  of the robot's whole brain: 59 pieces (instruction sets, brain
  passes, senses, library tools, foundation, storage) and their wires,
  extracted one-to-one from the source. Ask "how do you work?" and the
  robot opens the diagram over the conversation and lights the pieces
  its answer is about; tap any piece to read what it does and what it
  connects to, or ask about that piece. The map is live: instruction
  pieces carry their actual guide text and their wires decide which
  brain passes receive them, so editing the diagram — or the JSON
  document underneath it — changes what the robot actually runs.
  Reset in the JSON panel restores the extracted originals.
- **Autonomous tab chains** — the agent delegates a little job to a
  tab and the tabs hand the result between themselves: set a timer and
  the Timer shrinks to a corner widget, counts down (in the background
  if you switch away), minimizes into the tab strip when it finishes,
  and Notes opens and writes the result — with a camera proof photo
  pinned to the note, delivered together like a notification. The
  agent scripts the chain ahead of time in JSON (purpose, steps, proof
  camera, the exact note line, the spoken done-line); the deterministic
  foundation executes exactly what was scripted.
- **Look action** — the camera as a sense, not a display. Say "look at
  this", "scan the room", or "take a picture" (or tap the Look eye in
  the camera menu) and the robot wakes the camera hidden, snaps and
  saves one still, and reacts however it decides with its tools —
  usually building a recreation window of what it saw, laid out in
  space, with the photograph riding inside it, dockable like any other
  window. With the feed hidden it also gets curious on its own when
  the watcher notices something; it never wakes a sleeping camera
  unasked. The avatar hosts the look at both ends — a small reaction
  while it looks, a closing line when the recreation lands.
- **Tool library** — the dock's second list: five built-in general-purpose
  apps (Calculator, Notes, Timer, Weather, Media) as overlay
  windows. Swipe up on the displayed orb and it flips into the tool
  (displayed only — tap the tool to open the library, tap again to put
  it away); a tiny "↑ swipe" hint rides under the orb while the swipe
  is armed. The mode is a saved state, and the dock chip wears the
  matching icon. Windows can be dragged onto the tool to file them
  into the library. The agent can *operate* every app — calculate, set
  the timer, write a note, check the weather, load media or open the
  file picker — through the library channel
  (see [API.md](API.md#library-channel)). Each app carries its own
  instruction set, shown only while that app is displayed or when you
  ask about it; the main instruction set carries just a one-line pointer
  per app, so it stays uncluttered.
- **Media analysis** — open a file in Media and, only when asked, the agent
  reads it: what's in a photo, what happens across a video's sampled frames,
  with follow-up questions answered from those frames. YouTube/Vimeo links
  can't be analyzed (no stills from an embed); audio files are played, not
  listened to — the app reports length and format instead of pretending.
- **Reactive avatar** — with the camera on, the robot notices anything
  genuinely new entering the feed or held up close, turns toward it, and
  reacts in its speech bubble, naming what it sees (spoken aloud when
  voice is on). It learns the standing scene first, so furniture doesn't
  set it off; the menu's React toggle (on by default) and "stop reacting"
  / "react on" control it. The robot hovers on a customizable idle field —
  by default four little unconnected rings tapering smaller downward in a
  wireframe cone from its bottom, motes drifting over them — and the agent
  can restyle the field (cone / motes / sparks / rings / bubbles / none,
  count, color, hover feel) per appearance or per state through the same
  JSON as its state machine.
- **Wallpapers** — the boot-up intro rains ones and zeros and the blank
  canvas wears a wireframe 3D space, by default. Ask the robot to restyle
  either one ("change the wallpaper to a cyan starfield", "put it back to
  default") and the new look is saved server-side; nothing restyles a
  wallpaper on its own — your ask is the only trigger.
- **Targeting** — lock onto up to three things; Terminator-style lock-on
  plates ride the tracked thing itself.
- **Voice** — replies are spoken aloud; tap the robot to talk (the
  avatar is the microphone — it shows a listening state while it accepts
  audio, your words display in the input bar, and the command runs when
  final). Chat mode is a separate page: read-only toward the
  canvas, and home of the wiring map (above).
- **Menu** — a four-tab sheet (Controls / Camera / Windows / Settings)
  rendered from a plain-data control registry (`client/src/registry.ts`):
  every control has one home, unavailable controls stay visible greyed
  with their reason instead of hiding until the camera is on, and the
  stage chips are shortcuts onto the same entries. The registry is the
  clean default a future JSON arrangement layer rearranges; protected
  entries (chat chip, menu button, camera off) can never be removed.
- **Hands and face** — on-device hand/face landmarks; overlays can ride a
  face or a hand; pinch to grab and move pieces.

## Prerequisites

- [Bun](https://bun.sh) 1.3.10+
- A modern browser with camera and microphone access
- API keys for live agent behavior (see `.env.example`): an LLM/vision API
  (`LLM_API_KEY`), a web-search API (`SEARCH_API_KEY`), a text-to-speech
  API (`TTS_API_KEY`). None of these live in this repo — you bring your own.
  The providers are your choice; the app only needs the contracts in
  [HARNESS.md](HARNESS.md). The database is a local SQLite file — no key
  needed.

## Quickstart

```sh
git clone https://github.com/sombraglitch/interface-robot.git
cd interface-robot
bun install
cp .env.example .env   # fill in keys for live agent behavior (optional for smoke tests)
bun run build          # builds the client bundle -> client/dist/
bun run start          # serves the client + the 38 server actions on :3000
```

Then open http://localhost:3000 in a browser, allow the camera, and ask it
to look at something. Without keys, the canvas, dock, and history work
fully; the AI actions answer with a clear missing-key error (or with
clearly-marked "[stub]" replies under `IR_STUB_AGENT=1` — see below).

On Windows, double-click the `Start Interface Robot` shortcut (or run
`scripts/start-interface-robot.cmd`) to start OpenCode and the app, then open
the app in your browser. The app keeps running after the launcher closes.

### Use OpenCode as the brain

With OpenCode 2.5.1 running and a model connected, set these in `.env`:

```ini
LLM_PROVIDER=opencode
OPENCODE_MODEL=openai/gpt-6.1-terra
```

Choose a model available in your OpenCode account. The OpenCode image bridge
currently supports OpenAI Responses models; other models can handle text only.
The app discovers the local OpenCode service and uses its existing credentials,
without putting a key in this repository. Each request uses a temporary
OpenCode session and does not save the robot's prompt or images to its history.
Camera images are sent to the selected model provider. Model usage may incur
charges.

Restart the app after changing `.env`. In OpenCode mode it listens only on
`127.0.0.1`, because its actions are not authenticated; other devices cannot
connect directly. Search still needs its own API key.

### OpenCode tools

Set `OPENCODE_CAPABILITIES=1` alongside `LLM_PROVIDER=opencode` to enable
on-demand browser and coding tasks. A short capability catalog is supplied
to the robot; the full tool catalog is discovered only for a task. The
robot asks you in the app before file edits, shell commands, browser actions,
and access to other folders. Existing OpenCode deny rules remain in force.

The browser uses a separate temporary profile, not your existing browser
session. OpenCode task sessions use an in-memory database; tool-generated
files or retained tool output can still be saved to disk. These tasks and the
small routing request use your configured model and may incur charges.

### OpenAI voice

Set `TTS_PROVIDER=openai-realtime`, `TTS_MODEL=gpt-realtime-2.1-mini`,
and `TTS_VOICE=alloy` in `.env`. Provide an OpenAI API key as
`TTS_API_KEY` or in the server's `OPENAI_API_KEY` environment variable.
Restart the app after changing the settings. Speech uses the OpenAI Realtime
API, sends the reply text to OpenAI, and may incur charges.

The older Speech API models `tts-1`, `tts-1-hd`, and `gpt-4o-mini-tts`
are scheduled to shut down on January 6, 2027.

## Verify it works

```sh
# Stub mode: all 38 actions over HTTP, no keys needed.
IR_STUB_AGENT=1 bun ./scripts/smoke-test.ts http://localhost:3000
```

On a fresh clone with no Muse access:

- [x] `bun install` completes from `bun.lock` / `package.json` with no
      `file:` dependency.
- [x] Migrations replay on an empty database; all 9 tables exist
      (`bun run migrate`).
- [x] `bun run build` produces the client bundle; `bun run start` serves
      the client + the 38 actions.
- [x] Smoke test: 56/56 checks pass against the stub agent (54/54 with
      no keys, AI actions failing honestly) — dock
      save/update/list/delete round-trips, canvas memory round-trip with
      dock link, tab strip save/get round-trip,
      wiring-map seed/save/reset round-trip with guide text present,
      look/proof capture round-trips, all 11 AI actions return
      schema-valid stub responses, history/capture round-trips, script
      repair, honest missing-key errors, 404 for unknown actions, 400
      for invalid args.
- [ ] Live agent behavior with real keys (LLM, search, TTS) — needs your
      keys in `.env`; not yet run end-to-end.
- [ ] Smoke test in a browser: camera starts, tracking gate activates, the
      agent locks a target, a spoken reply plays, a web-grounded answer
      renders with sources — needs a device with a camera.

"Clone and run" for the full app means the last two boxes too. The
server-side boxes are checked; the live boxes are yours.

## Repo layout

```
├── README.md            # this file — what it is, quickstart, smoke test
├── ARCHITECTURE.md      # client/server, actions, DB, slots/dock/targeting
├── HARNESS.md           # the harness seam contract + wiring a harness
├── API.md               # the 38-action reference (from the zod schemas)
├── TROUBLESHOOTING.md   # known gaps + workarounds
├── AGENTS.md            # agent guidance: build/run/test, the seam, rules
├── opencode.jsonc       # OpenCode project config (model, permissions, agent)
├── client/              # React 19 app (stage, chips, dock, chat, avatar)
├── server/              # actions + schema + seam + adapters + HTTP server
├── scripts/             # field-props generator + smoke test
├── drizzle/             # migrations 0001–0013 + meta/_journal.json
├── .env.example         # every key the adapters need (no real values)
├── .gitignore
├── space.json           # record of the Muse Space this was exported from
├── package.json / bun.lock
└── bunfig.toml          # Bun install config from the Space (cache dir is Space-specific)
```

## What's not in this repo (and why)

- **`app.db` + `blobs/`** — the live data (canvas memory, dock windows,
  build log, stored crops/captures, the edited wiring-map document). Deliberately private: the code is
  public, the owner's saved windows are not. The repo starts empty; the
  Space remains the live home until cutover.
- **`icon.webp`** — the app icon (29 KB WebP). The GitHub snapshot push
  carries UTF-8 text only, so the binary couldn't ride along. Add it via
  the GitHub web UI if you want it in the repo.
- **`node_modules/`, `dist/`, `.space-build*/`, `.harness/`, `audits/`** —
  build artifacts, not source. Rebuilt from `bun.lock`.
- **`data/`** — the local SQLite file and blob store, created on first run.
  Private local state, never committed.

## Docs for developers

- [ARCHITECTURE.md](ARCHITECTURE.md) — how the pieces fit.
- [HARNESS.md](HARNESS.md) — the five-function seam any harness implements.
- [API.md](API.md) — all 38 actions, request/response schemas.
- [TROUBLESHOOTING.md](TROUBLESHOOTING.md) — what breaks and what to do.

## Origin

Built with Muse as a Space (`edge-tracker`, "Interface Robot"); this
repository is its standalone home, so any agent harness — OpenCode or
otherwise — can connect to it. The JSON is the instruction set; the harness
is the cook.
