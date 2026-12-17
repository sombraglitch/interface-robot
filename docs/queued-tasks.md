# Queued tasks — waiting on Wi‑Fi / home

_Active memory only: still-queued work lives here; finished work is
removed, not archived. Update Status lines in place as tasks change._

## How to use this file

- One task = one sitting. Finish its **Verify** step before removing it.
- If a step fails, write the exact error next to the task instead of
  starting a new chat thread — the next session picks up here.

---

## 1. Device automation bridge (repo scripts)

Status: **active** — remaining: live-test `/text` and `/key` (minor;
same transport as the proven tap).

Current setup to resume from:

- `~/bridge.py` (Termux home) serves `http://127.0.0.1:8765`:
  `GET /health|/ui|/screenshot`, `POST /tap|/swipe|/text|/key|/shell`.
- Auth: every endpoint except `/health` requires header
  `X-Bridge-Token` matching `~/.bridge-token` (mode 600).
- Device discovery is dynamic (parse `adb devices`, probe, cache,
  re-discover on failure) — never hardcode the emulator serial.
- Shizuku stops on reboot; restart it from its app each boot, then
  `adb connect 127.0.0.1:5555` from the container.
- `~/rish` (+ dex) is the alternate binder transport.
- Decision: do **not** wire the bridge into the robot's tool
  definitions — the robot reaches device work by delegating to
  OpenCode through the terminal.

Verify: `/text` types into a focused field and `/key` sends the
keyevent, each read back from `/ui` or the target app.

## 2. tmux persistence (apt install + host evaluation)

Status: **waiting on network** — candidate `tmux 3.6a` available in the
container's apt repos. Evaluate as the persistence layer behind
`TerminalHost` (Phase 3 in `docs/endgame.md`); keep Bun PTY primary
unless tmux clearly wins on restart survival.

## 3. Pinned/source-built Shizuku (Phase 4/5)

Status: **waiting on 1** — once the bridge works against the currently
installed GitHub v13.6.0 build, pin an upstream Shizuku tag + checksum
in `phone-setup.sh`, or build from source (Gradle in container),
per `docs/endgame.md` Phase 4.

## 4. Roadmap: sidecar first, then file-backed windows

Status: **suggestion, not started** — build order in
`docs/roadmap.md` (added 2026-12-17 at the owner's ask), blueprint in
`docs/file-backed-windows.md`. Correct order, do not skip ahead:
**Phase 1 sidecar server** (one small isolated server beside the
main app hosting all little apps/cartridges, auto-start, shared
process) → **Phase 2 file-backed windows** (folders + state,
hosted by the sidecar) → Phase 3 detached canvas app and Phase 4
avatar system (computer build; phone RAM too tight for heavy
splits). the owner's rule: no backend work before the foundation is
ready.

First slice when picked up: Phase 1 sidecar — auto-starts with the
app, serves + file-watches a hand-made test cartridge, hot-swaps
on canvas. No cartridge backends, no dock migration, no detached
canvas until their phases.

Verify (Phase 1): sidecar auto-starts; test cartridge serves;
editing its file updates canvas live; phone RAM/lag no worse.
Then Phase 2 verify: robot builds a game → folder → edit `main.js`
from terminal → canvas live → restart → game + state still there;
swap cartridges, states separate.

---

## Parked locally (no Wi‑Fi needed, do anytime)

- [ ] Detached terminal remembers the last session tab — reopening lands
  on it instead of the first tab
- [ ] Robot `>_` chip deep-links to the agent's last terminal tab
  (open detached terminal focused on that session)
- [ ] Reuse one detached terminal tab/window on open instead of
  stacking a new tab every time
- [ ] Split view for the detached terminal app (two tabs side by side)
- [ ] Docs sweep tidy: API.md/HARNESS terminal wording
- [ ] Extract duplicated session-creation logic in `terminal.ts`
- [ ] Delete stray `EMPTY` in the main worktree root (still untracked)
- [ ] Termux:Boot autostart — **blocked**: GitHub debug APK signature
  mismatches the release-signed main Termux
  (`INSTALL_FAILED_SHARED_USER_INCOMPATIBLE`); boot script ready at
  `~/.termux/boot/01-interface-robot`, needs F-Droid-signed Boot (and
  matching F-Droid Termux) or other matching-signing source — migration
  decision pending, do not rush (Termux data at stake)
