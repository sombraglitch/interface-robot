# Environment improvements — active memory

_Opened 2026-12-18 at the owner's ask. ACTIVE MEMORY: work an item, verify its
Done line, then REMOVE it from this file. Delete the file when empty.
Nothing here is started yet. Linked from `AGENTS.md` (interface-robot repo)._

## 1. Boot autostart (Termux:Boot) — installed, reboot test FAILED

After a reboot the server, bridge and Shizuku all need manual starts.
Done 2026-12-18: installed Termux turns out F-Droid-signed (not GitHub
release), so F-Droid's Termux:Boot 0.8.1 (`_1000`, same F-Droid signer
SHA-256 `22:8F:B2:CF:…:4C:42`) matched with no main-app swap — the old
GitHub debug Boot APK was the mismatch. Backups verified first at
`/sdcard/Download/IR-backup-20261218-bootfix/` (`termux-home.tar.gz`
sha256 `1a763394…df5f`, `container-root.tar.gz` sha256 `d8f81042…972d`).
`BootReceiver`/`BOOT_COMPLETED` registered + granted. The old boot
script was wrong-home (expected the repo in native Termux home);
rewritten idempotent via `proot-distro login ubuntu -- …`, placed in
native `~/.termux/boot/` (authoritative) + container copy (reference).
Cold-start payload verified live (server+sidecar back to HTTP 200,
bridge skip-branch exercised). **Reboot test 2026-12-18 FAILED —
script never fired:** no native `opencode-logs/` (its `mkdir` is
line 1), container logs untouched since pre-reboot, no processes.
Suspects are receiver-side (Boot app never properly opened →
stopped state; battery/autostart restrictions), not the script.
Script hardened: now logs every fire to `~/opencode-logs/boot.log`
in native home (visible from container post-reboot, no adb needed)
and captures proot-distro output. Server+bridge restored manually
from container after the failed boot (robot actions verified).
adb-side diagnosis (stopped/appops/whitelist/logcat) parked on
Wi-Fi — Shizuku needs Wireless debugging. Manual steps meanwhile:
open Termux:Boot app once; Settings → Apps → Termux:Boot →
Battery → Unrestricted (same for Termux); enable Auto-start for
both if the OEM (TCL) offers it. Then reboot and check `boot.log`.
Shizuku still needs its manual start after boot (bridge 502s until
then — by design).

Access outside the container (verified 2026-12-18): the Shizuku/adb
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

Done: a reboot brings the server back on its own (verified), or the item
is dropped with the decision recorded.

## 2. In-app notifications

Android notifications are allowed for the installed app now. The robot
should notify when a delegated build finishes, a timer/chain completes,
or a long pass lands while the app is hidden (service worker + one code
path).

Done: a real notification arrives with the app in the background.

## 3. Screen wake during long chains (Wake Lock API)

Keep the screen on while a timer/chain runs instead of the screen timing
out mid-job.

Done: a running chain holds the screen awake, and releases it after.

## 4. tmux persistence (already queued task #3 there too)

Marginal: we already detach with `setsid`. It only helps re-attaching to
a live terminal. Evaluate, keep Bun PTY primary unless it clearly wins.

Done: evaluated with a recommendation, or dropped.

## 5. adb LAN exposure while wireless debugging is on

While Wireless debugging is on (needed to start Shizuku), `adbd` listens
on LAN :5555 in plaintext. New keys still need on-device approval, but
the exposure is real on untrusted networks.

Done: documented rule kept (home networks only, never approve unknown
prompts), or a way to close the port found.
