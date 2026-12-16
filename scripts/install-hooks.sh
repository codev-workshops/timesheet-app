#!/usr/bin/env bash
# Installs the repository git pre-commit hook for secret scanning.

set -euo pipefail

if ! REPO_ROOT=$(git rev-parse --show-toplevel 2>/dev/null); then
  echo "Not inside a git repository; skipping hook installation." >&2
  exit 0
fi

HOOKS_DIR=$(git rev-parse --git-path hooks)
SCANNER="$REPO_ROOT/scripts/scan-secrets.sh"

if [[ ! -f "$SCANNER" ]]; then
  echo "Error: secret scanner not found at $SCANNER" >&2
  exit 1
fi

chmod +x "$SCANNER"
mkdir -p "$HOOKS_DIR"

TARGET="$HOOKS_DIR/pre-commit"

if [[ "$HOOKS_DIR" == ".git/hooks" || "$HOOKS_DIR" == "$REPO_ROOT/.git/hooks" ]]; then
  ln -sf "../../scripts/scan-secrets.sh" "$TARGET"
else
  ln -sf "$SCANNER" "$TARGET"
fi

echo "Installed git pre-commit hook -> $TARGET"
