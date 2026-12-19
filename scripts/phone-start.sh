#!/usr/bin/env bash
# Start Interface Robot on this phone (see docs/phone-setup.md).
# Finds the repo root from its own location, builds the client if
# needed, and makes sure the supervisor is running — the supervisor
# (scripts/phone-supervisor.sh) health-checks and relaunches the
# server (+sidecar) and the bridge whenever they die.
#
# NEVER foreground-start the server (`exec bun run start`): this
# script used to do exactly that, and a server started from a
# foreground login session is ptrace-traced by that session's
# proot (--kill-on-exit) — it dies when the session exits, setsid
# or not. The durable launch paths are the native Termux:Boot
# script and the native ~/.bashrc hook, both of which start the
# supervisor inside a detached proot session. This script is the
# in-container fallback: it launches the supervisor detached from
# the tty (setsid) — best effort from inside this session. If you
# started this from a foreground login, prefer reopening native
# Termux (its ~/.bashrc hook does the durable launch).
set -u

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT" || exit 1

if ! command -v bun >/dev/null 2>&1; then
  # Bun's installer puts the binary here; pick it up if present.
  if [ -x "$HOME/.bun/bin/bun" ]; then
    export PATH="$HOME/.bun/bin:$PATH"
  else
    echo "bun not found — run ./scripts/phone-setup.sh --install-tools first (see docs/phone-setup.md)" >&2
    exit 1
  fi
fi

if [ ! -f .env ]; then
  echo "WARNING: no .env found — the app runs, but live agent features need configuration." >&2
  echo "Run ./scripts/phone-setup.sh to create one from phone-setup.env.example." >&2
fi

port="${PORT:-3000}"
if curl -fs --max-time 3 "http://127.0.0.1:${port}/health" >/dev/null 2>&1; then
  echo "Interface Robot is already up — open http://localhost:${port} in this phone's browser"
  exit 0
fi

if [ ! -f client/dist/index.html ]; then
  echo "client not built yet — building…"
  bun run build || exit 1
fi

SUPERVISOR="$ROOT/scripts/phone-supervisor.sh"
LOGDIR="/tmp/opencode"
mkdir -p "$LOGDIR"
if [ -f "$LOGDIR/phone-supervisor.lock/pid" ] && kill -0 "$(cat "$LOGDIR/phone-supervisor.lock/pid" 2>/dev/null)" 2>/dev/null; then
  echo "Supervisor already running — it will relaunch the server within seconds; watch $LOGDIR/phone-supervisor.log"
else
  echo "Launching supervisor (detached from this tty; durable path is native Termux open / boot)…"
  setsid nohup /bin/bash "$SUPERVISOR" >>"$LOGDIR/phone-supervisor.log" 2>&1 </dev/null &
fi

echo "Waiting for the server on http://localhost:${port} …"
for _ in $(seq 1 30); do
  if curl -fs --max-time 2 "http://127.0.0.1:${port}/health" >/dev/null 2>&1; then
    echo "Interface Robot is up — open http://localhost:${port} in this phone's browser"
    echo "It stays up via the supervisor ($LOGDIR/phone-supervisor.log); do not foreground-start it."
    exit 0
  fi
  sleep 1
done
echo "Server did not come up within 30s — check $LOGDIR/ir-server.log and $LOGDIR/phone-supervisor.log" >&2
exit 1
