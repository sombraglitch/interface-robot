# Environment improvements — active memory

_Opened 2026-12-18 at the owner's ask. ACTIVE MEMORY: work an item, verify its
Done line, then REMOVE it from this file. Delete the file when empty.
Nothing here is started yet. Linked from `AGENTS.md` (interface-robot repo)._

## 1. Boot autostart (Termux:Boot) — blocked

After a reboot the server, bridge and Shizuku all need manual starts.
Boot script ready at `~/.termux/boot/01-interface-robot`; Termux:Boot APK
installs fail with `INSTALL_FAILED_SHARED_USER_INCOMPATIBLE` (GitHub debug
build vs release-signed main Termux).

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

## 4. Disk cleanup

Disk at ~88% (14 GB free of 105 GB). Reclaim: old `delegations/backup-*`
folders, `.bun-cache`, stale logs, `.tsbuildinfo` droppings.

Done: freed space reported, nothing needed deleted.

## 5. tmux persistence (already queued task #3 there too)

Marginal: we already detach with `setsid`. It only helps re-attaching to
a live terminal. Evaluate, keep Bun PTY primary unless it clearly wins.

Done: evaluated with a recommendation, or dropped.

## 6. adb LAN exposure while wireless debugging is on

While Wireless debugging is on (needed to start Shizuku), `adbd` listens
on LAN :5555 in plaintext. New keys still need on-device approval, but
the exposure is real on untrusted networks.

Done: documented rule kept (home networks only, never approve unknown
prompts), or a way to close the port found.
