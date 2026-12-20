# Avatar Upgrade — the orb, as one isolated folder

The exact code behind the Avatar Prototype: a liquid neon-green orb that
**is the microphone**. Press it and it listens (voice-to-text becomes the
prompt), the AI answers in a talking bubble with an API voice, and the
reply carries JSON control commands picked from a registered action
library — face, bounce, spin, hearts, glitch, resize, move. The orb
knows its own size, position, state, and voice pitch, and says so.

One design rule sits above all of that, and it is the enhancement this
upgrade is built around: **the avatar does no work. It is only the
avatar — an observer.** The real work (the chat input bar, HTML slots
and cards, OpenCode delegation, terminal tasks) belongs to a separate
agent, the Interface Robot. The orb watches what the user sent and what
popped up on screen, and comments on it, fast, in character. See "The
observer design" below — that section is instructions for integration
time, and it is as much a part of this upgrade as the code.

## Status: PARKED — do not wire this in yet

This folder is a finished, self-contained upgrade waiting for the
foundation to be ready. **Nothing in the live app imports it.** Drop the
whole `upgrades/avatar/` folder into the repo as-is and leave it alone
until:

1. the chip-toggle fix is done (all chips toggle back/forth on the main
   page the same way), and
2. the detached pieces have settled (canvas, avatar, terminal,
   cartridges, dock/library as separate pieces the shell coordinates).

Then follow "Install / wiring" below. The point of parking it as one
isolated folder: when the foundation is ready, the avatar upgrade is a
mount, not a rewrite. One piece, done right, dropped in whole.

## What it does (behavior spec)

- **The orb is the mic.** No mic button. Press the orb → it listens.
  Press again → stop. Press while it's talking → barge-in: speech stops,
  listening starts, so it never transcribes its own voice.
- **Voice-to-text is the prompt.** Interim words show live while you
  talk; the final transcript is sent to the agent. If recognition ends
  with interim words but no final result (common on Android), the
  interim words are used as the prompt instead of being dropped.
  Recognition starts synchronously inside the tap with **no
  `getUserMedia` stream held open** — a held mic stream starves the
  recognizer on Android and no prompt is ever captured. That lesson is
  baked into `AvatarOrb.tsx`; don't "improve" it away.
- **Talking bubble + API voice.** Every reply lands in the bubble first
  and stays up after speaking, so a missed line is still readable. The
  bubble never depends on the voice working. Speech synthesis speaks
  the reply; thinking shows animated dots in the bubble.
- **Pitch follows size.** Tiny orb squeaks (pitch up to ~1.5), normal
  size is the usual deep 0.55, huge/squished drops to a ~0.31 rumble.
  The orb comments out loud when its pitch class changes.
- **Pinch to resize, anywhere on the stage** (a really tiny orb is too
  small to land two fingers on): 0.16× to 2.8×, smooth, stays where you
  leave it. Past the size that fits the screen it **squishes** — height
  soft-caps while width keeps bulging, so it pancakes wider than tall
  with a strained face.
- **Drag to move.** It stays where it's dropped. Size and position
  persist in `localStorage` and are reported through `onSelfState`.
- **Self-awareness.** The host measures the real rendered orb into an
  `AvatarSelfState` JSON snapshot — size (scale, label, px, squish),
  position (offset, zone, center %), state (mode, emotion, glitching),
  voice (pitch + label), viewport. The snapshot is shown live in the
  controls panel and sent with every prompt, so the AI genuinely knows
  how big it is, where it sits, and how it sounds — ask it. It can also
  resize/move itself (`body.set_size`, `body.move_to`) through the same
  JSON library.
- **JSON action library.** The model receives the registry as JSON and
  may only pick command ids and param values from it (11 controls:
  `face.set_emotion`, `eyes.look`, `body.spin`, `body.bounce`,
  `body.squish`, `body.glitch`, `fx.hearts`, `fx.ripple`,
  `glow.pulse`, `body.set_size`, `body.move_to`). 1–3 commands per
  reply, `face.set_emotion` always first, executed in order staggered
  ~350 ms while speaking. Unknown commands are dropped server-side,
  never executed. Model failure = glitch line + glitch commands, never
  silence.

## The observer design — the avatar does no work

This is the enhancement, and the reason the avatar can always respond
really fast: **it never does the work, so it never waits on the work.**

### The split

- **The Interface Robot (separate agent) does the work.** The chat
  input bar goes to it. It handles HTML slots/cards, OpenCode
  delegation, terminal tasks — everything with tools, queues, and
  waiting.
- **The avatar only observes and talks.** No tools, no task queue, no
  delegation. It cannot start, block, or slow down a task, and it never
  claims it did the work. Its whole job: be present, react, comment.

### Two channels, and they are not the same

1. **Direct — talk to the orb.** Press the orb (it is the microphone)
   and speak. That message *is* for the avatar, and the existing
   respond loop in this folder answers it: bubble + API voice + JSON
   face/body commands.
2. **Indirect — type in the input bar.** That message is *not* for the
   avatar. It goes to the Interface Robot, which does whatever it asks.
   The avatar only gets a read-only observation of what the user just
   sent — and of what happens on screen because of it — and comments
   like a bystander who can see the room:
   - user delegates a task → *"Oh, I see you just delegated a task.
     Cool."*
   - a card/slot pops up → *"Oh I see, now you got a card up."*
   - a terminal task starts, finishes, or fails → a short reaction,
     never a status report it has to be accurate about beyond what it
     observed.

Never route input-bar text to the avatar as a prompt to answer. The
moment the orb starts answering work requests, it stops being fast and
starts being a second, worse work agent. It comments on the work; the
Robot does the work.

### Why it's fast

An observer comment is one short line plus 1–3 JSON commands from the
same action library — a small, fast model call (or even templated lines
for routine events), fired in parallel while the Robot works. Nothing
the avatar says is on the critical path of anything. If an observer
call fails or runs long, drop the comment; silence from the bystander
is fine, a late comment about a card that already closed is not.

### The observation feed (host → avatar)

The host/shell owns the feed: the input bar, slot/card system,
delegation, and terminal emit small JSON events; the avatar piece
consumes them. Suggested shape — keep summaries short, this is a
glance, not a transcript:

```json
{ "type": "user_message_sent", "summary": "asked the Robot to fix the chip toggle", "at": 1797765553087 }
{ "type": "task_delegated",    "summary": "OpenCode delegation started", "at": 1797765553087 }
{ "type": "card_shown",        "summary": "a settings card popped up", "at": 1797765553087 }
{ "type": "terminal_started",  "summary": "terminal task running", "at": 1797765553087 }
{ "type": "task_done",         "summary": "delegation finished", "at": 1797765553087 }
{ "type": "task_failed",       "summary": "terminal task errored", "at": 1797765553087 }
```

The avatar's observe call takes one event (or a coalesced few) plus
the usual `AvatarSelfState`, and returns the exact same shape as the
respond contract — `{ reply, emotion, actions }` — sanitized by the
same registry rules. Reuse `server/respond.ts`'s machinery with an
observer system prompt: *you saw this happen; react in one short line;
do not answer the underlying request; do not claim you did it.*

Commenting rules, so the bystander doesn't become a heckler:

- **Throttle and coalesce.** Bursts (message sent → delegation →
  terminal → card) are one moment, not four comments. Minimum gap
  between spoken comments; fold queued events into the next one.
- **Skip the trivial.** Not every event earns a line. A face change
  (`face.set_emotion`, `eyes.look` toward the new card) often says
  enough without speech.
- **Don't talk over the user.** If the user is mid-conversation with
  the orb directly, or the Robot is presenting something, observer
  comments wait or drop.
- **Bubble always, voice when it's worth it.** Same rule as direct
  replies: the line lands in the talking bubble either way.

### "Hold on" — mute until the next poke

The user can shut the orb up, and it stays shut up:

- Saying **"hold on"**, **"be quiet for a moment"** (and close
  variants) to the orb directly disables it: no observer comments, no
  speaking, no reacting out loud. Detect the phrase deterministically
  in the direct-talk transcript *before* any model call — muting must
  be instant and reliable, not a model's opinion. One short
  acknowledgment is allowed (*"Aight, quiet."*), then silence. A dimmed
  / sleepy face and a bubble note show it's muted, so it never looks
  broken.
- **It stays disabled until the next poke interaction.** No timer, no
  auto-wake, no observer event overrides the mute — a card popping up
  is not permission to talk. The poke is the user saying "you can talk
  again": that poke wakes it (short *"I'm back."*), and the next press
  is a normal mic press. Pinch/drag while muted still work silently —
  only its voice and commentary are off.
- The same mute phrase typed in the input bar may also mute it (the
  host sees it in the observation feed), but the Robot still receives
  and handles that message normally — muting the avatar never mutes
  the work.

### What exists today vs. integration time

The code in this folder is the direct-talk orb: mic loop, bubble,
pitch voice, pinch/drag/squish, self-awareness, JSON action library,
respond contract. The observer layer is **design instructions, not yet
code** — it is mostly host-side wiring, which is exactly why it waits
for the foundation: an event emitter in the shell (input bar, slots,
delegation, terminal), an observe endpoint reusing the respond
contract with an observer prompt, a `muted` flag in the orb gated by
the mute phrase and cleared by a poke, and the throttle/coalesce rules
above. Small pieces, each testable alone, none of them touching the
work agent's path.

## Files

| File | What it is |
| --- | --- |
| `README.md` | This file. |
| `action-library.ts` | The registry + self-state types + size/squish/pitch math + voice-response contract. Plain TypeScript, zero dependencies. The single source of truth both sides share. |
| `action-executor.ts` | Runs JSON commands against an `AvatarEffects` implementation. Framework-free. |
| `voice-input.ts` | Web Speech API structural types + runtime detection. Framework-free. |
| `AvatarOrb.tsx` | The orb component: face, bubble, mic loop, pinch/drag/squish, pitch voice, self-awareness, controls panel. React + Tailwind utilities; custom animation CSS lives in `avatar.css` (all classes prefixed `av-`). |
| `avatar.css` | Orb body, morph/glitch/bounce/spin keyframes, bubble pop, thinking dots. Imported by `AvatarOrb.tsx`. |
| `server/respond.ts` | Framework-agnostic server contract: system prompt, prompt builder, reply JSON schema, command sanitizer, glitch fallback, `handleAvatarRespond`. You supply `callModel`. |
| `index.ts` | Barrel exports for the client side. |
| `example-mount.tsx` | Smallest possible mount, ready to copy. |
| `package.json` / `tsconfig.json` | So the folder typechecks standalone: `npx tsc -p upgrades/avatar/tsconfig.json`. |

The three framework-free files (`action-library.ts`,
`action-executor.ts`, `voice-input.ts`) work in any host. Only
`AvatarOrb.tsx` assumes React.

## Requirements

- **React 18+** for `AvatarOrb.tsx`.
- **Tailwind CSS** (v3 or v4) scanning this folder, for the layout
  utilities in `AvatarOrb.tsx`. If the host has no Tailwind, either add
  it for the detached avatar page or translate the utility classes —
  the orb's own look is all in `avatar.css`, utilities are only layout.
- **A server endpoint** that holds the model API key. Keys never ship
  to the client; they stay in the server's `.env`, same as everywhere
  else in the repo.
- **Browser speech APIs.** Voice-to-text needs `SpeechRecognition`
  (Chrome / Android WebView; prefixed `webkitSpeechRecognition` is
  detected too). The API voice needs `speechSynthesis` voices. Both
  degrade gracefully: no recognition → the orb says so in the bubble;
  no synthesis voices → replies still land in the bubble to read.
  Recognition generally needs a secure context (https or localhost)
  and, on Android, a network connection.

## Install / wiring (when the foundation is ready)

### 1. Drop the folder in

Copy `upgrades/avatar/` into the repo untouched. Nothing imports it
yet — that's correct. Commit it parked if you want it versioned before
wiring.

### 2. Make sure Tailwind sees it

Add the folder to Tailwind's content scan (v4: it scans automatically
unless ignored; v3: add `"./upgrades/avatar/**/*.{ts,tsx}"` to
`content`). Then typecheck the folder on its own:

```sh
npx tsc -p upgrades/avatar/tsconfig.json
```

### 3. Mount the orb (detached avatar piece)

The avatar is a detached piece: give it a full-height parent and hand
it a `respond` function. `example-mount.tsx` is the whole thing:

```tsx
import { AvatarOrb, createFetchResponder } from "./upgrades/avatar";

export default function AvatarPage() {
  return (
    <div className="h-dvh w-full">
      <AvatarOrb respond={createFetchResponder("/api/avatar/respond")} />
    </div>
  );
}
```

(Adjust the import path to where the folder landed. In Next.js, the
page/component mounting it needs `"use client"`.)

`AvatarOrb` props:

- `respond` (required): `(input: { transcript, selfState }) =>
  Promise<{ reply, emotion?, actions, talkCount? }>`.
  `createFetchResponder(endpoint)` builds one that POSTs JSON.
- `onPoke(zone)`: every press, with the zone hit
  (`eye | cheek | belly | top`) — persist poke counts/mood here.
- `onSelfState(selfState)`: fired on wake, pinch end, drag drop,
  self-resize/move — persist size/position here if the server should
  remember between devices (the orb already remembers locally).
- `initialPokeCount`, `initialTalkCount`: seed the counters from your
  store.
- `greeting`: first bubble line. `showControls`: hide the JSON
  controls panel (default shown). `className`: extra classes on the
  root.

### 4. Implement the respond endpoint

One POST route. Parse with `parseRespondRequest`, answer with
`handleAvatarRespond`, supply `callModel` for your provider. Complete
example with the OpenAI API (key from server env only):

```ts
// server route, e.g. POST /api/avatar/respond
import {
  handleAvatarRespond,
  parseRespondRequest,
} from "../../upgrades/avatar/server/respond";

export async function POST(req: Request) {
  let request;
  try {
    request = parseRespondRequest(await req.json());
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : "Bad request" },
      { status: 400 },
    );
  }

  const response = await handleAvatarRespond(request, {
    // memory: { pokeCount, talkCount, mood } from your store, if any
    callModel: async ({ system, prompt, jsonSchema }) => {
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + process.env.OPENAI_API_KEY,
        },
        body: JSON.stringify({
          model: "gpt-4o-mini",
          messages: [
            { role: "system", content: system },
            { role: "user", content: prompt },
          ],
          response_format: {
            type: "json_schema",
            json_schema: { name: "avatar_reply", strict: true, schema: jsonSchema },
          },
        }),
      });
      if (!res.ok) throw new Error("Model call failed: " + res.status);
      const data = await res.json();
      return JSON.parse(data.choices[0].message.content);
    },
    // onTalk: async () => incrementTalkCountInYourStore(),
  });

  return Response.json(response);
}
```

Any model/provider works the same way — `callModel` just has to return
parsed `{ reply, actions }` JSON. The schema's command enum is built
from the registry, and `handleAvatarRespond` sanitizes whatever comes
back, so a sloppy model still can't invent controls.

### 5. The contract on the wire

Request:

```json
{
  "transcript": "how big are you right now?",
  "selfState": {
    "size": { "scale": 0.2, "label": "tiny", "diameterPx": 64, "heightPx": 64, "squish": 0 },
    "position": { "offsetXPx": 0, "offsetYPx": 0, "zone": "center", "centerXPct": 50, "centerYPct": 50 },
    "state": { "mode": "thinking", "emotion": "curious", "glitching": false },
    "voice": { "pitch": 1.33, "label": "squeaky" },
    "viewport": { "widthPx": 390, "heightPx": 844, "orientation": "portrait" }
  }
}
```

Response:

```json
{
  "reply": "Tiny, homie. Sixty-four pixels of pure premium. Hear the squeak?",
  "emotion": "annoyed",
  "actions": [
    { "command": "face.set_emotion", "params": { "emotion": "annoyed" } },
    { "command": "body.bounce" }
  ],
  "talkCount": 42
}
```

### 6. Wire the observer feed + mute (the enhancement)

Once the orb mounts and answers direct talk, add the observer layer
from "The observer design" above. In order:

1. **Emit events from the host.** Input bar send, delegation start,
   slot/card shown, terminal start/done/failed — each emits the small
   `{ type, summary, at }` JSON event. The avatar piece subscribes;
   the work agent's path never waits on it.
2. **Add an observe endpoint** beside the respond endpoint, reusing
   `handleAvatarRespond`'s shape and sanitizer with an observer system
   prompt (react to what happened; never answer the request; never
   claim the work). A smaller/faster model than the work agent's is
   the point.
3. **Throttle in the avatar piece:** coalesce bursts, enforce a
   minimum gap between spoken comments, drop stale events, prefer a
   face/look reaction over speech for minor events.
4. **Add the mute flag:** deterministic "hold on" / "be quiet"
   detection in the direct-talk transcript (before the model call),
   one short acknowledgment, then no comments and no speech until the
   next poke wakes it. Observer events never override the mute.

### 7. Verify (the fun checklist)

- [ ] Press the orb, talk: interim words show live, reply lands in the
      bubble and speaks, face + body act it out.
- [ ] Press mid-reply: it stops talking and listens (barge-in).
- [ ] Pinch really small: squeaky voice, it notices. Ask "how big are
      you?" — it answers from its self-state.
- [ ] Pinch really big: it squishes flat against the screen, voice
      drops to the rumble, strained face.
- [ ] Drag it to a corner, reload: still there, still that size.
- [ ] Say "get bigger" / "move left" / "come back to center": it
      resizes/moves itself through `body.set_size` / `body.move_to`.
- [ ] Block the mic permission: it complains in character, bubble
      still works.
- [ ] Kill the model key: glitch line, never silence.
- [ ] Type a task in the input bar: the Robot does the work, the orb
      only comments ("oh, I see you just delegated a task") — fast,
      while the work is still running, and it never answers the task
      itself.
- [ ] Pop a card/slot up: the orb notices ("now you got a card up")
      without being asked.
- [ ] Say "hold on" / "be quiet for a moment": it acknowledges once,
      then stays quiet through new tasks and cards — until you poke
      it, and only then does it talk again.

## Customizing

- **Personality:** `AVATAR_SYSTEM_PROMPT` in `server/respond.ts`. The
  observer prompt (integration time) is a sibling of it: same voice,
  bystander rules — react, don't answer, don't claim the work.
- **Observer chattiness:** the throttle gap, which event types earn
  speech vs. just a face, and the mute phrases — host/avatar-piece
  config, tuned by feel. When in doubt, quieter.
- **New controls:** add an entry to `ACTION_LIBRARY` in
  `action-library.ts`, add the effect to `AvatarEffects` +
  `executeCommand` in `action-executor.ts`, implement it in
  `AvatarOrb.tsx`'s `effects`. The model sees the new control
  automatically — the prompt and schema are built from the registry.
  Everything optional, nothing hardcoded: that's the point of the
  library.
- **Sizes / squish / pitch:** `MIN_ORB_SCALE`, `MAX_ORB_SCALE`,
  `SIZE_SCALES`, `computeOrbVisualScale`, `voicePitchForScale` in
  `action-library.ts`.
- **Look:** `avatar.css` (body gradient, glow, keyframes) and the
  `Face` component at the bottom of `AvatarOrb.tsx`.
- **Storage keys:** `interface-robot-avatar-scale`,
  `interface-robot-avatar-position`, `interface-robot-avatar-voice`
  in `localStorage`.

## Provenance

This is the exact code from the Avatar Prototype Space, exported from
its source — not a re-typed sketch. The only changes are the adapter
seams, so nothing depends on the Space runtime:

- Space actions (`api.respond`, `api.recordPoke`,
  `api.updateSelfState`, `api.getState`) became the `respond` prop,
  `onPoke` / `onSelfState` callbacks, and `initial*Count` props. The
  poke mood drift that lived server-side (eye pokes annoy, cheek
  pokes charm, 25th press = love + hearts) moved into the component.
- The Space's full-screen shell became a plain full-height `div`;
  theme variables became literal colors; custom CSS classes/keyframes
  got an `av-` prefix so they can't collide with the host app.
- `localStorage` keys got the `interface-robot-` prefix.
- The server half (`server/respond.ts`) is the prototype's respond
  handler with the model call lifted out into `callModel` — same
  system prompt, same prompt text, same sanitizing, same glitch
  fallback.

Everything else — gestures, squish math, pitch curve, self-awareness,
the mic loop and its Android lesson — is byte-for-byte the code that
already works.
