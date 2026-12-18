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
  else is not. (Sole exception: this skill file, when the owner
  explicitly asks for a skill update.)
- **Never modify app source or config:** `client/`, `server/`,
  `scripts/`, `docs/`, `.opencode/`, `opencode.jsonc`,
  `package.json`, `bun.lock`, `.gitignore`, `drizzle/`, or any other
  delegation's folder. If the build seems to need a source change, stop
  and say so in your summary instead of making it. (Sole exception:
  updating this skill file itself, only when the owner explicitly asks.)
- **Never touch state or secrets:** `.env`, `data/`, `.git/`, databases,
  or any file outside the repo root.
- **No installs, no network, no git operations.** Do not run package
  managers, `curl`, `git commit/push`, or anything that can pause at a
  permission prompt. If a command would ask for approval, don't run it
  — finish without it and note the skip. **One exception, and it is
  mandatory, not optional:** read-only verification commands — `wc -c`
  on the three slots and a JS parse check (`node --check slots.js`
  when node is present). Those are not builds, installs, or processes;
  they are the finish gate below. Never skip them silently: if a check
  genuinely cannot run, say so in your summary and keep the files far
  under the caps (conservative sizes, short JS).
- **No other processes:** don't start servers, daemons, or background
  jobs. Write files, touch `DONE`, summarize, stop.

Progressive writes are welcome: the app can import mid-authoring when
re-asked, so write coherent files at each step rather than one giant
dump at the end. `DONE` is the contract that the build is finished.

## Hard limits (the importer enforces them)

- HTML ≤ 36,000 chars · CSS ≤ 24,000 chars · JS ≤ 48,000 chars
  (`SLOT_CAPS` in `server/src/actions/shared.ts`)
  (enforced in `server/src/actions/shared.ts` slot schemas and the
  `slots.ts` edit guards — over the cap, the slot is refused).
- **Aim well under the caps:** HTML ≤ 30,000 · CSS ≤ 20,000 · JS ≤
  40,000 chars. Headroom absorbs counting mistakes (emoji and other
  multibyte characters, a late feature) without breaking the import.
- JS must parse: no syntax errors (the importer tries the existing
  brace-repair, then refuses). Keep it simple and lint mentally —
  and parse-check it in the finish gate; mental linting is not enough.
- CSS must never set `position`, `inset`, `width`, or `height` on
  `#ov-root` — the root is positioned/sized by the app. Style children.

### The empty-JS trap (learned 2026-12-17, Star Defender)

A shipped `slots.js` of 27,011 chars — over the 24,000 cap — reached the
canvas as an **empty JS slot**, so every button in the game was dead,
even though the file sat complete on disk and looked fine when re-read.
Eyeballing length ("~600 lines, should fit") is what failed; nobody
measured. Rules that now prevent it:

1. **Measure, never estimate.** Before `DONE`, run `wc -c slots.html
   slots.css slots.js` in the delegation folder. Byte count ≥ char
   count for UTF-8, so bytes-under-cap guarantees chars-under-cap. If
   bytes exceed a cap only because of multibyte glyphs, confirm the
   true char count (`python3 -c` reading the file as UTF-8 and printing
   `len()`) before deciding — but trimming to pass on bytes alone is
   always safe and usually easier.
2. **Check mid-build too.** On any large JS (a game, a tool), run
   `wc -c` when you write the second half, not only at the end.
   Cutting 3,000 chars at the end means unpicking finished logic;
   cutting early means dropping comments and blank lines.
3. **Trim, don't hope.** Over target? Shorten before finishing:
   strip comments/blank lines, factor repeated draw/update code into
   helpers, replace per-entity verbose literals with tables, drop
   polish features. Never rely on importer brace-repair, truncation,
   or "it refused last time but the HTML still showed."
4. **Empty JS + interactive HTML = failed build.** If the markup has
   buttons, inputs, or a canvas game, `slots.js` must be non-empty and
   must wire every control (listener, hold-handler, drag handler, or
   `data-say`). A present-but-empty JS slot fails silently — dead UI
   with no error anywhere. It is never DONE-able.

### The app-chrome leak trap (learned 2026-12-18, Contra)

A slot's CSS does **not** land in a shadow DOM or an iframe when the
piece shows as a canvas tab: `TabOverlay` injects it into a `<style>`
in the main app page, and `scopeOvCss` (`client/src/dock.ts`) rewrites
only `#ov-root` selectors to the tab's `data-ov-root`. Every other
selector is **app-global while the tab is displayed** (a background
tab's sheet is disabled, so the leak appears exactly when the piece
is up — and vanishes when the tab is toggled away or removed, which
is the tell). Symptom seen in the wild: the app's own chat/input bar
below the stage seemed to disappear while the game was up and came
back on toggle, with no code change in between. No id/class collision
with the app was found that time, so treat a one-off vanishing bar as
a probable transient — but never ship a piece that *could* restyle
the app:

1. **Scope every selector.** Prefix each rule with the piece's unique
   root id/class (`#contra-app .hud-box {…}`) or with `#ov-root`.
   No bare `*`, element, or generic-class selectors (`.active`,
   `.hidden`, `.pad`, `.top`, `button`, `:root`), and no generic ids
   standing alone (`#stage`, `#controls`, `#hud`, `#overlay`,
   `#game`, `#banner` — names the app itself uses for its chrome).
   The library apps prefix everything with `#ov-root` for this
   reason; do the same. (In a cartridge iframe the root id still
   scopes correctly, so this works in both mounts.)
2. **Stay inside the stage.** The root is already `absolute inset-0`
   in the stage: give your piece `width:100%;height:100%` (or flex
   fill) with `min-height:0` and `overflow:hidden`. Never size the
   piece with `100dvh`/`100vw`/fixed positioning or large px heights
   — that can push the stage's siblings (tab strip, chat bar) off
   screen, and removing the piece "fixes" it.
3. **Guard global key handlers.** Slot JS runs in page scope. A
   `window` keydown listener must ignore events from `input`,
   `textarea`, `select`, and contentEditable targets, and must not
   `preventDefault()` Space/arrows globally — the user types commands
   into the app's chat bar while a game tab is up, and a game that
   eats those keys reads as a broken input bar.
4. **Audit selectors in the finish gate** (see Finish protocol): list
   every selector in `slots.css` and confirm each one starts with
   your root id/class or `#ov-root`. One unscoped rule is enough to
   restyle the app.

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

## Cartridges (the sidecar shelf) — read-only context

The app also stores overlay pieces as **cartridges**: folders under
`data/cartridges/<id>/` served by the sidecar (`server/src/sidecar.ts`,
`127.0.0.1:3002`), not by this delegation flow. Knowing the format helps
when a task mentions an existing cartridge (read it for context):

- `manifest.json` — identity: `title`, `kind`, `entry` (which file is
  html/css/js), `version`, optional backend/permissions fields.
- Entry files, default `index.html` / `style.css` / `main.js` (older
  folders may use `slots.html|css|js`).
- `state.json` — that cartridge's own saved state (atomic writes).
- `registry.json` at the cartridges root is **shelf order + pins
  only**; folders are the truth. `_`-prefixed ids are scratch space.

Rules: a cartridge folder is app state (`data/`) — **never write to it**
from a delegation. Your output still goes to `delegations/<task-id>/`.
If a task asks you to edit a cartridge in place, stop and say it needs
the app-side flow instead.

## Finish protocol

1. Write `slots.html`, `slots.css`, `slots.js` (all three files must
   exist. An empty file is acceptable only for a genuinely static
   piece with no controls — never for markup with buttons, inputs, or
   a playable canvas; see "The empty-JS trap" above).
2. **Measure and parse — the gate. `DONE` is forbidden until it passes.**
   From the delegation folder, run:
   - `wc -c slots.html slots.css slots.js` — must be under the caps
     (36,000 / 24,000 / 48,000; targets 30,000 / 20,000 / 40,000).
     Over target: trim and re-measure. Over a hard cap: do not finish.
   - `node --check slots.js` if node is available (read-only; install
     nothing if it isn't — say so in your summary instead, and keep
     the JS conservative). A parse failure gets fixed, not shipped.
3. **Cross-check the wiring.** Every `getElementById("…")` in the JS
   must match an `id="…"` in the HTML, and every button/input/canvas
   in the HTML must have a handler in the JS (or be a `data-say`
   listen button). An id that exists on only one side is a dead
   control waiting to happen. Also audit the CSS selectors: every
   rule must be scoped under your root id/class or `#ov-root` (see
   "The app-chrome leak trap"), and any `window` key handler must
   bail out when the event target is a text field — an unscoped
   selector or an unguarded key listener can take the app's chat
   bar with it.
4. Re-read each file once for balance (unclosed tags/braces are the
   other top failure mode) — this complements step 2, never replaces it.
5. Create the empty `DONE` file **last**, only after steps 2–3 pass.
6. The importer automatically backs up the previous canvas to
   `delegations/backup-<ts>/` before applying yours — nothing is lost,
   and the robot can restore by importing that task id. It also writes
   **`IMPORT-RESULT.md`** into your delegation folder on every import
   attempt — per-slot measured sizes, caps, and accepted/DROPPED
   verdicts. If you are re-invoked on a task, **read
   `IMPORT-RESULT.md` first**: a DROPPED or REJECTED line names the
   exact slot to trim; fix it, re-run the gate, and touch `DONE` again
   (the watcher re-imports on DONE).
7. In your reply here, summarize in 2–3 sentences: what you built, how
   it interacts, and anything the robot should warn the user about.
   **Include the measured slot sizes** (e.g. "html 3,009 · css 6,483 ·
   js 19,204 chars, parse-checked") so the robot can see the gate ran.
   The robot reads this screen back and narrates from it — don't claim
   output you didn't produce.

## Example spec→build shape

Spec says: “simple score-keeper card: big” →
`slots.html`: card markup with score display + increment/reset buttons
(marked `data-touch`) + a `data-say` listen button →
`slots.css`: frosted-glass card, clamp() type sizes →
`slots.js`: counter state, button wiring, pointer handlers →
`DONE`.
