# Voice detachment audit (2026-12-22)

Environment: a Linux computer (details discovered locally), Bun server on
127.0.0.1:3000, client served from `client/dist/`, phone as the display over
the tailnet door per the roadmap. Read-only audit: no code was changed for it.
The tree was reviewed before reading; `bun run typecheck` was last green on
this tree, and `scripts/privacy-check.sh` reports the tracked files clean.

The question, from `docs/roadmap.md` (current position, 2026-12-21): voice is
one of the pieces that will separate ("voice: pending (shared lock only)").
Each piece gets a seam audit before the shell: render paths, who owns the
state, which copy is live.

## TL;DR

- **"Voice" is three different things**, and they detach very differently:
  **input** (mic capture + speech recognition — device/browser APIs that
  cannot move to the server), **output synthesis** (the `speakReply` action and
  the TTS adapter — already server-side), and **output playback + coordination**
  (the `<audio>` element, `speechSynthesis`, the voice lock, the mic claim, the
  mute — all per document today).
- **There is no cross-document voice coordination.** `window.__irVoiceLock`
  and the `interface-robot:mic-claimed` event are window-scoped. The main app,
  the detached canvas, the detached dock, and the detached avatar are separate
  windows, so they each have their own lock, their own mic claim, and their own
  playback. Nothing uses `BroadcastChannel` (checked: zero uses in the repo).
- **Inside one document the model is sound:** one `voice.ts` module instance
  owns one shared `<audio>` element, the Robot's TTS and the orb share one
  lock, and the robot's mic and the orb's mic share one claim event.
- **The smallest useful slice is coordination, not code movement:** a
  cross-document voice/mic lease (one small module over `BroadcastChannel`)
  that the existing locks and claims report into. No audio code moves, no
  behavior changes inside one document, and every later split inherits a
  working "one voice, one mic" rule.
- **A full voice *app* is not the next slice.** The mic must stay where the
  hardware is, and the TTS synthesis already lives on the server. What is
  actually duplicated is playback and coordination.

## 1. Ownership map

| Piece | Owner today | Where | Live copies |
| --- | --- | --- | --- |
| Mic hardware + permission | browser / OS, per origin | `getUserMedia`, Web Speech | shared by the origin, not by the app |
| Speech recognition instance (robot) | `App.tsx` `toggleMic` | `App.tsx` (~6578–6681) | 1 per document |
| Speech recognition instance (orb) | `AvatarOrb` | `upgrades/avatar/AvatarOrb.tsx` (~1027–1179) | 1 in the main document |
| Speech recognition instance (detached avatar) | `IntroIdleBot` in `avatar-main.tsx` | `avatar-main.tsx` (~287–363) | 1 in the avatar document |
| Recognition config (`en-US`, interim, continuous) | three separate literals | App, AvatarOrb, avatar-main | 3 copies |
| Section sound meter (mic stream) | `useSections` | `use-sections.ts` (~286–350) | 1, while sections run |
| Server TTS synthesis | `speakReply` action | `server/src/actions/chat.ts`, `adapters/tts.ts` | 1 server-side |
| Device TTS fallback | `voice.ts` | `voice.ts` (~199–257) | 1 per document |
| Orb TTS | `AvatarOrb` (`speechSynthesis`) | `AvatarOrb.tsx` (~340–404) | 1 in the main document |
| Playback element (`<audio>`) | `voice.ts` module state | `voice.ts` | 1 per document |
| Voice lock (`__irVoiceLock`) | `voice.ts` + `AvatarOrb` | `voice.ts` (~259–271) | 1 per window |
| Mic claim event (`mic-claimed`) | App + `AvatarOrb` | `App.tsx` (~6660–6716), `AvatarOrb.tsx` | 1 per window |
| Mute state | `avatarMuted` in App, `voiceMuted` in `voice.ts`, `muted` prop in the orb | App / voice / orb | per document |
| Robot brain | the server's inference seam | `server/src` | 1 |
| Orb brain | sidecar `/api/avatar/respond` | `server/src/sidecar.ts` | 1, stateless |
| Avatar bridge | sidecar WS relay | `sidecar.ts`, `App.tsx` (~6825–6925) | 1 relay, no state |

The important line: the **server owns synthesis and the brains**; every
document owns its own **playback and locks**. The browser owns the mic.

## 2. The three voice planes

**Input (mic → words).** `SpeechRecognition` (Web Speech API) is started by a
tap inside the page (`getSRCtor` in `voice-input.ts`; the avatar has its own
copy in `upgrades/avatar/voice-input.ts`). Three surfaces can start one:
the robot's tap-to-talk in `App.tsx`, the orb in `AvatarOrb.tsx`, and the perch
robot in the detached avatar document (`avatar-main.tsx`). A fourth consumer
of the microphone exists without recognition: section analysis opens a
mic-only `getUserMedia` stream for its loudness/pitch meter
(`use-sections.ts`). There is no speech-to-text server-side, and by design
there never is: recognition is the browser's.

**Output synthesis (words → audio).** One path: `voice.ts` posts text to
`speakReply`, the server's TTS adapter returns MP3 base64, and the module
plays it in one shared `<audio>` element. Fallbacks: the browser's
`speechSynthesis` in `voice.ts` when the API fails, and `AvatarOrb`'s own
`speechSynthesis` for the orb's lines. The detached canvas bundles `voice.ts`
too, so it can call the same server action from its own window.

**Coordination (who may sound / listen now).** Two in-memory locks:
`window.__irVoiceLock` (speech output; `voice.ts` and `AvatarOrb` claim it,
claiming cancels the previous holder) and the `interface-robot:mic-claimed`
CustomEvent (mic input; the robot and the orb dispatch and listen). Mute is
two flags kept together in the main document (`avatarMuted` → `setVoiceMuted`
and the orb's `muted` prop), plus the observer mute.

## 3. Render paths

| Surface | Reads | Notes |
| --- | --- | --- |
| Perch robot listening look | `listening` from App | Rings, mic badge, "Listening…" bubble (`intro-idle.tsx`). |
| Input bar interim words | `question` | The recognizer's interim transcript is displayed while listening. |
| Chat bubble / transcript | `narration`, chat log | Spoken words live here too; speech is audio only. |
| Orb bubble + face | `AvatarOrb` state | Its own bubble and emotion while it speaks/listens. |
| Avatar mute chip (☺) | `avatarMuted` | Struck-through icon while muted; poking the orb also unmutes. |
| Card listen buttons | `data-say`, `api.speak` | `tab-overlay.tsx` wires taps to `speakVoice`. |
| Detached canvas controls | its own `voice.ts` | `canvas-main.tsx` exposes `speak` / `stopSpeak` to slot scripts. |
| Section status line | `useSections` | Shows the measured sound summary, never a transcript. |

## 4. Which copy is live

Inside the main document, exactly one `voice.ts` module instance is live: every
importer (App, use-passes, use-reaction, use-dock, use-look, tab-overlay)
shares it, so there is one `<audio>` element and one lock. The orb is a second
speaker but obeys the same lock. The robot's recognizer and the orb's
recognizer are two instances that obey the same claim event.

Across documents, each is its own live copy:

- `canvas-main.tsx` imports its own `voice.ts` → its own `<audio>`, lock, and
  mute flag. The detached dock (`dock-main.tsx` through `useDock`) imports the
  same module and can speak too ("… is back on the canvas").
- `avatar-main.tsx` has its own recognizer (perch robot) and calls only
  `stopVoice()`; it has no TTS of its own.
- The detached terminal has no voice.

So the "one voice" rule holds per window, not per app.

## 5. Invariants and seams

- **One voice at a time.** Held by `__irVoiceLock`; claiming cancels the old
  holder. Enforced only where both speakers live in the same window.
- **One mic at a time.** Held by the `mic-claimed` event; the loser stops its
  recognizer silently and stops pending voice so it never transcribes itself.
  Enforced only within one window, and only for recognition surfaces.
- **Barge-in.** Starting a mic calls `stopVoice()` (robot) or `cancelVoice()`
  (orb), so a surface never transcribes its own voice.
- **Mute is authoritative.** While muted, `speakVoice` is a no-op and the orb
  skips synthesis (the line still lands in its bubble).
- **No fake transcription.** There is no server STT and no audio inference;
  audio files are described by measured facts only.
- **Keys stay server-side.** `TTS_API_KEY` and the voice choice live in the
  server environment, never the client.
- **The orb is the voice; the avatar is the face.** The orb may speak and
  comment; it never does the work or answers the user's request for them.

## 6. Findings, ranked

1. **Cross-document exclusion is missing (highest).** Two windows can speak at
   once (main app + detached canvas or dock), and two can listen at once (main
   app + detached avatar). The lock and the claim event are per window;
   nothing coordinates across documents. This is the one real gap the "shared
   lock only" roadmap line hides.
2. **The section meter bypasses the mic claim.** `use-sections.ts` opens
   `getUserMedia({audio:true})` without dispatching `mic-claimed`, so a section
   meter and a recognition session can hold the mic together. On phones that
   is exactly where `audio-capture` failures come from.
3. **Two speech engines, two recognition typings.** API TTS via `<audio>` and
   `speechSynthesis` (orb + fallback) are separate systems sharing a lock by
   convention. `client/src/voice-input.ts` and `upgrades/avatar/voice-input.ts`
   are near-copies, and the recognizer config (`en-US`, interim, continuous)
   is written three times.
4. **Mute does not cross documents.** `avatarMuted` lives in the main app; the
   detached avatar and canvas have their own (or no) mute. Muting the orb in
   one window does not silence the other.
5. **The detached avatar's mic is a dead end today.** `avatar-main.tsx` sends
   final transcripts over the bridge, and `App.tsx` deliberately drops avatar
   transcripts ("not robot input"). Either that mic should feed the orb's own
   respond loop, or it should not be offered there. This is a product decision,
   not a bug in the bridge.
6. **Non-voice sounds bypass the lock.** The intro's WebAudio effects and the
   library's timer beeps share the speaker but not `__irVoiceLock`. Low risk,
   but "one voice" is not "one sound".
7. **Autoplay unlock is per document.** Every detached surface needs its own
   user gesture to unlock its own `<audio>`. Expected, but it means a split
   surface must not assume the main page's unlock carries over.

## 7. Smallest slice

**Slice A (recommended, smallest): a cross-document voice/mic lease.**

One small module, e.g. `client/src/voice-bus.ts`, over
`BroadcastChannel("interface-robot:voice")` (same origin, so every document
joins the same channel). It carries two leases: `speaking` and `listening`,
each with an owner id and a cancel callback registered by the document that
holds it. `voice.ts`, `AvatarOrb`, the robot's `toggleMic`, the section meter,
`canvas-main.tsx`, `dock-main.tsx`, and `avatar-main.tsx` report claims into
it. Claiming cancels the previous holder's registered callback (the same
semantics the window lock already has), with a short heartbeat so a closed
window releases its lease.

- No audio code moves; no server change; no new action.
- The exit check is simple: two windows open, start speech in one → the other
  stops; start a mic in one → the other stops; mute stays a separate decision.
- It is a prerequisite for every later split: any second document that speaks
  or listens would otherwise multiply the locks.

**Slice B (next, only if the piece itself should move): one voice-output
owner.** Make the avatar/orb document the only surface that plays speech, and
give the other documents a `say(text)` / `stop()` port over the existing
avatar bridge. This is larger (the owner needs its own audio unlock and the
robot's API-TTS path would move or proxy), but it is the actual detachment of
the voice piece, and it matches "the orb is the one voice".

**Slice C (product decision): move recognition to the avatar.** The mic is
already on the avatar in the UI. The avatar document would listen and route
final transcripts either to the orb's respond loop or to the robot's command
interpreter, over the bridge. Larger than A or B, and it needs a decision on
which brain owns an avatar-spoken command.

**Not a slice:** moving the mic or recognition to the server. The browser owns
capture, and this app deliberately has no server STT.

## 8. What must not change

The 45 actions and schemas; `speakReply`'s request/response contract (text in,
base64 MP3 out, 1500-char cap); no fake transcription or audio understanding;
keys only server-side; one voice and one mic at a time; barge-in; mute means
silent; the orb as the only voice and the avatar as the face that never works;
spoken words always also readable in the bubble/transcript.

## 9. Verification plan for Slice A

1. Two-window Playwright run at phone width (390×844), fake mic and speaker,
   against a throwaway server with a temp DB.
2. Assert: speech started in window A is cancelled in window B (and vice
   versa); a mic claimed in A stops B's recognizer; a closed window releases
   its lease within the heartbeat; one window alone behaves exactly as today.
3. Regression: the main document's robot/orb lock and mic claim still work
   with no other windows open; mute still silences both; barge-in still stops
   pending speech.
4. Re-run `bun run typecheck`, `bun run build`, and `scripts/privacy-check.sh`.
