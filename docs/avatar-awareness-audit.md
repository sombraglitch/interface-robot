# Avatar awareness audit (2026-12-22)

What the avatar (the orb) actually receives, from where, and when it is
prompted. Written for review: no behavior changed. Environment: Linux
computer, Bun server 127.0.0.1:3000, sidecar 3002, phone display over the
tailnet door. Privacy check clean on the tracked files.

The prompt that started this: terminal information seems to prompt the avatar
at random. Section 4 traces exactly that.

## TL;DR

- The orb has **four input channels**: direct talk (`/api/avatar/respond`),
  automatic observer comments (`/api/avatar/observe`), bridge directives (to
  the detached avatar document only), and its local self-state.
- **Terminal information reaches it two ways.** Pull: a terminal summary rides
  every direct orb ask in `hostContext`. Push: while the terminal window is
  closed, *any* terminal output emits a `terminal_started` observation, which
  is turned into a spoken comment. The 8-second observer throttle and the
  4-event burst cap damp it, but background output can keep it firing. That is
  the "random" prompting.
- The terminal push carries **counts, not identity**: no session id, title, or
  what the output was. The orb cannot say which tab did anything.
- The orb's server-side "memory" counters (`pressed N times`, `talked N
  times`) are **always 0** on this route: the sidecar never passes
  `AvatarMemory`.
- Automatic comments are **not stored** in the orb's conversation history. It
  can react now, but cannot recall the comment later.

## 1. Channel A — direct talk (pull)

`AvatarOrb.submitToAgent` → `POST /sidecar/api/avatar/respond` →
`parseRespondRequest` → `handleAvatarRespond` → the model.

Request fields (client → server):

| Field | Content | Cap |
| --- | --- | --- |
| `transcript` | what the user said | 500 chars |
| `selfState` | see below | measured values |
| `history` | earlier turns `{role: "user" \| "avatar", text}` | 12 turns, 2400 chars total, 500/turn |
| `hostContext` | chips, card, terminal (below) | 4000 chars server-side |

`selfState` (`AvatarSelfState`, measured by the orb):

- `skin` (`orb` / `retro` / `3d`)
- `size`: pinch scale, label, rendered diameter/height, squish 0-1
- `position`: drag offset, zone, center as % of viewport
- `state`: mode, emotion, glitching
- `voice`: current size-derived pitch + its label
- `viewport`: width, height, orientation

`hostContext` (built fresh by `App.tsx` at ask time):

- `chipWrangler`: note + one entry per stage chip (dock, camera, chat,
  terminal, canvas, avatar) with its spot, color, and basket membership.
- `card`: note, `present`, current `title` + `summary` (from the live
  slots), and `lastChange` `{op, title, summary, at}` from the newest canvas
  SSE card event. Memory only: a refresh clears `lastChange`.
- `terminal`: note, `hostAvailable`, `tabs`, `live`, `remembered`, and up to
  8 `{title, state}` entries.

Server adds to the prompt (`buildRespondPrompt`):

- `AVATAR_SYSTEM_PROMPT` (the orb's personality and "avatar does no work").
- The described self-state and its full JSON.
- `memory`: `pokeCount`, `talkCount`, `mood` — in this route always
  `0`, `0`, `"curious"` because the sidecar does not pass `AvatarMemory`.
- The full `ACTION_LIBRARY` JSON.
- The host-context note (chips, card, terminal meanings).
- The history note, including "remembered facts are standing facts".

Response: `reply` (max 280), `emotion`, `actions` (sanitized, max 3, always a
`face.set_emotion` first), optional `talkCount` (undefined here).

## 2. Channel B — automatic observer comments (push)

`emitObservation(type, summary)` → `observation-feed.ts` → after the
throttle → `POST /sidecar/api/avatar/observe` → the observer model → the reply
is dispatched as `interface-robot:avatar-observe`, which the orb speaks and
acts out.

Event types and their triggers:

| Type | Emitted when | Summary now carries |
| --- | --- | --- |
| `user_message_sent` | a message is sent in the canvas chat bar or chat page | first 80 chars of the message |
| `task_delegated` | the canvas SSE says a delegated preview landed | "an OpenCode delegation is building something" |
| `task_done` | the canvas SSE says a delegated import landed | "…finished and imported its build" |
| `card_added` / `card_removed` / `card_updated` | a canvas save changed the card | op, title, 90-char summary |
| `terminal_started` | terminal output while the terminal window is **closed** | live/remembered tab counts |
| `task_failed` | defined, not emitted by the current client | — |

Caps:

- events per request: 4 on the client (6 accepted by the sidecar)
- summary: 160 chars
- burst fold: oldest dropped beyond the cap
- minimum gap between observer requests: 8 seconds
- none at all while the avatar is muted (`setObservationMuted`)

The observer model gets only the event lines. It does not get `selfState`,
`hostContext`, or the orb's conversation. Its prompt asks for one short line
(max 140) and 1-2 action commands. It is told it did none of the work.

## 3. Channel C — bridge directives (detached avatar only)

The main app publishes over `WS /api/avatar-bridge`:

```json
{ "type": "directive", "thinking": boolean,
  "avatarShow": {...}, "closingShow": {...}, "lookHostShow": {...},
  "reaction": {...} }
```

- `avatarShow`: the avatar spec (form, color, mood, machine, bubbles, dodge,
  idle), the line, intro mode, and whether it is an intro.
- `closingShow` / `lookHostShow`: the same shape for the closing and the look.
- `reaction`: `{id, line, face, name, center, phase, naming}` from camera
  noticing.
- `thinking`: whether a pass is in flight.
- Bridge message cap: 200 KB (sidecar).
- The reverse direction carries the detached avatar's `transcript` (the main
  app deliberately drops it), plus `takeover-done` / `perform-done` notes that
  clear the show state.

Note the asymmetry: the **detached** avatar gets show/closing/look/reaction
directives but not observer events or `hostContext`; the **embedded** orb gets
observer events and `hostContext` but not those directives. They are two
different awareness surfaces with the same face.

## 4. Terminal deep dive (the reported noise)

Pull (every direct orb ask):

```
terminal: {
  hostAvailable, tabs, live, remembered,
  open: [{title, state} ... up to 8]
}
```

Push (only while the terminal window is closed):

1. `TerminalWindow.handleOutput(id)` runs on terminal output.
2. If the window is not open, it calls `onActivity()`.
3. `App.tsx` emits `terminal_started` with the live/remembered counts.
4. `observation-feed` folds bursts (max 4) and waits for the 8s gap.
5. The observer model writes a short comment; the orb speaks it.

Consequences:

- Background output from any session can trigger it, repeatedly, every
  throttle window. It is not tied to a command finishing, a state change, or
  a user action.
- The event has no session identity: the observer cannot say "OpenCode
  finished", only that terminal activity happened.
- Opening the terminal window stops the push (activity becomes the chip dot
  only).
- Muting the avatar stops observer comments entirely.

## 5. Everything else the orb gets

- Camera reaction (embedded perch robot and the detached directive): the
  noticed thing's line, face, name, center, phase, naming. The embedded
  `AvatarOrb` itself is not given this prop; the perch robot is.
- Look host / closing / show performances (detached directive, and the main
  app's own perch robot).
- Mic transcripts (user input) from Web Speech, in the main app and in the
  detached avatar; the latter's transcripts go to the bridge and are dropped.
- Its own UI state (bubble, emotion, mode), which it generates.
- Chip commands from its own action library (`interface-robot:chip-command`),
  which the host applies.

## 6. Findings, ranked

1. **Terminal activity is an unbounded event source.** Every output callback
   while the window is closed is a candidate; the 8s throttle only limits how
   often it comments, not how often it is triggered. This is the random
   prompting.
2. **The terminal push lacks identity.** No session id/title, no event kind
   (started / finished / exited / waiting), no excerpt. The orb cannot be
   usefully specific.
3. **`AvatarMemory` is never passed** on the sidecar route, so the prompt's
   press/talk counts are always zero and mood is always curious. The orb's
   own `talkCount` never reaches the model.
4. **Observer comments are not remembered.** They are spoken and dropped;
   only direct exchanges enter `historyRef`. The orb cannot answer "what did
   you notice earlier?".
5. **Two awareness surfaces.** The detached avatar and the embedded orb get
   different information while sharing the same visual identity.
6. **`hostContext` is render-time state.** It is fresh at ask time, but
   `lastChange` is memory-only and empty after a refresh.
7. **The observer is context-free.** It has no self-state or host context,
   so terminal comments are generic by construction.
8. **Mute is one switch for two things.** Muting the avatar silences both its
   voice and its observations; there is no "comment but stay quiet" option.

## 7. Options for the review (not implemented)

- **Debounce terminal pushes per session** and include `{session, title,
  state, event}` in the summary; emit on transitions (command finished,
  process exited, waiting for input) rather than raw output.
- **Or make terminal awareness pull-only:** drop the activity observation and
  let `hostContext.terminal` answer when asked. Fewer spontaneous comments.
- **Or raise the terminal gap** (e.g. 30s) while keeping other observations at
  8s.
- **Pass poke/talk counts and mood** into the respond request so the model's
  context numbers are real.
- **Optionally keep a short ring of observer lines** in the orb's memory as
  clearly-labeled bystander notes (not user turns).
- **Keep the two surfaces in sync** by sending the same directive fields to
  the embedded orb, or document the split as intentional.

## 8. Verification notes

- Every field above was read from the code paths named in the tables
  (`AvatarOrb.tsx`, `App.tsx`, `observation-feed.ts`, `terminal-window.tsx`,
  `sidecar.ts`, `upgrades/avatar/server/respond.ts`).
- The terminal push path was exercised earlier at 390×844: one save/clear
  produced `card_added` / `card_removed` observer requests; terminal activity
  uses the same feed and throttle.
