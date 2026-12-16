#!/usr/bin/env bash
# PreToolUse hook: scans for hardcoded secrets before git commit / git add commands.
# Receives the event as JSON on stdin; a non-zero exit blocks the action.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCANNER="$SCRIPT_DIR/scan-secrets.sh"

input=$(cat)
command=$(printf '%s' "$input" | jq -r '.tool_input.command // empty')

if ! printf '%s' "$command" | grep -qE '(^|[;&|[:space:]])git([[:space:]]+-[A-Za-z][^[:space:]]*([[:space:]]+[^[:space:]]+)?)*[[:space:]]+(commit|add)([[:space:]]|$|;|&|\|)'; then
  exit 0
fi

if [[ ! -x "$SCANNER" ]]; then
  echo "Blocked by policy hook: secret scanner not found or not executable at $SCANNER." >&2
  exit 1
fi

# 1. Always scan currently staged changes.
if ! "$SCANNER"; then
  echo "Blocked by policy hook: potential secrets detected in staged changes." >&2
  exit 1
fi

# 2. When `git add` or `git commit -a/--all` is about to run, also scan modified/untracked
#    working-tree files so chained commands like `git add file && git commit` are caught.
if printf '%s' "$command" | grep -qE 'git[[:space:]]+([^;&|]*[[:space:]])?(add\b|commit[[:space:]][^;&|]*(-[a-zA-Z]*a|--all))'; then
  candidates=()
  while IFS= read -r file; do
    [[ -n "$file" && -f "$file" ]] && candidates+=("$file")
  done < <(git status --porcelain --untracked-files=all 2>/dev/null | sed -E 's/^...//; s/.* -> //')

  if [[ ${#candidates[@]} -gt 0 ]]; then
    if ! "$SCANNER" "${candidates[@]}"; then
      echo "Blocked by policy hook: potential secrets detected in files being staged/committed." >&2
      exit 1
    fi
  fi
fi

exit 0
