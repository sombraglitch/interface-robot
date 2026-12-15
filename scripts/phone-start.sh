#!/usr/bin/env bash
# Start Interface Robot on this phone (see docs/phone-setup.md).
# Finds the repo root from its own location, builds the client if
# needed, and runs the server in the foreground (Ctrl+C stops it;
# terminal sessions die with the server — no orphan shells).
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

if [ ! -f client/dist/index.html ]; then
  echo "client not built yet — building…"
  bun run build || exit 1
fi

port="${PORT:-3000}"
echo "Interface Robot starting — open http://localhost:${port} in this phone's browser"
echo "Stop with Ctrl+C. Terminal sessions end with the server."
exec bun run start
