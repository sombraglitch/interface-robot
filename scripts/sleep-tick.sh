#!/usr/bin/env bash
# Cron tick for the supervisor: restart crashed pieces, then sleep the
# terminal only when the strict zero-live rule allows it (decidePieceSleep).
#
# Idempotent: a kept-awake piece and an already-asleep piece are successful
# no-ops (exit 0). A real failure exits nonzero, so cron can mail it.
# Every tick is appended to $SUPERVISOR_DIR/sleep-tick.log.
#
# Suggested crontab entry (every 5 minutes), with the real checkout path:
#   */5 * * * * /path/to/interface-robot/scripts/sleep-tick.sh
# cron starts in $HOME with a bare environment; this script pins both the
# cwd (the repo root) and PATH, and Bun loads the repo's .env from there.
set -u
ROOT=$(cd -- "$(dirname -- "$0")/.." && pwd)
cd "$ROOT" || exit 2

# Pinned environment: never rely on cron's. Both bun install spots:
# ~/.local/bin (manual install) and ~/.bun/bin (oven-sh/setup-bun, CI).
export PATH="${HOME}/.bun/bin:${HOME}/.local/bin:/usr/local/bin:/usr/bin:/bin"
export SUPERVISOR_DIR="${SUPERVISOR_DIR:-$ROOT/data/run}"
mkdir -p "$SUPERVISOR_DIR" || exit 2

LOG="$SUPERVISOR_DIR/sleep-tick.log"
# Keep the log bounded without logrotate: halve it past ~1 MB.
if [ -f "$LOG" ] && [ "$(wc -c < "$LOG")" -gt 1048576 ]; then
  tail -c 524288 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
fi

{
  echo "== $(date -Is) tick (cwd $PWD)"
  bun ./scripts/supervisor.ts tick
  code=$?
  echo "exit $code"
} >> "$LOG" 2>&1
exit "$code"
