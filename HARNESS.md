# Harness

How any agent harness (OpenCode, or anything else) connects to Interface
Robot. The app does not care which harness drives it — it cares that the
harness implements five functions with the contracts below. The app owns the
prompts and the zod schemas; the harness owns the model call.

## One codebase, two harnesses

The Spaces version (running in Muse) and this standalone version share
one codebase: the same client, the same 34 actions, the same prompts and
schemas. The harness adapter is the **single point of difference**.

- Standalone (this repo): `server/src/seam.ts` + the adapters in
  `server/src/adapters/` — an OpenAI-compatible LLM adapter, a Brave
  search adapter, an OpenAI-compatible TTS adapter, a local SQLite DB,
  and a filesystem blob store.
- Spaces: the same seam, with a Muse adapter — `ctx.inference.complete`,
  `ctx.tool.web_search`, `ctx.db`, `ctx.blobs`, and the host `tts` CLI
  behind the same five functions. See
  `server/src/adapters/muse-reference.ts`, which documents exactly what
  that adapter would delegate to (it cannot run outside Muse).

That is what makes testing apples-to-apples: a behavior difference
between the two versions is a harness difference, not an app difference.
Verified in this repo by diffing the ported files against the Space
tree — `server/src/actions.ts` differs in exactly two import lines
plus the harness-aware prompt composition (below),
`client/src/App.tsx` in exactly the SDK-touching spots (see
TROUBLESHOOTING.md).

The seam also carries one piece of data, not a function: `runtime` —
the harness-provided wording for the platform paragraph and the voice
(`platformParagraph` + `voice`). Standalone supplies the
standalone-server wording; the Muse adapter
(`server/src/adapters/muse-reference.ts`) supplies the Space wording.
The shared prompt code in `server/src/actions.ts` composes the
`chatReply` prompt from `ctx.runtime` and falls back to the Space
wording when it is absent, so the Space keeps its wording even before
it adopts the seam — the next Space sync ports the composition as-is.

## The seam: five functions (plus the runtime description)

The server code in `server/src/actions.ts` calls these through `ctx`
(the same `Ctx` shape the Space actions were written against).
Standalone, `server/src/ctx.ts` builds that `ctx` from the seam. Only
the `ctx.*` call sites' backing changes; the prompts, schemas, and
handler logic stay.

### 1. `inference.complete` — the agent's brain

```ts
complete(
  prompt: string,                // prompt lines, joined with "\n"
  opts: {
    schema: z.ZodType,           // structured-output schema (zod)
    images?: { dataBase64, mimeType, filename, caption }[],
    system?: string,
    timeout_secs?: number,       // 60 for most passes
  },
): Promise<z.infer<typeof schema>>
```

- **What it is:** an LLM/vision call that returns JSON matching the given
  zod schema, with optional image attachments (base64 JPEG/PNG, up to
  4,000,000 chars each). Structured output is requested as a JSON
  object and enforced locally by the Zod parse, so the adapter works
  with providers that do not support strict `json_schema` mode.
- **Used by:** `askAboutRegion`, `askAboutScene`, `analyzeFrame`,
  `analyzeSection`, `analyzeMedia`, `drawFrame`, `placeOverlay`, `saveCapture`, `identifyItem`, `webSearch`,
  `quickReply`, `chatReply` — 13 of the 34 actions. This is the hardest replacement: the
  prompts and schemas port as text, but the model, the image attachments,
  and the structured-output enforcement all need a real LLM/vision API
  behind the seam. The app's quality tracks the model's quality.
- **What the harness provides:** any image-capable model with structured
  output (JSON schema) support. The model must be able to take a base64
  image and return JSON that validates against the passed zod schema.
- **Standalone adapter:** `server/src/adapters/llm.ts`
  (OpenAI-compatible chat completions; `LLM_BASE_URL` points it at any
  compatible endpoint).
- **Without a key:** the adapter throws a clear error naming
  `LLM_API_KEY`. With `IR_STUB_AGENT=1` it returns deterministic,
  "[stub]"-marked responses so the UI can be smoke-tested without keys
  (`server/src/adapters/stub.ts`) — a shape test, never a live reply.
- **Env:** `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL` (see `.env.example`).

### 2. `web_search` — real web search

```ts
web_search(query: string, opts?: { timeout_secs?: number })
  : Promise<{ content: { summary: string, vertical: string,
      results: { title, url?, source?, snippet?, published_at?,
                 last_updated_raw?, favicon_url?, rank, is_index_page }[],
      sources: { title, url }[] } }>
```

- **What it is:** query in, results with verbatim URLs out. The app copies
  result URLs into answers and cards verbatim — the model only ever returns
  result *indices*; URLs are attached server-side from the actual results.
- **Used by:** `identifyItem`, `webSearch`, and the lookup second-pass in
  the ask/draw/place actions (when the frame can't hold the fact, the
  action searches and re-runs the pass with the results). A failed search
  degrades to an empty list — callers compose honestly from that.
- **What the harness provides:** any search API. The app's contract is
  "query in, results with verbatim URLs out".
- **Standalone adapter:** `server/src/adapters/search.ts` (Brave Search
  API; `SEARCH_API_URL` can point it elsewhere).
- **Env:** `SEARCH_API_KEY`, `SEARCH_PROVIDER`, `SEARCH_API_URL`.

### 3. `db` — Drizzle ORM

```ts
db: Drizzle instance over the 8 tables in server/src/schema.ts
    (region_questions, captures, saved_interfaces,
     canvas_state, canvas_creations, dock_windows, canvas_tabs)
```

- **What it is:** the same Drizzle schema, pointed at a self-hosted
  database. Migrations `drizzle/0001–0010` replay as-is
  (`bun run migrate`, or automatically on server start).
- **Standalone:** a local SQLite file via Drizzle + libsql
  (`server/src/db.ts`). Postgres also works — same tables, same
  migrations.
- **Env:** `DATABASE_URL` (e.g. `file:./data/app.db`).

### 4. `blobs` — image storage

```ts
blobs.put(key: string, data: Buffer|string, opts?: { contentType }): Promise<void>
blobs.getUrl(key: string): Promise<string>   // "./blobs/<key>", served by the server
blobs.delete(key: string): Promise<void>
blobs.head(key: string): Promise<BlobMetadata | null>
blobs.list(prefix?: string): Promise<BlobMetadata[]>
```

- **What it is:** keyed storage for crops, scene frames, and capture
  images. Only the key (`image_blob_key`) is stored in SQL.
- **Used by:** `askAboutRegion`, `askAboutScene`, `saveCapture`.
- **Standalone:** a local filesystem directory
  (`server/src/blobs.ts`, `./data/blobs/<key>`), served at
  `GET /blobs/*`. S3-compatible storage can replace it behind the same
  put/get-by-key interface.
- **Env:** `BLOB_DIR`.

### 5. `speak` — text to speech

```ts
speak(text: string): Promise<{ audioBase64: string, mimeType: string }>
```

- **What it is:** text in, audio out (MP3, base64-encoded, max ~8 MB).
  The client plays it. Text is at most 1500 chars.
- **Used by:** `speakReply` only. Voice *input* needs no replacement
  (browser Web Speech API).
- **What the harness provides:** any TTS API in a chosen voice. The voice
  choice is the owner's later call; any provider works as long as it
  returns audio the client can play. There is no stub audio — a spoken
  reply either plays real audio or fails honestly.
- **Standalone adapter:** `server/src/adapters/tts.ts`
  (OpenAI-compatible `/audio/speech`).
- **Env:** `TTS_API_KEY`, `TTS_BASE_URL`, `TTS_MODEL`, `TTS_VOICE`.

## The RPC layer (the other half of the seam)

Beyond the five functions, the harness (or the standalone server) must serve
the client:

- **HTTP server** — `server/src/server.ts` (Bun) exposes the 34 actions
  at `POST /actions` with the same names and zod request/response
  schemas, serves the built client at `/`, and blob files at
  `GET /blobs/*`. See [API.md](API.md) for the action reference.
- **Static client build** — `client/build.mjs` runs a plain Bun build
  over `client/index.html` into `client/dist/` (plus the field-props
  generator, `scripts/generate-field-props.ts`, which replaces the SDK's
  `actionFields` macro — same output, no SDK).
- **Cache invalidation** — `ctx.invalidateQueries` is a server-side no-op
  standalone; the client invalidates its own queries explicitly after
  every mutation (see `client/src/App.tsx`).

## Wiring a harness (OpenCode first)

OpenCode is the first plug into the seam — the app does not depend on
it. Any harness speaking the seam works. To connect OpenCode:

1. Clone the repo and start the app (`bun install && bun run build &&
   bun run start`) — OpenCode works on the local checkout.
2. `opencode.jsonc` at the repo root gives OpenCode the project setup:
   a default model, least-privilege shell permissions (ask by default,
   allow only the project's `bun`/`curl` commands, deny `git push`,
   `rm`, `sudo`), and a `robot-driver` agent that knows how to drive
   the running app. No keys live in the repo config — each developer
   connects their own provider (`/connect` or `OPENCODE_API_KEY` /
   `ANTHROPIC_API_KEY`).
3. `AGENTS.md` at the repo root is picked up automatically and tells the
   agent how to build, run, test, and drive the app.
4. Drive the running app over HTTP: `POST /actions` with JSON
   `{action, args}` (see [API.md](API.md)), e.g.
   `curl -s localhost:3000/actions -H 'content-type: application/json' \
     -d '{"action":"listDockWindows","args":{"limit":60}}'`.
   Slots, dock windows, and targeting config are JSON the harness reads
   and writes through those actions (or directly in the SQLite DB).
5. Verify with the smoke test: `IR_STUB_AGENT=1 bun
   ./scripts/smoke-test.ts http://localhost:3000` (see
   [README.md](README.md#verify-it-works)).

A typed MCP wrapper around `POST /actions` is a later step, not built
yet — the `mcp.servers` block in `opencode.jsonc` is commented out
until `mcp-server.ts` exists. The curl path works today with no app
change.

## The tool library (the dock's second list)

The orb dock holds a second list beside the saved windows: five built-in
general-purpose apps, authored as overlay slots in `client/src/library.ts`
(Calculator, Notes, Timer, Weather, Media). They are not just
windows to display — the agent **operates** them on the user's behalf
through the library channel, and the harness drives that channel through
the same two response fields on `drawFrame` / `placeOverlay`:

- `libraryOpenId: string | null` — the id of a library app the user asked
  to open by name ("open the calculator"). The client puts the built-in
  app on the canvas itself; the harness never rebuilds a library app in
  the slots.
- `libraryAction: { appId, op, expression?, text?, seconds?, url? } | null`
  — operate the open app. The client opens the app first if it isn't up,
  then hands the action to the app's own control surface
  (`root.__lib.exec`), which does the work and reports what it did.
  Validated server-side by `cleanLibraryResult` (unknown app/op dropped,
  fields capped; a video URL must be an http(s) link — the player itself
  enforces YouTube/Vimeo).

| App | Ops the harness can call |
| --- | --- |
| `calculator` | `calculate` (expression), `clear` |
| `notes` | `append` (default), `note`, `replace`, `read`, `clear` |
| `timer` | `start` (seconds — sets *and* starts), `set`, `stopwatch`, `pause`, `reset`, `read` |
| `weather` | `check`, `refresh`, `read` |
| `media` | `load` (url), `open`, `stop`, `analyze`, `ask` (text), `read` |

The old `video` id maps to `media` server-side; the `demo` op is gone
with the demo clip. `open` pops the device file picker for the user —
the agent cannot pick a file itself, and its instructions say so.

Per-app instruction sets, pointer-style: the main instruction set carries
only a one-line pointer per app (`LIBRARY_CATALOG` in
`server/src/actions.ts`), so the standing prompt stays uncluttered. An
app's full instruction set rides along only when it is in play — displayed
on the canvas (detected from the `data-lib-app` marker in the current
slots) or named in the user's instruction, including when they ask about
it ("how do I use the timer?"). Hidden by default, findable on ask, never
sealed away.

Notes on the apps themselves: Notes persists in the browser's localStorage
on the phone; Weather fetches live Springdale, Arkansas conditions from
Open-Meteo (no key, CORS-open) and covers Springdale only — other places
go through a web lookup; Media shows the user's own photos and videos and
plays their audio files from the device file picker (nothing uploaded or
stored), and still loads YouTube / Vimeo links; re-opening the app
that is already live is a no-op, so a half-typed note or a running timer is
never wiped.

Reaching the library (the swipe design, 2026-12-10): there is no tool
card in the windows feed. Swipe up on the orb while it is displayed but
unselected and it flips into the tool — displayed only, the library does
not open. Tap the displayed tool to open the library; tap it again to
put the library away (back to the tool displayed, swipe re-armed). A
tiny "↑ swipe" hint rides under the orb/tool while the swipe is armed.
The mode is a saved state (localStorage): the dock reopens in whichever
form it was left in, and the dock chip wears the matching icon (green
orb / amber wrench). Dragging the current window's icon onto the tool
files it into the library (`dock_windows.list = "library"`, migration
0008); dropping it on the orb files it with the saved windows, and a
window can be moved between the lists by dragging it onto the other
form. The menu's "Tool library" button and the "open the library" voice
command still raise the library open — they are explicit open commands,
not the gesture.

Agent save job (`dockSave`, 2026-12-10): `drawFrame` / `placeOverlay`
responses may carry `dockSave: { list: "windows" | "library" } | null`
— the third dock job in `DOCK_GUIDE`. "Save this to the dock" files the
current canvas window in the saved-windows list; "save this to the
tools" / "save this to the tool library" files it in the tool library.
The client carries it out through the same `saveDockWindow` path the
manual drag uses; the list name is validated server-side by
`cleanDockResult`. The wording trap: the built-in apps are tools to open
and operate, while "save to the tools" files the window — never a
`libraryAction`.

Show response — the intro (`intro`, 2026-12-10): `placeOverlay`
responses may carry `intro: { line: string (1–240), mode: "stay" |
"drift" | "stage" (default "stage"), avatar: avatarSpec } | null`
— the show-response opening. The harness returns it like any field;
`mode` says how far the performance travels: "stay" performs in place,
"drift" inches to a linger spot, "stage" takes the full trip to the
middle. The intro is its own task: an intro pass carries only the
greeting, and the job rides the response's chain steps, running
afterwards as its own pass — the client performs the intro first (the
avatar runs its movement plan and says the line — spoken aloud,
settling in the chat bubble at once), then fires the job's first chain
step the moment the intro ends — tap to skip, the plan reaching its
final state, or a 25s fallback. Chain steps and failed steps never
carry one (dropped server-side); the plan is choreographed fresh per
ask, freeform, never a fixed script. The loop closes with `closing`
(`{ line, avatar }` on `placeResponse`): the pass that completes an
intro-opened job returns it, and the robot performs it in place as the
build lands, speaking the line — gated server-side to the final step of
an intro-opened chain only. Spoken replies are audio only: the green
3D-letter voice caption overlay was removed entirely (2026-12-10) —
answers live in the chat bubble.

### Tab strip — `getCanvasTabs` / `saveCanvasTabs` (foundation layer)

Open windows live as tabs in a strip under the stage. Opening another
window — a saved window from the dock, a library app, or the strip's +
for a fresh blank tab — adds a tab instead of replacing what's up; tabs
stay open until closed on purpose (×, putting the window away in the
dock, erasing it, or clearing the screen), and closing the active tab
hands the canvas to the most recently used remaining tab. "new tab" /
"close tab" / "next tab" work by voice or text. The strip persists
server-side (`canvas_tabs` table, migration 0009, max 12 tabs), so open
tabs come back when the app reopens. Every open tab stays mounted and
running in the background (added 2026-12-11) — switching tabs changes
only which window is displayed, never rebuilds a window or restarts
its script, so a countdown started in one tab keeps counting while
the user works in another; closing a tab is the only thing that stops
its code. The draggable edge and shrunk overlay tabs are next layers,
not this build.

### Media analysis — `analyzeMedia` (on request only)

Media can analyze the file the user has opened, but only when asked —
opening a file never triggers it. The user asks with the Analyze button
or the Ask box in Media's analysis panel, or in chat/voice ("analyze
this", "what's in this photo?"); the harness drives it through the
library channel (`libraryAction` op `analyze`, follow-ups op `ask` with
`text`, op `read` to report the latest analysis text). The client grabs
the stills itself (the photo itself; up to five frames sampled in order
across a video) and calls `analyzeMedia` with `kind`, `fileName`,
`frames`, an optional `question`, and the file's session `history`
(held client-side, max 8 turns). The response is `{ label, answer,
sources }` — a full read on the opening ask, or the answer to the
specific question on follow-ups. When the answer needs facts the
stills cannot hold, the action asks for a web lookup and a second pass
composes the answer from stills plus results. Nothing is persisted:
no rows, no blobs — the file stays the user's and the analysis lives
only in the session's panel.

Honest limits, built into the action: a YouTube/Vimeo link playing in
the embed cannot be analyzed (no stills can be pulled out of an
embed); audio files cannot be listened to — for `kind: "audio"` the
action runs no inference and returns the plain statement plus the
measured facts the client sent (`audioFacts`: duration, format).
There is no speech-to-text anywhere in this app (the runtime's
inference rejects audio input; no STT CLI or local model was found),
so a harness must never wire a fake transcription path or claim an
audio file was heard.

### Section analysis — `analyzeSection` (the Live AI loop's second mode)

The loop's analysis comes in two modes, switched by a toggle in the
camera chip's menu: single frames (`analyzeFrame`, the original) or
sections. In sections mode the client records a stretch of the feed —
10 seconds by default, 15 at most, 3 at minimum, set by a clock timer
in the app menu beside the chat box — samples four stills in order
across it, captures one final still at the section's very end (the
LAST FRAME, named outright with the second it was taken at), snapshots
the tracked rectangles in that same moment so their positions are
positions in the last frame, measures the
section's sound on the device, and fires `analyzeSection` at the
section's end. The action returns what HAPPENED across the section
(what moved, entered, left, or changed) as the narration, plus the
same per-rectangle labels, focus, next-step offer, tracking-gate
order, and targeting maintenance as a frame pass, and the client
applies it through the exact same path (`applyLivePassResult`). Overlays,
focus picks, and labels anchor to the last frame's layout — earlier stills
are history. The response IS `analyzeResponse`. Sections run on the camera and on
picked videos; a photo has no sections and keeps the frame loop, and
the frame loop stands down while sections drive so the two never
stack. If the previous section's pass is still in flight, the new
section is dropped, never stacked. Both settings (mode, length)
persist on the device (localStorage
`interface-robot.section-analysis.v1`). Chat/voice commands:
"section analysis" / "sections on" / "frame mode" / "single frame"
flip the toggle; "section length 12" sets the length (clamped) and
switches sections on.

The sound is measurements only, never hearing: while a section runs,
an AnalyserNode meter reads per-second loudness (RMS) and the
low/mid/high pitch-band energy split — from a mic-only stream on
camera (analysis-only, never played back, never stored), or the
picked video's own sound via `captureStream`. The `audio` field of
the request carries `perSecond` (one RMS value per second, ≤15),
`lowShare` / `midShare` / `highShare`. A section's sound counts as
measured only if every second was sampled; any failure leaves the
sound null and the section is read from its stills alone. The
action's prompt carries a SOUND HONESTY rule: the agent may say when
sound happened and how loud it was and line that up with what the
stills show — it must never claim to know what a sound was, no speech
content, no naming a sound's source unless a still plainly shows it.
Nothing is persisted — sections, stills, and sound numbers are
per-pass, like frame snapshots. No DB migration: mode, length, and
readouts are device/session state like the other toggles.

### Trackers — one at a time

Three trackers, exactly one running at a time (never two together), all
on-device:

- **Objects** — the rectangle tracker: MediaPipe ObjectDetector first
  (whole objects with labels), the edge detector as fallback. Rectangles,
  targeting locks, and the tracking gate live here.
- **Hands** — hand + face landmarks (real fingertips, pinch, face box).
  Runs only while Hands is the active tracker.
- **Body** — full-body pose tracking (MediaPipe PoseLandmarker, 33
  landmarks). The skeleton is drawn in violet with a BODY tag; the named
  joints (shoulders, elbows, wrists, hips, knees, ankles, nose) ride in
  `bodyParts.pose` on the authoring passes, so form, drift, and set
  completion read them.

The user cycles them by tapping the on-stage tracker toggle at the
bottom-left (Off → Objects → Hands → Body → Off); the same cycle lives in
the app menu, a Trackers panel in the deck, and voice/text commands
("next tracker", "body tracking", "hand tracking", "object tracking").
The agent activates one at a time through the `tracker` field of its
passes (`analyzeResponse`, `drawResponse`); every pass is told which
tracker is running through the request's `activeTracker` field. Switching
replaces the running tracker and clears its layer. The legacy
`tracking: "on" / "off"` order still means Objects / off. Tracker choice
is session UI state — no DB migration, no persisted data.

### Reaction foundation — `reactToNoticed` (step 1)

With the camera on, the client watches the merged detections
(`client/src/notice.ts`, pure) for anything genuinely new — entering
the feed or held up close — learns the standing scene as a baseline,
ignores flicker and camera swings, and paces itself with cooldowns.
On a notice, the perch robot turns toward the thing and
`reactToNoticed` names it from a crop, returning the reaction line and
face for its speech bubble. Noticing draws no rectangles and does not
touch tracking or the Live AI loop. The menu's React toggle (on by
default, persisted on device) and "stop reacting" / "react on" control
it. No scanner app yet — that is the next layer on this noticing event.

### Wallpapers — `getWallpaper` / `setWallpaper`

The boot-up intro (default: raining ones and zeros) and the blank
canvas (default: a wireframe 3D space) each wear a customizable
wallpaper, `{ style, count, color, speed }`, stored in
`wallpaper_state` (migration 0010; null = that surface's default).
Defaults stay until the user asks for a change: only then does an
instructed pass return a `wallpaper` order, which the client persists
through `setWallpaper`. No automatic restyling.

### Hover idle field — the avatar `idle` field

The robot hovers over a customizable idle field: by default the
cartoon cone — four unconnected rings tapering smaller downward from
its bottom, narrower than its torso, motes drifting over them, a soft
pulse traveling down. The agent restyles it through the avatar spec's
or a state-machine state's `idle` field (`{ style, count, color,
hover }` — cone / motes / sparks / rings / bubbles / none), or a
`data-avatar-idle` attribute on a canvas-placed piece. Null anywhere
is the default look. Client-only rendering; no schema change beyond
the pass fields.

## What a harness must NOT change

- The 34 action names or their zod request/response schemas.
- The 0–1000 coordinate grid for tracks, marks, and body parts.
- The 3-target / 3-track hard caps.
- The slot size caps (HTML 24,000 / CSS 16,000 / JS 24,000 chars).
- The slot edit modes (`keep` / `replace` / `patch`) and the rule that slot
  CSS never sets `position`, `inset`, `width`, or `height` on `#ov-root`.
- The per-session-only conversation memory (never persisted server-side).
