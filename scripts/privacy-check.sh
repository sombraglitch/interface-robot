#!/usr/bin/env bash
# Privacy guardrail: fail if tracked content contains credential-like
# strings or personal/device details. Personal details belong only in
# git-ignored AGENTS.local.md or .env (see AGENTS.md "Personal details"
# and AGENTS.local.md.example).
#
# Usage:
#   scripts/privacy-check.sh            scan tracked files (working tree)
#   scripts/privacy-check.sh --staged   scan staged additions only
#   scripts/privacy-check.sh --history  audit every commit reachable from
#                                       all refs (report; fails only on
#                                       credential-like patterns)
#
# Output is pattern + file + line only. Matched text is never printed.
# Add the token privacy-check:allow on a line to exempt that line.
# Install for every push with: git config core.hooksPath .githooks
#
# The owner name/city personal-detail patterns come from local config,
# never from this file: put PRIVACY_OWNER_NAME / PRIVACY_OWNER_CITY in
# the git-ignored .privacy-check.local.env at the repo root. Without it
# those two patterns are skipped (the public repo carries no names).

set -u
cd "$(git rev-parse --show-toplevel)" || exit 2

PRIVACY_OWNER_NAME=""
PRIVACY_OWNER_CITY=""
if [ -f .privacy-check.local.env ]; then
  # shellcheck disable=SC1091
  . ./.privacy-check.local.env
fi

# name|extended-regex (case-insensitive match)
PATTERNS=(
  "openai-key|sk-(proj-|svcacct-)?[A-Za-z0-9_-]{20,}"
  "github-token|(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}"
  "aws-access-key|AKIA[0-9A-Z]{16}"
  "private-key-block|BEGIN [A-Z ]*PRIVATE KEY"
  "jwt|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}"
  "slack-token|xox[baprs]-[A-Za-z0-9-]{10,}"
  "quoted-credential|(api[_-]?key|secret|password|token)[^=]*=[[:space:]]*[\"'][A-Za-z0-9_./+-]{12,}[\"']"
  "home-path|/home/[a-z][a-z0-9_-]*"
  "lan-ip|192\.168\.[0-9]{1,3}\.[0-9]{1,3}"
  "cgnat-ip|100\.(6[4-9]|[7-9][0-9]|1[0-1][0-9]|12[0-7])\.[0-9]{1,3}\.[0-9]{1,3}"
  "session-id|ses_[A-Za-z0-9]{8,}"
  "root-path|/root/[A-Za-z]"
  "email|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}"
  "key-fingerprint|SHA256:[A-Za-z0-9+/=]{10,}"
)
# Owner name/city patterns only when the ignored local config supplies
# them (a fresh clone without it simply cannot check for them).
if [ -n "$PRIVACY_OWNER_NAME" ]; then
  PATTERNS+=("owner-name|(^|[^A-Za-z])${PRIVACY_OWNER_NAME}([^A-Za-z]|$)")
fi
if [ -n "$PRIVACY_OWNER_CITY" ]; then
  PATTERNS+=("owner-city|(^|[^A-Za-z])${PRIVACY_OWNER_CITY}([^A-Za-z]|$)")
fi
CREDENTIAL_PATTERNS=" openai-key github-token aws-access-key private-key-block jwt slack-token quoted-credential "

# Legacy phone-setup files use the platform root path functionally;
# they are the only root-path exemption (main-branch files are not).
root_path_exempt() {
  case "$1" in
    scripts/phone-*|docs/queued-tasks.md|docs/endgame.md) return 0 ;;
    *) return 1 ;;
  esac
}

scan_tracked() {
  local fail=0 file entry name regex hits hit fpath lineno line
  while IFS= read -r file; do
    [ -f "$file" ] || continue
    for entry in "${PATTERNS[@]}"; do
      name="${entry%%|*}"; regex="${entry#*|}"
      hits="$(grep -nIH -E -i -- "$regex" -- "$file" 2>/dev/null | cut -d: -f1,2)"
      [ -n "$hits" ] || continue
      while IFS= read -r hit; do
        [ -n "$hit" ] || continue
        fpath="${hit%%:*}"; lineno="${hit##*:}"
        line="$(sed -n "${lineno}p" -- "$fpath" 2>/dev/null)"
        case "$line" in *"privacy-check:allow"*) continue ;; esac
        if [ "$name" = "root-path" ] && root_path_exempt "$fpath"; then
          continue
        fi
        echo "FAIL $name $fpath:$lineno"
        fail=1
      done <<< "$hits"
    done
  done < <(git ls-files)
  return $fail
}

scan_staged() {
  local fail=0 entry name regex line cur=""
  while IFS= read -r line; do
    case "$line" in
      '+++ b/'*) cur="${line#'+++ b/'}"; continue ;;
      '+'*)
        content="${line#+}"
        case "$content" in *"privacy-check:allow"*) continue ;; esac
        for entry in "${PATTERNS[@]}"; do
          name="${entry%%|*}"; regex="${entry#*|}"
          if [ "$name" = "root-path" ] && root_path_exempt "$cur"; then
            continue
          fi
          if printf '%s' "$content" | grep -qHE -i -- "$regex"; then
            echo "FAIL $name ${cur:-staged}:staged-line"
            fail=1
          fi
        done
        ;;
    esac
  done < <(git diff --cached -U0 --no-color)
  return $fail
}

scan_history() {
  local fail=0 entry name regex commit hits commits_with_hits file_hits
  echo "History audit (all refs). Personal-pattern residue in old commits"
  echo "is reported as INFO; credential-like patterns fail the audit."
  for entry in "${PATTERNS[@]}"; do
    name="${entry%%|*}"; regex="${entry#*|}"
    commits_with_hits=0; file_hits=0
    for commit in $(git rev-list --all); do
      hits="$(git grep -l -E -i -- "$regex" "$commit" 2>/dev/null | wc -l)"
      if [ "$hits" -gt 0 ]; then
        commits_with_hits=$((commits_with_hits + 1))
        file_hits=$((file_hits + hits))
      fi
    done
    case "$CREDENTIAL_PATTERNS" in
      *" $name "*)
        if [ "$commits_with_hits" -gt 0 ]; then
          echo "FAIL $name commits=$commits_with_hits file_hits=$file_hits"
          fail=1
        else
          echo "OK   $name commits=0"
        fi
        ;;
      *)
        echo "INFO $name commits=$commits_with_hits file_hits=$file_hits"
        ;;
    esac
  done
  return $fail
}

mode="${1:-tracked}"
case "$mode" in
  --staged) scan_staged ;;
  --history) scan_history ;;
  tracked)
    if scan_tracked; then
      echo "OK privacy-check: tracked files clean"
    else
      echo "privacy-check FAILED: tracked files contain flagged patterns" >&2
      exit 1
    fi
    ;;
  *) echo "usage: $0 [--staged|--history]" >&2; exit 2 ;;
esac
