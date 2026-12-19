#!/data/data/com.termux/files/usr/bin/sh
# Interface Robot autostart (Termux:Boot receiver). This copy in the
# container's /root/.termux/boot is a REFERENCE; the authoritative
# copy Termux:Boot executes is the native-home one:
#   /data/data/com.termux/files/home/.termux/boot/01-interface-robot
# It runs in the native Termux environment, so services are started
# by entering the proot Ubuntu container (their real home), where
# interface-robot/, ~/.bun and bridge.py actually live.
#
# What it launches: ONE detached proot session running the
# supervisor (/root/interface-robot/scripts/phone-supervisor.sh —
# runtime copy in the main checkout; committed source on the
# repo's phone-setup branch),
# which health-checks the server (+sidecar) and the bridge every
# few seconds and relaunches either one when it dies. The native
# ~/.bashrc hook runs this same script whenever a Termux shell
# opens with the server down, so a dead supervisor/server revives
# on Termux open too — Termux:Boot alone only fires on reboot
# (the 2026-12-18 failure: detached session died, server stayed
# down until an agent restarted it by hand).
#
# Services MUST run inside a DETACHED proot-distro session that
# stays alive: proot is started with kill-on-exit, and
# ptrace-traced children (setsid does not escape tracing) are
# killed when the session's proot exits. A foreground
# `login -- bash -c '...start services...'` therefore starts the
# services and then kills them the moment bash exits (verified
# 2026-12-18: empty ir-server.log, no processes).
#
# Session holder pattern (verified 2026-12-19): `sleep infinity`
# is the detached session's MAIN process; the supervisor runs as
# a setsid child inside it. Never `exec` the supervisor as the
# session main: when the supervisor was session-main, killing it
# made proot tear down the whole session — server+bridge died
# with it. With the sleep holder, supervisor restarts are free.
#
# Source of truth: scripts/phone-boot.sh in this repo (phone-setup
# branch). Install: copy to ~/.termux/boot/01-interface-robot in
# native Termux, chmod +x. The container copy under
# /root/.termux/boot/ is a reference mirror — keep all three in
# sync.
#
# Everything is logged to ~/opencode-logs/boot.log (native home) —
# if this file gains no new lines after a reboot, the script never
# fired (receiver/app state problem, e.g. TCL AppBootManager
# auto-launch block), not a script problem.
mkdir -p "$HOME/opencode-logs"
LOG="$HOME/opencode-logs/boot.log"
{
  echo "=== boot script fired $(date) HOME=$HOME"
  echo "proot-distro: $(command -v proot-distro || echo MISSING)"
} >>"$LOG" 2>&1
termux-wake-lock >>"$LOG" 2>&1 || true
echo "=== starting detached supervisor session $(date)" >>"$LOG" 2>&1
proot-distro login ubuntu --detach -- /bin/bash -c '
  setsid nohup /bin/bash /root/interface-robot/scripts/phone-supervisor.sh >>/tmp/opencode/phone-supervisor.log 2>&1 </dev/null &
  exec sleep infinity
' >>"$LOG" 2>&1
echo "=== detached supervisor launch issued $(date)" >>"$LOG" 2>&1
exit 0
