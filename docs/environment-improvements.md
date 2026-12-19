# Environment improvements — active memory

_Opened 2026-12-18 at the owner's ask. ACTIVE MEMORY: work an item, verify its
Done line, then REMOVE it from this file. Delete the file when empty.
The boot-autostart reference below is DONE and kept as the record;
numbered items are not started yet. Linked from `AGENTS.md`
(interface-robot repo)._

## Reference — access outside the container (verified 2026-12-18)

The Shizuku/adb
shell (uid 2000, via `~/bridge.py` or `adb -s emulator-5554 shell`,
`~/rish` alternate) can drive the phone — tap/type/key, `pm
list/path/install`, read `/sdcard`, `df` the whole device — but
cannot read private app data (`/data/data/*` denied, `run-as`
refused: Termux not debuggable). Per-app disk usage therefore lives
in Settings storage UI (drivable via bridge taps), not shell files.
Upgrade path: back up Termux home first, then install a
Termux:Boot whose signer matches the installed Termux (same-source
pair: GitHub release or F-Droid both) — verify certs match before
installing, never swap the main Termux unbacked-up. `fdroid-index`
scratch in `/tmp/opencode` is for checking the F-Droid side; keep it.
Robot brain fallback (verified 2026-12-18): primary OpenAI
`gpt-5.6-luna` dies on `credit_balance_exhausted`; the Muse fallback
(`opencode/muse-ember-1.1-free` via the local OpenCode service)
needs `opencode` on the server's PATH — boot-started servers lack
`~/.opencode/bin` (non-login bash). Fixed in the adapter
(absolute-path retry) and the supervisor's PATH export
(`scripts/phone-supervisor.sh`); verified
end-to-end with an invalid primary key. Top up OpenAI credits to
restore the primary.

Boot autostart (DONE 2026-12-18, reboot-verified; corrected later
the same day — see below): F-Droid Termux +
F-Droid Termux:Boot 0.8.1 (same signer `22:8F:…:4C:42`); backups at
`/sdcard/Download/IR-backup-20261218-bootfix/`. Two blockers found by
reboot tests: (1) TCL `AppBootManagerService` silently drops
BOOT_COMPLETED for Termux:Boot (`Result[false]` in logcat) until
Smart Manager → Auto-launch has Auto-launch + Secondary launch ON
for both Termux and Termux:Boot with "Automatically manage" OFF,
Boot app opened once, both battery-whitelisted. (2) A foreground
`proot-distro login` session kills its ptrace-traced services on
exit (`--kill-on-exit`) — the boot script therefore uses a detached
session. Script: native `~/.termux/boot/01-interface-robot`, logs to
`~/opencode-logs/boot.log`.
Correction (2026-12-18, later): "auto-start" only ever held for the
reboot instant. The detached session launched at boot died within
~15 minutes the same evening (server+bridge+Shizuku all down, no
reboot in between) and nothing relaunched it — Termux:Boot fires
only on BOOT_COMPLETED, and agent restarts from foreground sessions
died again on session exit (`--kill-on-exit`). That left the server
alive only while an agent kept restarting it by hand. Fixed the
same day: the detached session now runs the supervisor
(`scripts/phone-supervisor.sh`, phone-setup repo) — a health-check
loop that relaunches server+sidecar and bridge whenever they die
(bridge "alive" = any HTTP response; its /health 502s while
Shizuku is down and must not trigger restart loops). The native
Termux `~/.bashrc` hook reruns the boot launch whenever a Termux
shell opens with the server down, so reopening Termux revives a
dead supervisor too. RULE: never foreground-start the server;
kill + supervisor-revive (or Termux reopen) is the only restart
path. Only Shizuku remains manual per boot (by design).
Verified live 2026-12-18→19: kill→revive server ~6s / bridge ~5s;
hook relaunches on Termux reopen (23:36, 23:41, 01:57 UTC).
Holder pattern (2026-12-19): `sleep infinity` is the detached
session's main process with the supervisor as a setsid child
(`scripts/phone-boot.sh` is the boot script's source) — killing
the supervisor no longer tears down the session (verified: server
+bridge PIDs unchanged across a supervisor kill; source of the
earlier regression was exec'ing the supervisor as session main).
One limit, also verified: **killing/closing the Termux app kills
the detached supervisor with it** (Android app-kill — nothing
inside an app survives its own kill). Home/backgrounding is fine.
Recovery = reopen Termux (~3s to healthy). Tell the user: never
swipe Termux from Recents; press Home instead.

## 1. In-app notifications

Android notifications are allowed for the installed app now. The robot
should notify when a delegated build finishes, a timer/chain completes,
or a long pass lands while the app is hidden (service worker + one code
path).

Done: a real notification arrives with the app in the background.

## 2. Screen wake during long chains (Wake Lock API)

Keep the screen on while a timer/chain runs instead of the screen timing
out mid-job.

Done: a running chain holds the screen awake, and releases it after.

## 3. tmux persistence (already queued task #3 there too)

Marginal: we already detach with `setsid`. It only helps re-attaching to
a live terminal. Evaluate, keep Bun PTY primary unless it clearly wins.

Done: evaluated with a recommendation, or dropped.

## 4. adb LAN exposure while wireless debugging is on

While Wireless debugging is on (needed to start Shizuku), `adbd` listens
on LAN :5555 in plaintext. New keys still need on-device approval, but
the exposure is real on untrusted networks.

Done: documented rule kept (home networks only, never approve unknown
prompts), or a way to close the port found.
