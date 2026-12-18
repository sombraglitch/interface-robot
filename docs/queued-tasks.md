# Queued tasks — waiting on Wi‑Fi / home

_Active memory only: still-queued work lives here; finished work is
removed, not archived. Update Status lines in place as tasks change._

## How to use this file

- One task = one sitting. Finish its **Verify** step before removing it.
- If a step fails, write the exact error next to the task instead of
  starting a new chat thread — the next session picks up here.

---

## 1. Phase 1 — Device tools in setup (`docs/endgame.md`)

Status: **partly done, remainder queued** — retrieved from the
endgame roadmap 2026-12-17. Already on the phone: `adb` 34.x, `gh`
(logged in), git, bun, opencode. Still to do:

- `phone-setup.sh --install-device-tools`: `adb`, `gh`, `tmux` via
  apt in the container (tmux still missing today); verify-only
  detection in native Termux.
- Document the **Shizuku activation** walkthrough in
  `docs/phone-setup.md` (the lived version: Wireless debugging on →
  Shizuku → Start via Wireless debugging → pairing notification
  code → service Running; battery Unrestricted for Shizuku +
  Termux; per-app authorization; service stops on reboot and is
  restartable). APK stays a download until Phase 4.

Verify: fresh-checkout `--check-only` reports device tools present;
the walkthrough section exists and matches the lived steps.

## 2. Device automation bridge (repo scripts) — Phase 2

Status: **active** — remaining: vendor the bridge into the repo
(`scripts/`, per endgame Phase 2 — today it lives only at
`~/bridge.py`), add the `/open` intent endpoint, fold the proven
Chrome devtools forward in as a bridge capability, and live-test
`/text` and `/key` (minor; same transport as the proven tap).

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

## 3. tmux persistence (apt install + host evaluation) — Phase 3

Status: **waiting on network** — candidate `tmux 3.6a` available in the
container's apt repos. Evaluate as the persistence layer behind
`TerminalHost` (Phase 3 in `docs/endgame.md`); keep Bun PTY primary
unless tmux clearly wins on restart survival.

## 4. Pinned/source-built Shizuku — Phase 4

Status: **waiting on 2** — once the bridge works against the currently
installed GitHub v13.6.0 build, pin an upstream Shizuku tag + checksum
in `phone-setup.sh`, or build from source (Gradle in container),
per `docs/endgame.md` Phase 4.

## 5. Roadmap: sidecar first, then file-backed windows (PRIORITY)

Status: **suggestion, not started — START HERE** — build order in
`docs/roadmap.md` (added 2026-12-17 at the owner's ask), blueprint in
`docs/file-backed-windows.md`. Correct order, do not skip ahead:
**Phase 1 sidecar server** (one small isolated server beside the
main app hosting all little apps/cartridges, auto-start, shared
process) → **Phase 2 file-backed windows** (folders + state,
hosted by the sidecar) → Phase 3 detached canvas app and Phase 4
avatar system (computer build; phone RAM too tight for heavy
splits). the owner's rule: no backend work before the foundation is
ready. `docs/roadmap.md` is now in the local checkout (synced from
origin/phone-setup 2026-12-17) — read it before starting. Phase 1
entry is the owner picking it up (origin's queued task 4 points here).

First slice when picked up: Phase 1 sidecar — auto-starts with the
app, serves + file-watches a hand-made test cartridge, hot-swaps
on canvas. No cartridge backends, no dock migration, no detached
canvas until their phases.

Verify (Phase 1): sidecar auto-starts; test cartridge serves;
editing its file updates canvas live; phone RAM/lag no worse.
Then Phase 2 verify: robot builds a game → folder → edit `main.js`
from terminal → canvas live → restart → game + state still there;
swap cartridges, states separate.

## 6. Reproducible bootstrap & hardening — Phase 5

Status: **queued** (retrieved from `docs/endgame.md` 2026-12-17).
Already in place: `phone-setup.sh` (`--install-tools`,
`--check-only`, `--skip-install`) and `phone-start.sh`. Remaining:

- Pin installer versions + checksums (Bun / OpenCode / `gh` currently
  float on "latest" curl installers).
- One-command fresh-phone path end-to-end: Termux → `pkg install git`
  → clone → `scripts/phone-setup.sh --install-tools` →
  `scripts/phone-start.sh` → Shizuku activation (guided) → bridge
  verify.
- Offline/low-trust fallbacks documented; `--check-only` stays the
  audit mode.

Verify: a fresh Termux install following only the docs reaches a
running server + bridge, with every downloaded tool version-pinned
and checksum-verified.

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
- [ ] Termux:Boot autostart — **installed 2026-12-18, reboot test
  pending**: installed Termux is F-Droid-signed, so F-Droid Boot 0.8.1
  matched with no migration (GitHub debug Boot was the mismatch).
  Backups + certs verified before install (details in
  `docs/environment-improvements.md` #1); corrected idempotent script
  in native `~/.termux/boot/`; cold-start payload verified live.
  Reboot test 2026-12-18 FAILED: script never fired (no native
  `opencode-logs/`, container logs pre-reboot) — receiver-side
  (stopped-state/autostart/battery suspects), script now logs to
  `boot.log` so the next boot is diagnosable. adb-side diagnosis
  parked on Wi-Fi (Shizuku needs it); manual meanwhile: open the
  Termux:Boot app once + Battery → Unrestricted for it. Details in
  `docs/environment-improvements.md` #1.
