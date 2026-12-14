# Troubleshooting

Known gaps and failure modes in this repo, as of the 2026-12-12
wiring-map / instruction-ledger build (standalone server: Phases 2–4,
2026-12-10). If a Phase 5 step needed a
workaround, it goes here the same day — the docs are part of "done",
not an afterthought.

## The tool library (added 2026-12-10)

The dock's second list holds five built-in apps (`client/src/library.ts`):
Calculator (full keypad, chained operations), Notes (persists in the
browser's localStorage on the phone), Timer (countdown presets/custom +
stopwatch, timestamp-based), Weather (live your city conditions from
Open-Meteo — no key needed), Media (renamed from Video player,
2026-12-10: the demo clip is gone; an Open file button shows the user's
own photos and videos and plays their audio files from the device file
picker — nothing uploaded or stored — and YouTube/Vimeo links still
load). The agent operates every app through the library channel
(`libraryOpenId` / `libraryAction` on `drawFrame` / `placeOverlay` —
see API.md); each app has its own instruction set, shown only while
displayed or asked about. The library is reached by swiping up on the
displayed orb, which only flips the orb into the tool — tap the tool
to open the library, tap again to put it away; the mode is a saved
state and the dock chip wears the matching icon. Windows dragged onto
the tool file into the library (`dock_windows.list`, migration 0008);
"open media" opens the Media app ("open the library" / "video player"
still work as aliases). Things that look like bugs but aren't:
re-opening the live app is a deliberate no-op (a running timer or
half-typed note is never wiped); Weather covers your city only — other
places go through a web lookup; Media rejects links that aren't
YouTube/Vimeo. Honest probe gap from the Space build: the literal
pointer swipe was not driven by the probe (no drag/swipe op) — the flip
was verified through the menu route and the armed state, hint, and aria
were inspected; the user's thumb is the real test.

## Media analysis and section analysis (added 2026-12-10)

- Media analysis runs only on request (Analyze button, Ask box, or the
  `analyze` / `ask` library ops) — opening a file never triggers it.
  A YouTube/Vimeo link playing in the embed cannot be analyzed: no
  stills can be pulled out of an embed, and the app says so in the
  panel. Audio files are played, not listened to: `analyzeMedia`
  with `kind: "audio"` returns the plain statement plus the file's
  measured length and format — there is no speech-to-text anywhere
  in this app (inference rejects audio input; no STT CLI or local
  model), so never wire a fake transcription path.
- Section analysis is the Live AI loop's second mode (clock chip in the
  camera chip's drop-down + clock timer in the menu's Settings tab,
  10s default / 15 max; settings persist on the device). Sections run on the camera and picked
  videos; a photo keeps the frame loop. The section's sound is
  measurements only (per-second loudness, low/mid/high pitch shares)
  — the agent may say when sound happened and how loud it was, and
  must never claim to know what a sound was. Probe gap from the Space
  build: the live section engine against a real camera feed and mic
  could not be driven in the sandbox (no camera or mic there) — the
  loop was verified by source and through the `analyzeSection` action
  it feeds; the user's phone is the real check.

## The tab strip (added 2026-12-10)

Open windows live as tabs in a strip under the stage (`getCanvasTabs` /
`saveCanvasTabs`, `canvas_tabs` table, migration 0009, max 12 tabs).
Tabs accumulate — opening another window never closes one — and a tab
closes only on purpose (its ×, putting its window away in the dock,
erasing it, or clearing the screen); closing the active tab hands the
canvas to the most recently used remaining tab. Background tabs keep
running (added 2026-12-11): every open tab stays mounted, so a window
keeps its DOM, script state, and timers through a switch — a purely
in-script countdown (the library Timer's closure `endAt`) keeps
counting in the background instead of restarting, and closing a tab
is the only thing that stops its code.
The draggable edge and shrunk overlay tabs are
next layers, not this build. Wiping the canvas memory forgets the tabs
too.

## Chains, the look action, and the wiring map (added 2026-12-11/12)

- **Chains live in client memory.** An autonomous tab chain (Timer →
  proof photo → Notes) is a JSON script the agent writes ahead of
  time, executed by the client foundation. Closing the app
  mid-countdown ends the delegation — there is no server-side chain
  state to resume from. If no proof photo can be taken (camera off and
  can't wake, a picked photo/video feed), the note says so honestly
  instead of faking proof.
- **The look never shows the feed.** If a look seems to do nothing,
  check the camera permission first: the robot wakes the camera
  hidden, and a denied permission means no still and an honest
  no-photo reaction. It never wakes a sleeping camera unasked —
  curiosity looks only happen while the camera is already running
  with the feed hidden.
- **Map edits are live.** Editing an instruction piece's text or its
  wires in chat changes what the robot runs on the next pass — that is
  the design, not a bug. A piece with cleared text is switched off; a
  deleted piece is gone. If the robot starts behaving strangely after
  an edit, Reset in the map's JSON panel restores the extracted
  originals. The stored document is private owner data (`map_doc`);
  a fresh clone seeds the extracted map on first chat open.

## Menu, tap-to-talk, and history caps (added 2026-12-13)

- **"Where did the mic button go?"** — onto the robot. Tap the perch
  avatar to start/stop voice input; it shows a listening state (rings,
  mic badge, bubble) while accepting audio, words display in the input
  bar, and the command runs when final. A blocked mic or unsupported
  browser shows a notice instead. Chat mode never had a mic; it stays
  typed.
- **A control looks greyed out** — that's the registry working: the
  four-tab menu (Controls / Camera / Windows / Settings) shows every
  control in its one home, greyed with a one-line reason ("Needs the
  live camera") when it can't work right now, instead of hiding it
  until the camera is on. Panels is an inspector now, not a second
  menu.
- **"Answer: Must be 1200 characters or fewer"** — fixed 2026-12-13.
  The failing cap was the conversation history re-sent with each
  message, not the reply: one long answer poisoned the session and
  every later message (and Retry) was rejected. History caps now cover
  everything the app produces (question 1000, answer 2000) and
  anything longer is trimmed for the prompt instead of rejected, so
  history can never lock a conversation again.

## The standalone server works; live agent behavior needs keys

Phases 2–4 are done: local SQLite via Drizzle + libsql, filesystem
blob store, Bun HTTP server on `POST /actions`, plain Bun client
build. `bun install` has no `file:` dependency. The AI actions need
keys in `.env` (`LLM_API_KEY`, `SEARCH_API_KEY`, `TTS_API_KEY`) —
without them they fail honestly naming the missing key. For UI smoke
tests without keys, run the server with `IR_STUB_AGENT=1`; the stub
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

The chat instruction set's text lives in the wiring-map document now
(the instruction ledger), and its built-in default describes the app
as running inside a Muse Space. As a pass loads the guide, the seam's
runtime description (`platformParagraph` + `voice`, from
`server/src/seam.ts`) is substituted in — the standalone server
wording here, the Space wording in
`server/src/adapters/muse-reference.ts` — and with no runtime
description present the guide's own Space wording stands, so the
prompt stays one-to-one across harnesses. If the owner edits the chat
piece's text in the map, his text is what runs; the substitution only
rewrites the platform paragraph and the voice phrase when they are
present in the text. The dock (swipe up on the displayed orb to flip it into
the tool, tap to open the library — no permanent tool card) and the
camera chip's drop-down (a row of icon chips) are described as they
currently are. `speakReply`'s description says "the app's configured
text-to-speech voice" instead of "Muse's default voice".

## No server-side query invalidation broadcast

In the Space, `ctx.invalidateQueries` pushed invalidations to the
client. Standalone it is a no-op — the client invalidates its own
queries explicitly after every mutation (`client/src/App.tsx`). If a
view looks stale after a mutation, the fix is a client-side
invalidation call, not a server change. There is also no failure
notice for mutations yet: a failed mutation returns an HTTP error to
the caller but the UI does not yet show a global notice — check the
server log / network response.

## MediaPipe models load from public CDNs at runtime

The tracker loads WASM and models lazily from:

- `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm`
- `https://storage.googleapis.com/mediapipe-models/...` (`hand_landmarker`,
  `face_landmarker`, `efficientdet_lite0.tflite`, `pose_landmarker_lite`)

No API key needed, but a clone depends on those URLs staying up. Pin or
vendor the exact URLs in the repo so a clone doesn't depend on CDN drift. If
the model can't load, the app shows one honest notice and tracking continues
with edges alone. The Body tracker shows its own honest notice when the pose
model can't load and reports no skeleton — never a fake one.

## The overlay disappeared / a piece is dead but looks fine

Classically one missing closing brace in the JS slot — it stops the whole
script, so every button on the piece is dead even though the piece looks
fine. `repairSavedScripts` exists for exactly this: it restores
provably-missing braces and saves the repair back. Also check the slot rule:
slot CSS must never set `position`, `inset`, `width`, or `height` on
`#ov-root` — doing so collapsed the Pac-Man piece once.

## Camera / tracking doesn't start

- Tracking is OFF by default in camera mode — the agent switches it on.
  If nothing is boxed, the gate is probably off, not broken.
- The tracker caps at 3 objects; a fourth is refused while slots are
  occupied, by design.
- Mirror mode hides the feed on purpose (camera keeps running for hand
  tracking and the agent's eyes). If the stage is blank but the camera is
  on, check `feedHidden`.

## Voice replies don't play

`speakReply` needs `TTS_API_KEY` (see `.env.example`). Without it the
action fails honestly — the client falls back to nothing, not to the
device voice (the owner asked for Muse's voice instead of the device's).
Voice *input* is browser-native and works without any adapter.

## Web answers come back empty

The lookup second-pass in the ask/draw/place actions needs
`SEARCH_API_KEY` (Brave Search by default, `SEARCH_PROVIDER=brave`).
An empty search yields an honest "came up empty" answer, never
invented facts. If an answer shows no sources, the search returned
nothing — check the search API key first.

## Live data isn't in the repo

`app.db` and `blobs/` were deliberately left out (private owner data). A
fresh clone starts with an empty canvas, an empty dock, an empty build
log, and no stored wiring map (the extracted seed loads on first chat
open). That is by design, not a missing file. If the owner wants the seed
export (canvas memory, dock windows, build log, stored images, his
edited map document), it is a separate step — see the migration plan.

## `icon.webp` is missing

The GitHub snapshot push carries UTF-8 text only, so the binary app icon
couldn't ride along. Add it via the GitHub web UI (drag-and-drop into the
repo root) if you want it in the repo. It is cosmetic; nothing in the app
depends on it to run.

## Stale numbers in the plan

The migration plan's inventory counted "35 snapshot source files"; the
on-disk source set at export time was 33 files (31 code/config +
`AGENTS.md` + `DATA-PLAN.md`). The difference is build-generated files
(`server/.generated/privileged.contract.ts`, `.tsbuildinfo` files) and the
`.xmds-icon` marker — correctly excluded, not source. Those counts are
history now: the app has grown since (chains, look, wiring map), and
`App.tsx` alone is roughly fifteen thousand lines (20,753 before the
2026-12-14 top-section split into 14 domain modules). Current counts live
in README.md / ARCHITECTURE.md.

## Port already in use

The server defaults to port 3000. If something else is listening there,
set `PORT` in `.env` (e.g. `PORT=3100`) — the smoke test takes the base
URL as an argument: `bun ./scripts/smoke-test.ts http://localhost:3100`.
