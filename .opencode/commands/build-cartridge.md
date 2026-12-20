---
description: Build an Interface Robot window as a delegated cartridge (slots in delegations/<task-id>/ → imported to the canvas and saved as a pinned cartridge)
agent: build
---

Build the Interface Robot window below as a delegated cartridge:

$ARGUMENTS

Follow this exactly:

1. **Task id.** The first word is the task id when it looks like one (letters, digits, dash, underscore, e.g. `build-3` or `snake`); otherwise make one from the ask (kebab-case, e.g. `build-space-shooter`). The whole build lives in `delegations/<task-id>/`. Read `delegations/<task-id>/spec.md` first if it exists, and `IMPORT-RESULT.md` if this task was imported before (it names any slot that was dropped or rejected — fix that slot and re-finish).
2. **Read the rules.** Read `.opencode/skills/interface-slots/SKILL.md` and follow it strictly. Write ONLY inside `delegations/<task-id>/` — never app source, config, `data/`, or anything outside that folder.
3. **Author.** Write `slots.html`, `slots.css`, and `slots.js` there (all three; empty only for a genuinely static piece).
4. **Gate before finishing.**
   - `wc -c slots.html slots.css slots.js` — under the caps (36,000 / 24,000 / 48,000) and preferably under the targets (30,000 / 20,000 / 40,000).
   - Parse-check the JS with `bun build --no-bundle slots.js > /dev/null` (node may not be installed here; bun is). A parse failure gets fixed, never shipped.
   - Cross-check wiring: every `getElementById("…")` has a matching `id="…"`, every button/input/canvas has a handler.
5. **Finish.** Touch the empty `DONE` file LAST. The app imports the delegation to the canvas and saves the same build as a pinned cartridge on the sidecar shelf under the task id (visible in the orb dock), so do not create cartridge folders yourself.

Reply with 2–3 sentences: what you built, how it interacts, and the measured slot sizes.
