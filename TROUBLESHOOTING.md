# Troubleshooting

Known gaps and failure modes, and what to do about each. Current
behavior only — how the app got here lives in git history.

## The tool library

The dock's second list holds five built-in apps (`client/src/library.ts`):
Calculator, Notes (persists in the browser's localStorage), Timer
(countdown presets/custom + stopwatch, timestamp-based), Weather
(live your location conditions from Open-Meteo — no key needed), and
Media (Open file shows the user's own photos and videos and plays
their audio from the device file picker — nothing uploaded or
stored — and YouTube/Vimeo links load). The agent operates every app
through the library channel (`libraryOpenId` / `libraryAction` on
`drawFrame` / `placeOverlay` — see API.md); each app has its own
instruction set, shown only while displayed or asked about. The
library is reached by swiping up on the displayed orb, which only
flips the orb into the tool — tap the tool to open the library, tap
again to put it away; the mode is a saved state and the dock chip
wears the matching icon. Windows dragged onto the tool file into the
library (`dock_windows.list`, migration 0008). Things that look like
bugs but aren't: re-opening the live app is a deliberate no-op (a
running timer or half-typed note is never wiped); Weather covers
your location only — other places go through a web lookup; Media
rejects links that aren't YouTube/Vimeo.

## Media analysis and section analysis

- Media analysis runs only on request (Analyze button, Ask box, or
  the `analyze` / `ask` library ops) — opening a file never triggers
  it. A YouTube/Vimeo link playing in the embed cannot be analyzed:
  no stills can be pulled out of an embed, and the app says so in
  the panel. Audio files are played, not listened to: `analyzeMedia`
  with `kind: "audio"` returns the plain statement plus the file's
  measured length and format. There is no speech-to-text anywhere in
  this app — never wire a fake transcription path.
- Section analysis is the Live AI loop's second mode (clock chip in
  the camera chip's drop-down + clock timer in the menu's Settings
  tab, 10s default / 15 max; settings persist on the device).
  Sections run on the camera and picked videos; a photo keeps the
  frame loop. The section's sound is measurements only (per-second
  loudness, low/mid/high pitch shares) — the agent may say when
  sound happened and how loud it was, and must never claim to know
  what a sound was.

## The tab strip

Open windows live as tabs in a strip under the stage
(`getCanvasTabs` / `saveCanvasTabs`, `canvas_tabs` table, migration
0009, max 12 tabs). Tabs accumulate — opening another window never
closes one — and a tab closes only on purpose (its ×, putting its
window away in the dock, erasing it, or clearing the screen);
closing the active tab hands the canvas to the most recently used
remaining tab. Background tabs keep running: every open tab stays
mounted, so a window keeps its DOM, script state, and timers
through a switch — closing a tab is the only thing that stops its
code. Wiping the canvas memory forgets the tabs too.

## Chains, the look action, and the wiring map

- **Chains live in client memory.** An autonomous tab chain (Timer →
  proof photo → Notes) is a JSON script the agent writes ahead of
  time, executed by the client foundation. Closing the app
  mid-countdown ends the delegation — there is no server-side chain
  state to resume from. If no proof photo can be taken (camera off
  and can't wake, a picked photo/video feed), the note says so
  honestly instead of faking proof.
- **The look never shows the feed.** If a look seems to do nothing,
  check the camera permission first: the robot wakes the camera
  hidden, and a denied permission means no still and an honest
  no-photo reaction. It never wakes a sleeping camera unasked —
  curiosity looks only happen while the camera is already running
  with the feed hidden.
- **Map edits are live.** Editing an instruction piece's text or its
  wires in chat changes what the robot runs on the next pass — that
  is the design, not a bug. A piece with cleared text is switched
  off; a deleted piece is gone. If the robot starts behaving
  strangely after an edit, Reset in the map's JSON panel restores
  the extracted originals. The stored document is private owner data
  (`map_doc`); a fresh clone seeds the extracted map on first chat
  open.

## Menu, tap-to-talk, and history caps

- **"Where did the mic button go?"** — onto the robot. Tap the perch
  avatar to start/stop voice input; it shows a listening state
  (rings, mic badge, bubble) while accepting audio, words display
  in the input bar, and the command runs when final. A blocked mic
  or unsupported browser shows a notice instead. Chat mode never
  had a mic; it stays typed.
- **A control looks greyed out** — that's the registry working: the
  four-tab menu (Controls / Camera / Windows / Settings) shows every
  control in its one home, greyed with a one-line reason ("Needs
  the live camera") when it can't work right now, instead of hiding
  it until the camera is on. Panels is an inspector, not a second
  menu.
- **Conversation-history caps are a guardrail.** History re-sent
  with each message is capped (question 1000, answer 2000 chars)
  and anything longer is trimmed for the prompt, never rejected.
  Never lower the caps below what the app itself produces, and
  never reject over-long history — either one can lock a
  conversation out.

## The standalone server works; live agent behavior needs keys

Local SQLite via Drizzle + libsql, filesystem blob store, Bun HTTP
server on `POST /actions`, plain Bun client build. `bun install`
has no `file:` dependency. The AI actions need keys in `.env`
(`LLM_API_KEY`, `SEARCH_API_KEY`, `TTS_API_KEY`) — without them
they fail honestly naming the missing key. For UI smoke tests
without keys, run the server with `IR_STUB_AGENT=1`; the stub
returns deterministic "[stub]"-marked replies (never a live reply).
There is no stub audio — `speakReply` fails honestly without
`TTS_API_KEY`.

## The agent's answers are only as good as the model behind the seam

`inference.complete` is the hardest replacement. The prompts and zod
schemas port as text, but the model, the image attachments, and the
structured-output enforcement need a real LLM/vision API. If a pass
returns malformed JSON, the action throws and the client reports it
honestly — check the model first, then the schema.

## The `chatReply` prompt is harness-aware

The chat instruction set's text lives in the wiring-map document
(the instruction ledger), and its built-in default describes the
app as running inside a Muse Space. As a pass loads the guide, the
seam's runtime description (`platformParagraph` + `voice`, from
`server/src/seam.ts`) is substituted in — the standalone server
wording here, the Space wording in
`server/src/adapters/muse-reference.ts` — and with no runtime
description present the guide's own Space wording stands, so the
prompt stays one-to-one across harnesses. If the chat piece's text
is edited in the map, the edited text is what runs; the
substitution only rewrites the platform paragraph and the voice
phrase when they are present in the text. `speakReply`'s
description says "the app's configured text-to-speech voice"
instead of "Muse's default voice".

## No server-side query invalidation broadcast

Standalone, `ctx.invalidateQueries` is a no-op — the client
invalidates its own queries explicitly after every mutation. If a
view looks stale after a mutation, the fix is a client-side
invalidation call, not a server change. There is also no failure
notice for mutations yet: a failed mutation returns an HTTP error
to the caller but the UI does not yet show a global notice — check
the server log / network response.

## MediaPipe models load from public CDNs at runtime

The trackers load WASM and models lazily (shared loader:
`client/src/mediapipe.ts`) from:

- `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm`
- `https://storage.googleapis.com/mediapipe-models/...`
  (`hand_landmarker`, `face_landmarker`, `efficientdet_lite0.tflite`,
  `pose_landmarker_lite`)

No API key needed, but a clone depends on those URLs staying up.
Pin or vendor the exact URLs in the repo so a clone doesn't depend
on CDN drift. If a model can't load, the app shows one honest
notice and tracking continues with edges alone. The Body tracker
shows its own honest notice when the pose model can't load and
reports no skeleton — never a fake one.

## The overlay disappeared / a piece is dead but looks fine

Classically one missing closing brace in the JS slot — it stops the
whole script, so every button on the piece is dead even though the
piece looks fine. `repairSavedScripts` exists for exactly this: it
restores provably-missing braces and saves the repair back. Also
check the slot rule: slot CSS must never set `position`, `inset`,
`width`, or `height` on `#ov-root`.

## Camera / tracking doesn't start

- Tracking is OFF by default in camera mode — the agent switches it
  on. If nothing is boxed, the gate is probably off, not broken.
- The tracker caps at 3 objects; a fourth is refused while slots
  are occupied, by design.
- Mirror mode hides the feed on purpose (camera keeps running for
  hand tracking and the agent's eyes). If the stage is blank but
  the camera is on, check `feedHidden`.

## Voice replies don't play

`speakReply` needs `TTS_API_KEY` (see `.env.example`). Without it
the action fails honestly — the client falls back to nothing, not
to the device voice. Voice *input* is browser-native and works
without any adapter.

## Web answers come back empty

The lookup second-pass in the ask/draw/place actions needs
`SEARCH_API_KEY` (Brave Search by default,
`SEARCH_PROVIDER=brave`). An empty search yields an honest "came
up empty" answer, never invented facts. If an answer shows no
sources, the search returned nothing — check the search API key
first.

## Live data isn't in the repo

`app.db` and `blobs/` are private owner data and are not in this
repo. A fresh clone starts with an empty canvas, an empty dock, an
empty build log, and no stored wiring map (the extracted seed
loads on first chat open). That is by design, not a missing file.

## `icon.webp` is missing

The GitHub snapshot push carries UTF-8 text only, so the binary app
icon couldn't ride along. Add it via the GitHub web UI
(drag-and-drop into the repo root) if you want it in the repo. It
is cosmetic; nothing in the app depends on it to run.

## Port already in use

The server defaults to port 3000. If something else is listening
there, set `PORT` in `.env` (e.g. `PORT=3100`) — the smoke test
takes the base URL as an argument:
`bun ./scripts/smoke-test.ts http://localhost:3100`.
