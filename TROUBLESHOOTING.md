# Troubleshooting

Known gaps and failure modes in this repo, as of the 2026-12-10 export.
If a Phase 5 step needed a workaround, it goes here the same day — the docs
are part of "done", not an afterthought.

## The app doesn't run yet — that's expected

This repo is Phase 0 + Phase 1 of the migration (export + standalone
layout). The standalone server (Phases 2–4: database, harness, voice/search
replacements) does not exist yet. `bun install` will fail on the
`@hatch/space-sdk` dependency — it is a `file:` path to a tarball on the
Muse host, not an npm package, and it cannot be cloned from GitHub. That is
the first thing the standalone server replaces; see
[HARNESS.md](HARNESS.md).

## `bun install` fails on `@hatch/space-sdk`

Expected. The SDK is Muse-only. Remove the dependency and replace
`client/build.mjs`'s `buildClient()` delegate with a plain Vite/Bun client
build, and replace the server's `defineAction` / `createActionClient` RPC
with a small HTTP server exposing the same 26 actions (see
[ARCHITECTURE.md](ARCHITECTURE.md#what-the-spaces-version-did-that-the-standalone-server-replaces)).

## The agent's answers are only as good as the model behind the seam

`ctx.inference.complete` is the hardest replacement. The prompts and zod
schemas port as text, but the model, the image attachments, and the
structured-output enforcement need a real LLM/vision API. If a pass returns
malformed JSON, the action throws and the client reports it honestly — check
the model first, then the schema.

## MediaPipe models load from public CDNs at runtime

The tracker loads WASM and models lazily from:

- `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm`
- `https://storage.googleapis.com/mediapipe-models/...` (`hand_landmarker`,
  `face_landmarker`, `efficientdet_lite0.tflite`)

No API key needed, but a clone depends on those URLs staying up. Pin or
vendor the exact URLs in the repo so a clone doesn't depend on CDN drift. If
the model can't load, the app shows one honest notice and tracking continues
with edges alone.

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

`speakReply` needs the TTS adapter (Phase 4). Until then there is no voice
output — the client falls back to nothing, not to the device voice (the
owner asked for Muse's voice instead of the device's). Voice *input* is
browser-native and works without any adapter.

## Web answers come back empty

`webSearch` / `identifyItem` need the search adapter (Phase 4). An empty
search yields an honest "came up empty" card, never invented facts. If a
card shows no sources, the search returned nothing — check the search API
key first.

## Live data isn't in the repo

`app.db` and `blobs/` were deliberately left out (private owner data). A
fresh clone starts with an empty canvas, an empty dock, and an empty build
log. That is by design, not a missing file. If the owner wants the seed
export (canvas memory, 5 dock windows, build log, stored images), it is a
separate step — see the migration plan.

## `icon.webp` is missing

The GitHub snapshot push carries UTF-8 text only, so the binary app icon
couldn't ride along. Add it via the GitHub web UI (drag-and-drop into the
repo root) if you want it in the repo. It is cosmetic; nothing in the app
depends on it to run.

## Stale numbers in the plan

The migration plan's inventory counted "35 snapshot source files"; the
on-disk source set is 33 files (31 code/config + `AGENTS.md` +
`DATA-PLAN.md`). The difference is build-generated files
(`server/.generated/privileged.contract.ts`, `.tsbuildinfo` files) and the
`.xmds-icon` marker — correctly excluded, not source. `App.tsx` is 12,522
lines in the export (the plan's 12,444 was the inspection snapshot count).
