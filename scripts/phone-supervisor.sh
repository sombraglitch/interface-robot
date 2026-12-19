#!/usr/bin/env bash
# Interface Robot supervisor — health-check loop for the server (+
# sidecar, which server.ts starts with it) and the device bridge.
#
# RUN THIS ONLY inside the DETACHED proot session launched by the
# native Termux:Boot script (~/.termux/boot/01-interface-robot) or
# the native Termux-startup hook in ~/.bashrc, as a setsid CHILD
# of the session's `sleep infinity` holder — never exec'd as the
# session main process (supervisor exit then tears down the
# proot session, killing server+bridge with it; verified
# 2026-12-19). Never from a foreground `proot-distro login`
# session: proot is started with --kill-on-exit, and
# ptrace-traced children (setsid does not escape tracing) are
# killed when that session's proot exits. The server must never
# be foreground-started either — kill it and this loop relaunches
# it within seconds.
#
# Single instance via a lockdir in /tmp/opencode (stale locks from
# a SIGKILLed supervisor are reclaimed after a liveness check).
set -u

export PATH="/root/.opencode/bin:/root/.bun/bin:$PATH"

ROOT="/root/interface-robot"
LOGDIR="/tmp/opencode"
SLOG="$LOGDIR/phone-supervisor.log"
SERVER_LOG="$LOGDIR/ir-server.log"
BRIDGE_LOG="$LOGDIR/bridge.log"
LOCKDIR="$LOGDIR/phone-supervisor.lock"
LOCKPID="$LOCKDIR/pid"

mkdir -p "$LOGDIR"

log() { echo "$(date '+%F %T') [supervisor] $*" >>"$SLOG"; }

# --- single instance -------------------------------------------------
acquired=0
for _try in 1 2 3; do
  if mkdir "$LOCKDIR" 2>/dev/null; then
    acquired=1
    break
  fi
  old="$(cat "$LOCKPID" 2>/dev/null || true)"
  case "$old" in
    ''|*[!0-9]*) ;;
    *)
      if kill -0 "$old" 2>/dev/null; then
        log "another supervisor already running (pid=$old); exiting"
        exit 0
      fi
      ;;
  esac
  log "reclaiming stale supervisor lock (old pid=${old:-unknown})"
  rm -rf "$LOCKDIR"
done
if [ "$acquired" != 1 ]; then
  log "could not acquire supervisor lock; exiting"
  exit 1
fi
echo $$ >"$LOCKPID"
trap 'rm -rf "$LOCKDIR"' EXIT

# --- health checks ---------------------------------------------------
server_ok() {
  curl -fs --max-time 3 http://127.0.0.1:3000/health >/dev/null 2>&1
}

# Bridge /health answers 502 while Shizuku is down — that still
# proves the process is alive. Only "no response at all" (000)
# means restart. (curl -f would restart-loop a healthy bridge
# whenever Shizuku is stopped, e.g. after every reboot.)
bridge_alive() {
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 3 http://127.0.0.1:8765/health 2>/dev/null || true)"
  [ "$code" != "000" ] && [ -n "$code" ]
}

wait_for() { # $1=fn  $2=seconds budget
  _deadline=$(( $(date +%s) + $2 ))
  while [ "$(date +%s)" -lt "$_deadline" ]; do
    $1 && return 0
    sleep 1
  done
  $1
}

# --- (re)starts --------------------------------------------------------
start_server() {
  # Health is failing: clear any hung-but-bound instance first so
  # the relaunch does not die on EADDRINUSE. Numeric PIDs only —
  # never pattern-kill (`pkill -f server.ts` matches the caller's
  # own shell command line in this setup).
  for p in $(pgrep -f 'server[.]ts' 2>/dev/null); do
    log "killing unhealthy server pid=$p"
    kill "$p" 2>/dev/null || true
  done
  for p in $(pgrep -f 'bun run start' 2>/dev/null); do
    kill "$p" 2>/dev/null || true
  done
  sleep 1
  log "starting server"
  ( cd "$ROOT" && setsid nohup /root/.bun/bin/bun run start >>"$SERVER_LOG" 2>&1 </dev/null & )
  if wait_for server_ok 30; then
    log "server healthy"
  else
    log "WARNING: server still unhealthy 30s after start"
  fi
}

start_bridge() {
  for p in $(pgrep -f 'bridge[.]py' 2>/dev/null); do
    log "killing unresponsive bridge pid=$p"
    kill "$p" 2>/dev/null || true
  done
  sleep 1
  log "starting bridge"
  setsid nohup python3 /root/bridge.py >>"$BRIDGE_LOG" 2>&1 </dev/null &
  if wait_for bridge_alive 15; then
    log "bridge responding"
  else
    log "WARNING: bridge still not responding 15s after start"
  fi
}

# --- main loop ---------------------------------------------------------
log "supervisor starting (pid=$$)"
while true; do
  server_ok || start_server
  bridge_alive || start_bridge
  sleep 5
done
