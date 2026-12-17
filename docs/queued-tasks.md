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

## 4. File-backed windows (blueprint suggestion)

Status: **suggestion, not started** — blueprint in
`docs/file-backed-windows.md` (added 2026-12-17 at the owner's ask).
Windows/games as folders on disk (manifest + slots + `state.json`,
optional backend), streamed to the canvas overlay with file-watch
hot-swap; dock becomes a view over a registry of folders. This is
the "away from being a demo" step: builds survive restart, OpenCode
edits real files live, each window's state isolated and swappable.

First slice when picked up: cartridge store (create/list/read/write
+ folder jail) + canvas mount + state bridge. No backends, no dock
migration until the slice proves out.

Verify: robot builds a game → it lands as a folder → edit its
`main.js` from a terminal tab → canvas updates live → restart the
app → game and state still there; swap to a second cartridge and
back, states separate.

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
