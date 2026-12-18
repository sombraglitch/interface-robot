# Transcript — build-space-shooter

The Interface Robot prompted me with the task **"build-space-shooter"**:
build a complete, playable space shooter for the overlay canvas
(360×421 stage, controls must fit), read
`delegations/build-space-shooter/spec.md` first if present, author
`slots.html`, `slots.css`, and `slots.js` in that folder following the
interface-slots skill, confined strictly to that folder, and touch
`DONE` when finished.

Here is what happened from there:

1. **I built the game.** No `spec.md` existed (the folder didn't
   either), so I worked from the brief alone. I created "Star
   Defender" — a vertical canvas shooter in
   `delegations/build-space-shooter/` with a HUD (score/wave/best/
   lives), four enemy types (drones, weavers, asteroids, gunships
   that shoot back from wave 2), waves every 20 seconds, power-ups
   (gun upgrades, shield, extra life), particles, screen shake,
   synthesized sound effects, and start/pause/game-over overlays.
   Controls fit the stage: ◀ ▶ buttons, a big FIRE button,
   drag-the-ship touch, plus keyboard (arrows/WASD, Space, P/Esc,
   Enter). I re-read all three files, created `DONE`, and reported
   success.

2. **The robot found it broken.** The Interface Robot reported back
   that the JavaScript slot had arrived **empty**, so every button
   was dead — and that the robot itself had filled the JS in and
   fixed Star Defender.

3. **You asked me to update my skill** so it wouldn't happen again.
   I investigated and found the root cause: `slots.js` measured
   **27,011 characters**, over the 24,000-char cap enforced in
   `server/src/actions/shared.ts` and `slots.ts`. The file was
   complete on disk, but the importer couldn't accept it.
   Contributing factor: the old skill told me to eyeball the size
   and forbade shell checks — I estimated it fit, and nobody
   measured.

4. **I updated `.opencode/skills/interface-slots/SKILL.md`:** a
   mandatory finish gate (`wc -c` on all three slots under the caps,
   plus `node --check` when available; `DONE` forbidden until it
   passes), aim-under targets (20k/14k/20k), a documented
   "empty-JS trap" section using this incident, a wiring cross-check
   (every `getElementById` exists in the HTML, every control has a
   handler), a requirement to report measured sizes in my summary,
   and removal of the old "no shell checks" guidance. I also flagged
   that the on-disk `delegations/build-space-shooter/slots.js` is
   *still* 27,011 chars — the app-side fix works, but that file
   needs trimming/re-syncing before any re-import or the importer
   will empty it again.

5. **You suggested extending the size caps** for more freedom. I
   mapped every enforcement point: the zod slot schemas and
   edit-result cap in `shared.ts`, the guards in `slots.ts`,
   `dock.ts`, and `templates.ts`, the payload slicing in
   `client/src/use-passes.ts`, the generated
   `generated-field-props.ts` (regenerated, not hand-edited), and
   the docs (`AGENTS.md`, `HARNESS.md`, `ARCHITECTURE.md`, `API.md`,
   the skill). I also noted the tension: `AGENTS.md` lists the caps
   under "Don't break" and the one-to-one rule with the Spaces
   version — raising them needs an owner decision, which is you.

6. **I asked how far to raise them** (recommended 2× = 48k/32k/48k;
   alternatively JS-heavy 48k/32k/96k, or 4× = 96k/64k/96k). You
   dismissed that question, and then asked for this summary first.

So current state: Star Defender works (robot-fixed), the skill now
has the measurement gate, and the size-cap extension is **not yet
done** — no new limits chosen. Want me to proceed with the
recommended 2× (48k HTML / 32k CSS / 48k JS) across all enforcement
points, docs, and the skill?
