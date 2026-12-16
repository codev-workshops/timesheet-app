#!/usr/bin/env bash
# Shared secret scanner for git pre-commit, Devin PreToolUse hooks, and /secret-scan.
#
# Usage:
#   ./scripts/scan-secrets.sh            Scan staged changes (git diff --cached)
#   ./scripts/scan-secrets.sh --all      Scan full working tree
#   ./scripts/scan-secrets.sh <path>...  Scan specific files or directories
#
# Exits 0 when clean, non-zero with "file:line — matched pattern" report on findings.

set -euo pipefail

MODE="staged"
PATHS=()

usage() {
  cat <<'EOF'
Usage: scan-secrets.sh [--all | <path>...]

  (no args)   Scan staged git changes (git diff --cached)
  --all       Scan the full working tree
  <path>...   Scan specific files or directories
  -h, --help  Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --all)
      MODE="all"
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    --)
      shift
      while [[ $# -gt 0 ]]; do
        PATHS+=("$1")
        shift
      done
      MODE="paths"
      ;;
    -*)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
    *)
      MODE="paths"
      PATHS+=("$1")
      shift
      ;;
  esac
done

# Prefer gitleaks when installed (unless disabled via SECRET_SCAN_NO_GITLEAKS=1).
if [[ -z "${SECRET_SCAN_NO_GITLEAKS:-}" ]] && command -v gitleaks >/dev/null 2>&1; then
  if [[ "$MODE" == "staged" ]]; then
    exec gitleaks protect --staged --no-banner --redact
  elif [[ "$MODE" == "all" ]]; then
    exec gitleaks detect --no-git --source . --no-banner --redact
  else
    status=0
    for target in "${PATHS[@]}"; do
      if ! gitleaks detect --no-git --source "$target" --no-banner --redact; then
        status=1
      fi
    done
    exit "$status"
  fi
fi

# Built-in fallback scanner (Python 3 stdlib; falls back to POSIX grep if python3 is unavailable).
if command -v python3 >/dev/null 2>&1; then
  python3 - "$MODE" "${PATHS[@]}" <<'PYEOF'
import math
import os
import re
import subprocess
import sys

mode = sys.argv[1]
paths = sys.argv[2:]

SKIP_DIRS = {".git", "node_modules", "dist", "build", "coverage", ".next", "__pycache__"}
SKIP_FILES = {"scripts/scan-secrets.sh", "package-lock.json", "yarn.lock", "pnpm-lock.yaml"}

PATTERNS = [
    ("AWS Access Key ID (AKIA[0-9A-Z]{16})", re.compile(r"AKIA[0-9A-Z]{16}")),
    ("Slack Bot Token (xoxb-)", re.compile(r"xoxb-")),
    ("GitHub Personal Access Token (ghp_)", re.compile(r"ghp_")),
    ("Stripe Live Secret Key (sk_live_)", re.compile(r"sk_live_")),
    ("SendGrid API Key (SG.)", re.compile(r"SG\.")),
    (
        "PostgreSQL Credentials URI (postgres://user:pass@)",
        re.compile(r"postgres(?:ql)?://[^:\s'\"`]+:[^@\s'\"`]+@"),
    ),
    (
        "Hardcoded JWT_SECRET",
        re.compile(r"JWT_SECRET\s*=\s*['\"][^'\"]+"),
    ),
    (
        "Private Key Block",
        re.compile(r"-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----"),
    ),
]

ASSIGN_QUOTED_RE = re.compile(
    r"(?i)\b(?:[a-z0-9_]*?(?:secret|password|api[_-]?key|token))\b\s*[:=]\s*['\"]([^'\"]{16,})['\"]"
)
ASSIGN_UNQUOTED_RE = re.compile(
    r"(?i)\b(?:[a-z0-9_]*?(?:secret|password|api[_-]?key|token))\b\s*[:=]\s*([A-Za-z0-9+/=._-]{16,})(?:\s|$|[,;])"
)

PLACEHOLDER_SUBSTRINGS = (
    "example",
    "changeme",
    "change-this",
    "change_this",
    "placeholder",
    "dummy",
    "your-",
    "your_",
    "replace",
    "xxxx",
    "process.env",
    "${",
    "<your",
    "todo",
    "fake-placeholder",
)


def shannon_entropy(value: str) -> float:
    if not value:
        return 0.0
    counts = {}
    for ch in value:
        counts[ch] = counts.get(ch, 0) + 1
    length = len(value)
    return -sum((c / length) * math.log2(c / length) for c in counts.values())


def is_high_entropy_secret(raw_value: str) -> bool:
    lowered = raw_value.lower()
    if any(p in lowered for p in PLACEHOLDER_SUBSTRINGS):
        return False

    # Allow at most one space (e.g. obfuscated string literal with .replace(' ', ''))
    parts = raw_value.split()
    if len(parts) > 2:
        return False
    candidate = max(parts, key=len) if parts else ""
    if len(candidate) < 16:
        return False

    # Skip URLs, file paths, or pure-lowercase hyphenated words
    if candidate.startswith(("http://", "https://", "/", "./", "../")):
        return False

    classes = sum(
        [
            any(c.islower() for c in candidate),
            any(c.isupper() for c in candidate),
            any(c.isdigit() for c in candidate),
            any(c in "+/=_-" for c in candidate),
        ]
    )
    is_hex = len(candidate) >= 32 and all(c in "0123456789abcdefABCDEF" for c in candidate)
    if not is_hex and classes < 2:
        return False

    return shannon_entropy(candidate) >= 3.8


def normalize_path(path: str) -> str:
    rel = os.path.relpath(path, ".")
    if rel.startswith(".."):
        return path
    return rel.replace(os.sep, "/")


def should_skip_file(path: str) -> bool:
    norm = normalize_path(path)
    if norm in SKIP_FILES:
        return True
    parts = norm.split("/")
    if any(p in SKIP_DIRS for p in parts):
        return True
    return False


def is_binary_bytes(sample: bytes) -> bool:
    return b"\x00" in sample


def scan_line(filepath: str, line_no: int, line: str, findings: list):
    if "secret-scan:ignore" in line:
        return

    matched_specific = False
    for label, regex in PATTERNS:
        if regex.search(line):
            findings.append((filepath, line_no, label))
            matched_specific = True

    if not matched_specific:
        for regex in (ASSIGN_QUOTED_RE, ASSIGN_UNQUOTED_RE):
            for m in regex.finditer(line):
                val = m.group(1)
                if is_high_entropy_secret(val):
                    findings.append(
                        (
                            filepath,
                            line_no,
                            "High-entropy string assigned to secret/password/apiKey/token",
                        )
                    )
                    return


def scan_file(filepath: str, findings: list):
    if should_skip_file(filepath) or not os.path.isfile(filepath):
        return
    try:
        with open(filepath, "rb") as fh:
            sample = fh.read(8192)
            if is_binary_bytes(sample):
                return
        with open(filepath, "r", encoding="utf-8", errors="ignore") as fh:
            norm = normalize_path(filepath)
            for idx, line in enumerate(fh, start=1):
                scan_line(norm, idx, line.rstrip("\r\n"), findings)
    except OSError:
        return


def scan_staged(findings: list):
    res = subprocess.run(
        ["git", "diff", "--cached", "--unified=0", "--diff-filter=ACM", "--no-color"],
        capture_output=True,
        text=True,
        errors="replace",
        check=False,
    )
    if res.returncode != 0:
        sys.stderr.write(res.stderr or "Failed to run git diff --cached\n")
        sys.exit(res.returncode)

    current_file = None
    current_line = 0
    hunk_re = re.compile(r"^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@")

    for raw_line in res.stdout.splitlines():
        if raw_line.startswith("+++ b/"):
            current_file = raw_line[6:]
            continue
        if raw_line.startswith("+++ /dev/null"):
            current_file = None
            continue
        if raw_line.startswith("@@ "):
            m = hunk_re.match(raw_line)
            if m:
                current_line = int(m.group(1))
            continue
        if current_file is None or should_skip_file(current_file):
            continue
        if raw_line.startswith("+") and not raw_line.startswith("+++"):
            scan_line(current_file, current_line, raw_line[1:], findings)
            current_line += 1


def scan_all(findings: list):
    # Scan all tracked and non-ignored untracked files if inside a git repo; otherwise walk "."
    res = subprocess.run(
        ["git", "ls-files", "--cached", "--others", "--exclude-standard"],
        capture_output=True,
        text=True,
        check=False,
    )
    if res.returncode == 0:
        for relpath in res.stdout.splitlines():
            if relpath and os.path.isfile(relpath):
                scan_file(relpath, findings)
    else:
        for root, dirs, files in os.walk("."):
            dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
            for name in sorted(files):
                scan_file(os.path.join(root, name), findings)


def scan_paths(target_paths: list, findings: list):
    for target in target_paths:
        if os.path.isfile(target):
            scan_file(target, findings)
        elif os.path.isdir(target):
            for root, dirs, files in os.walk(target):
                dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
                for name in sorted(files):
                    scan_file(os.path.join(root, name), findings)
        else:
            sys.stderr.write(f"Warning: path not found: {target}\n")


findings = []
if mode == "staged":
    scan_staged(findings)
elif mode == "all":
    scan_all(findings)
else:
    scan_paths(paths, findings)

if findings:
    seen = set()
    sys.stderr.write("Secret scan failed — potential credentials detected:\n")
    for filepath, line_no, label in findings:
        key = (filepath, line_no, label)
        if key in seen:
            continue
        seen.add(key)
        sys.stderr.write(f"{filepath}:{line_no} — {label}\n")
    sys.exit(1)

sys.exit(0)
PYEOF
  exit $?
fi

# Minimal POSIX grep fallback when neither gitleaks nor python3 is installed.
PATTERN='AKIA[0-9A-Z]{16}|xoxb-|ghp_|sk_live_|SG\.|postgres(ql)?://[^:]+:[^@]+@|JWT_SECRET[[:space:]]*=[[:space:]]*['"'"'"][^'"'"'"]+|-----BEGIN ([A-Z0-9 ]+ )?PRIVATE KEY-----'

if [[ "$MODE" == "staged" ]]; then
  matches=$(git diff --cached --unified=0 --diff-filter=ACM -- . ':(exclude)scripts/scan-secrets.sh' \
    | grep -E '^\+[^+]' | grep -nE "$PATTERN" || true)
  if [[ -n "$matches" ]]; then
    echo "Secret scan failed — potential credentials detected in staged changes:" >&2
    printf '%s\n' "$matches" >&2
    exit 1
  fi
  exit 0
elif [[ "$MODE" == "all" ]]; then
  matches=$(grep -rnE --exclude-dir=.git --exclude-dir=node_modules --exclude-dir=dist --exclude=scan-secrets.sh "$PATTERN" . || true)
else
  matches=$(grep -rnE --exclude-dir=.git --exclude-dir=node_modules --exclude-dir=dist --exclude=scan-secrets.sh "$PATTERN" "${PATHS[@]}" || true)
fi

if [[ -n "$matches" ]]; then
  echo "Secret scan failed — potential credentials detected:" >&2
  printf '%s\n' "$matches" >&2
  exit 1
fi

exit 0
