---
name: interface-slots
description: Author Interface Robot canvas overlay slots (HTML/CSS/JS) as delegation files in delegations/<task-id>/ so the app can import and display them live. Use when a task asks you to build or rebuild a canvas window, card, game, or overlay piece for Interface Robot.
---

# Interface Slots — delegated canvas authoring

You are being handed a canvas build by Interface Robot's robot brain.
The robot owns the conversation and context; you own the authoring.
Your output is **three files** in the delegation workspace. The app
imports them (size-capped, JS syntax-checked) and shows them on the
canvas live. Nobody copy-pastes your code through a chat — write files.

## Workspace convention

For task `<task-id>` (given in your instructions):

```
delegations/<task-id>/
  spec.md       ← written by the robot: the ask, constraints, current state
  slots.html    ← you write: full replacement HTML
  slots.css     ← you write: full replacement CSS
  slots.js      ← you write: full replacement JS
  DONE          ← you create LAST (empty file) when all three are final
```

If `spec.md` is present, read it first — it carries the user's ask
verbatim, the build log (what already exists on the canvas), and any
task-specific constraints. When there's no spec file (the usual case:
the robot's task text in this session *is* the brief), build directly
from that task description. Files are a **full replace** of all three
slots — write complete, self-contained pieces, not patches, unless
the brief says otherwise.

## Strict boundaries — what you must NOT change

- **Write only inside `delegations/<task-id>/`.** That directory is your
  whole workspace. Creating it if missing is fine; writing anywhere
  else is not.
- **Never modify app source or config:** `client/`, `server/`,
  `scripts/`, `docs/`, `.opencode/`, `opencode.jsonc`,
  `package.json`, `bun.lock`, `.gitignore`, `drizzle/`, or any other
  delegation's folder. If the build seems to need a source change, stop
  and say so in your summary instead of making it.
- **Never touch state or secrets:** `.env`, `data/`, `.git/`, databases,
  or any file outside the repo root.
- **No installs, no network, no git operations.** Do not run package
  managers, `curl`, `git commit/push`, or anything that can pause at a
  permission prompt. If a command would ask for approval, don't run it
  — finish without it and note the skip. (No build/syntax-check shell
  commands: the importer syntax-checks your JS itself.)
- **No other processes:** don't start servers, daemons, or background
  jobs. Write files, touch `DONE`, summarize, stop.

Progressive writes are welcome: the app can import mid-authoring when
re-asked, so write coherent files at each step rather than one giant
dump at the end. `DONE` is the contract that the build is finished.

## Hard limits (the importer enforces them)

- HTML ≤ 24,000 chars · CSS ≤ 16,000 chars · JS ≤ 24,000 chars
- JS must parse: no syntax errors (the importer tries the existing
  brace-repair, then refuses). Keep it simple and lint mentally.
- CSS must never set `position`, `inset`, `width`, or `height` on
  `#ov-root` — the root is positioned/sized by the app. Style children.

## Authoring rules

- **Self-contained.** The JS runs against the live overlay DOM inside
  the piece's root. No ES modules/imports; plain script that wires up
  on load. External CDN scripts/fonts via HTML are allowed when the
  piece genuinely needs them (the app's own trackers use MediaPipe
  from CDN) — prefer inline when small.
- **Size to the stage.** The piece fills the overlay root; use
  `width:100%; height:100%` layouts (flex/grid), `min-height:0` on
  flex children that must shrink, and measure containers in JS when a
  square board/canvas is needed (set canvas backing size from the
  measured box × devicePixelRatio).
- **Touch first.** Phone-first: big tap targets (≥44px), pointer events
  (`pointerdown/move/up`) over mouse-only handlers, `touch-action`
  handled on interactive surfaces, swipe where natural. Mark tap
  surfaces `data-touch` so the stage doesn't treat them as pan.
- **Listen buttons.** Any card whose words should be speakable carries
  `<button data-say="the exact words">🔊</button>` — the app wires it,
  no JS needed. For live-updating text use `api.speak(...)` if the
  spec mentions it.
- **Don't rebuild the tool library.** Calculator, Notes, Timer,
  Weather, and Media are built-in apps the robot opens through its
  library channel. If the spec asks for a timer/note/calculator,
  surface that in your summary instead of hand-rolling a fake one.
- **Existing pieces are sacred.** If the spec/build log says something
  is already on the canvas, patch around it conceptually: your files
  replace the slots, so include surviving pieces in your output or
  note in `spec.md` response what you dropped. When in doubt, keep the
  current canvas content and build alongside it.
- **No fake terminals.** If the task is terminal work, do that in the
  terminal — never build a mock terminal UI as a slot.

## Finish protocol

1. Write `slots.html`, `slots.css`, `slots.js` (all three, even if one
   is empty — write an empty file).
2. Re-read each file once for balance (unclosed tags/braces are the
   top failure mode). No shell checks — see the boundaries above.
3. Create the empty `DONE` file **last**.
4. The importer automatically backs up the previous canvas to
   `delegations/backup-<ts>/` before applying yours — nothing is lost,
   and the robot can restore by importing that task id.
5. In your reply here, summarize in 2–3 sentences: what you built, how
   it interacts, and anything the robot should warn the user about.
   The robot reads this screen back and narrates from it — don't claim
   output you didn't produce.

## Example spec→build shape

Spec says: “simple score-keeper card: big” →
`slots.html`: card markup with score display + increment/reset buttons
(marked `data-touch`) + a `data-say` listen button →
`slots.css`: frosted-glass card, clamp() type sizes →
`slots.js`: counter state, button wiring, pointer handlers →
`DONE`.
