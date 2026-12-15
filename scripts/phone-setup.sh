#!/usr/bin/env bash
# Interface Robot — phone setup helper (Android + Termux + Ubuntu).
#
# Portable by construction: the repo root is detected from this
# script's own location, no username or directory is hardcoded, and
# nothing secret is ever printed. By default it checks the tools,
# creates a local .env from phone-setup.env.example if you don't
# have one (never overwrites, mode 600), installs dependencies with
# Bun, and builds the client.
#
# Usage:
#   ./scripts/phone-setup.sh                  # check + env + install + build
#   ./scripts/phone-setup.sh --check-only     # report only, change nothing
#   ./scripts/phone-setup.sh --install-tools  # also install git/curl/Bun/OpenCode if missing
#   ./scripts/phone-setup.sh --skip-install   # skip bun install + build
#
# Full walkthrough: docs/phone-setup.md

set -u

ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT" || exit 1

CHECK_ONLY=0
INSTALL_TOOLS=0
SKIP_INSTALL=0
for arg in "$@"; do
  case "$arg" in
    --check-only) CHECK_ONLY=1 ;;
    --install-tools) INSTALL_TOOLS=1 ;;
    --skip-install) SKIP_INSTALL=1 ;;
    -h|--help) sed -n '2,20p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) echo "Unknown option: $arg (try --help)" >&2; exit 2 ;;
  esac
done

say() { printf '%s\n' "$*"; }
warn() { printf 'WARNING: %s\n' "$*" >&2; }

# --- Environment detection (Termux / Ubuntu-in-proot / generic Linux) ---
detect_env() {
  if [ -f /etc/os-release ] && grep -qi '^ID=ubuntu' /etc/os-release; then
    if [ -n "${PREFIX:-}" ]; then
      case "$PREFIX" in
        *com.termux*) say "environment: Ubuntu (proot-distro inside Termux)"; return ;;
      esac
    fi
    say "environment: Ubuntu"
    return
  fi
  case "${PREFIX:-}" in
    *com.termux*) say "environment: Termux (Android) — run the app inside Ubuntu via: proot-distro login ubuntu"; return ;;
  esac
  if [ -d /data/data/com.termux ]; then
    say "environment: Termux (Android)"
    return
  fi
  say "environment: generic Linux"
}

has() { command -v "$1" >/dev/null 2>&1; }

check_cmd() {
  local name="$1" required="$2"
  if has "$name"; then
    say "ok: $name — $("$name" --version 2>/dev/null | head -n 1)"
    return 0
  fi
  if [ "$required" = "required" ]; then
    warn "$name not found"
    return 1
  fi
  warn "$name not found (optional unless you use that feature)"
  return 0
}

install_tools() {
  if [ -f /etc/os-release ] && grep -qi '^ID=ubuntu' /etc/os-release; then
    say "installing base packages with apt (git curl unzip ca-certificates)…"
    apt-get update && apt-get install -y git curl unzip ca-certificates || return 1
  else
    case "${PREFIX:-}" in
      *com.termux*)
        say "installing base packages with pkg (git curl unzip proot-distro)…"
        pkg update && pkg install -y git curl unzip proot-distro || return 1
        ;;
      *) warn "unknown package manager — install git/curl/unzip with your distro's tooling" ;;
    esac
  fi
  if ! has bun; then
    say "installing Bun…"
    curl -fsSL https://bun.sh/install | bash || return 1
    export PATH="$HOME/.bun/bin:$PATH"
  fi
  if ! has opencode; then
    say "installing OpenCode…"
    curl -fsSL https://opencode.ai/install | bash || return 1
    export PATH="$HOME/.opencode/bin:$PATH"
  fi
}

say "==> Interface Robot phone setup"
say "repo: $ROOT"
detect_env

if [ "$INSTALL_TOOLS" = "1" ] && [ "$CHECK_ONLY" = "0" ]; then
  install_tools || exit 1
fi

fail=0
check_cmd git required || fail=1
check_cmd bun required || fail=1
check_cmd opencode optional || true
check_cmd curl optional || true

if [ "$CHECK_ONLY" = "1" ]; then
  if [ -f .env ]; then say "ok: .env exists (contents never shown)"; else say "missing: .env — run without --check-only to create it from phone-setup.env.example"; fi
  [ "$fail" = "0" ] && say "check-only: nothing changed" && exit 0
  exit 1
fi

# --- Local config: create from the example, never overwrite, never print ---
if [ -f .env ]; then
  say "ok: .env already exists — leaving it untouched"
else
  example=""
  [ -f phone-setup.env.example ] && example="phone-setup.env.example"
  [ -z "$example" ] && [ -f .env.example ] && example=".env.example"
  if [ -n "$example" ]; then
    cp "$example" .env && chmod 600 .env
    say "created .env from $example (mode 600) — fill in your keys on this device; never commit .env"
  else
    warn "no example env file found — create .env yourself (see docs/phone-setup.md)"
  fi
fi

# --- OpenCode service reachability (only relevant for LLM_PROVIDER=opencode) ---
if has opencode; then
  if opencode service status >/dev/null 2>&1; then
    say "ok: OpenCode background service reachable"
  else
    warn "OpenCode service not reachable — if your .env uses LLM_PROVIDER=opencode, run: opencode service start"
  fi
fi

# --- Dependencies + client build ---
if [ "$SKIP_INSTALL" = "0" ]; then
  if ! has bun; then
    warn "bun is still missing — install Bun (docs/phone-setup.md §3), then re-run"
    exit 1
  fi
  say "installing dependencies (bun install)…"
  bun install || exit 1
  say "building the client (bun run build)…"
  bun run build || exit 1
fi

say ""
say "Setup finished. Next:"
say "  1. Edit .env on this device (keys/tokens stay local — never commit it)"
say "  2. Sign in to OpenCode if you use it as the brain: opencode auth login"
say "  3. Start the app: ./scripts/phone-start.sh"
say "  4. Open http://localhost:3000 in this phone's browser"
[ "$fail" = "0" ] || warn "some required tools were missing above — fix those first"
