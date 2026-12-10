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

> **Status: migration in progress — not yet clone-and-run.**
>
> This repository holds the complete source of the app as it ran inside Muse
> (exported 2026-12-10). The client, the tracker, the database migrations,
> and the action contracts are all here and portable. But the server still
> calls Muse platform services — the agent's inference, the database, blob
> storage, text-to-speech, and web search — and those calls have no
> standalone replacements yet. Until the Phase 5 checklist below passes on a
> fresh clone outside Muse, do **not** expect `bun install && bun run start`
> to produce a working app. See [HARNESS.md](HARNESS.md) for what each
> replacement needs, and [TROUBLESHOOTING.md](TROUBLESHOOTING.md) for the
> known gaps.

## What it does

- **Live tracking** — camera feed fills the stage; the tracker boxes things
  (detector-first, edges as fallback). Tracking is off by default; the agent
  switches it on when it needs to look.
- **Ask about anything** — tap a rectangle and ask, or ask about the whole
  scene. Vision answers, and when the frame can't hold the fact, a web
  lookup grounds the answer with sources.
- **Draw and build** — the agent marks the scene and authors overlay pieces
  in three code slots (HTML, CSS, JS) that run live against the overlay DOM.
- **Orb dock** — save a built window, scroll saved windows like a feed,
  tap to restore. Restored windows stay linked: edits update the dock copy.
- **Targeting** — lock onto up to three things; Terminator-style lock-on
  plates ride the tracked thing itself.
- **Voice** — replies are spoken aloud; voice input via the browser's speech
  recognition. Chat mode is a separate read-only page.
- **Hands and face** — on-device hand/face landmarks; overlays can ride a
  face or a hand; pinch to grab and move pieces.

## Prerequisites

- [Bun](https://bun.sh) 1.3.10 (or Node with an equivalent runner — see
  HARNESS.md; the Spaces build used Bun)
- A modern browser with camera and microphone access
- API keys for the four adapters the standalone server needs (see
  `.env.example`): an LLM/vision API, a web-search API, a text-to-speech
  API, and a database URL. None of these exist in this repo — you bring
  your own. The voice and search providers are your choice; the app only
  needs the contracts in [HARNESS.md](HARNESS.md).

## Quickstart (target — not yet working)

```sh
git clone https://github.com/sombraglitch/interface-robot.git
cd interface-robot
bun install
cp .env.example .env   # fill in the four keys
bun run migrate        # replays drizzle/0001–0007 on an empty database
bun run build          # builds the client bundle
bun run start          # serves the client + the 26 server actions
```

Then open the app in a browser, allow the camera, and ask it to look at
something. The smoke test for a working setup is in
[Phase 5 of the migration plan](#verify-it-works).

## Verify it works

On a fresh clone with no Muse access:

- [ ] `bun install` completes from `bun.lock` / `package.json` with no
      `file:` dependency.
- [ ] `cp .env.example .env` + fill in the four keys (LLM, search, TTS,
      database URL).
- [ ] Migrations replay on an empty database; all 6 tables exist.
- [ ] `bun run build` produces the client bundle; `bun run start` serves
      the client + the 26 actions.
- [ ] Smoke test in a browser: camera starts, tracking gate activates, the
      agent locks a target, dock save/restore round-trips, a spoken reply
      plays, a web-grounded answer renders with sources.
- [ ] Any step above that needed a workaround is written down in
      `TROUBLESHOOTING.md`.

**Do not claim "clone and run" until this checklist passes.**

## Repo layout

```
├── README.md            # this file — what it is, quickstart, smoke test
├── ARCHITECTURE.md      # client/server, actions, DB, slots/dock/targeting
├── HARNESS.md           # the harness seam contract + wiring a harness
├── API.md               # the 26-action reference (from the zod schemas)
├── TROUBLESHOOTING.md   # known gaps + workarounds
├── AGENTS.md            # workspace conventions (from the Space)
├── DATA-PLAN.md         # the functional/data spec (from the Space)
├── client/              # React 19 app (stage, chips, dock, chat, avatar)
├── server/              # actions + schema + privileged TTS contract
├── drizzle/             # migrations 0001–0007 + meta/_journal.json
├── .env.example         # every key the adapters need (no real values)
├── .gitignore
├── space.json           # record of the Muse Space this was exported from
├── package.json / bun.lock
└── bunfig.toml          # Bun install config from the Space (cache dir is Space-specific)
```

## What's not in this repo (and why)

- **`app.db` + `blobs/`** — the live data (canvas memory, 5 dock windows,
  build log, stored crops/captures). Deliberately private: the code is
  public, the owner's saved windows are not. The repo starts empty; the
  Space remains the live home until cutover. See the migration plan for the
  optional seed export.
- **`icon.webp`** — the app icon (29 KB WebP). The GitHub snapshot push
  carries UTF-8 text only, so the binary couldn't ride along. Add it via
  the GitHub web UI if you want it in the repo.
- **`node_modules/`, `dist/`, `.space-build*/`, `.harness/`, `audits/`** —
  build artifacts and history, not source. Rebuilt from `bun.lock`.
- **`server/.generated/`** — build-generated by the Muse SDK; the
  standalone build regenerates or drops it.

## Docs for developers

- [ARCHITECTURE.md](ARCHITECTURE.md) — how the pieces fit.
- [HARNESS.md](HARNESS.md) — the five-function seam any harness implements.
- [API.md](API.md) — all 26 actions, request/response schemas.
- [DATA-PLAN.md](DATA-PLAN.md) — the full functional/data spec.
- [TROUBLESHOOTING.md](TROUBLESHOOTING.md) — what breaks and what to do.

## Origin

Built with Muse as a Space (`edge-tracker`, "Interface Robot") and exported
to this repository on 2026-12-10 so any agent harness — OpenCode or
otherwise — can connect to it. The JSON is the instruction set; the harness
is the cook.
