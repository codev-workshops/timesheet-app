#!/usr/bin/env bash
# End-to-end health check for the timesheet-app backend API.
# Verifies Express liveness, auth middleware, SQLite read/write path,
# authenticated DB reads, and 404 routing.
#
# Usage: scripts/health-check.sh [options]
#   -v, --verbose   print request details and response body for each check
#   -h, --help      show this help
#
# Environment variables:
#   BASE_URL             backend base URL (default: http://localhost:3001)
#   HEALTH_CHECK_EMAIL   email used for login and authenticated checks
#                        (default: healthcheck@example.com)
#
# WARNING: POST /api/auth/login auto-creates a user row in the SQLite `users`
# table for HEALTH_CHECK_EMAIL if it does not already exist. Use a dedicated
# probe address so it is easy to identify in user audits.
set -euo pipefail

usage() { sed -n '2,/^set -euo/p' "$0" | sed -e '$d' -e 's/^# \{0,1\}//'; }

verbose=0
while [ $# -gt 0 ]; do
  case "$1" in
    -v|--verbose) verbose=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

if ! command -v curl >/dev/null 2>&1; then
  echo "Error: curl is required but not found in PATH." >&2
  exit 2
fi

BASE_URL="${BASE_URL:-http://localhost:3001}"
BASE_URL="${BASE_URL%/}"
HEALTH_CHECK_EMAIL="${HEALTH_CHECK_EMAIL:-healthcheck@example.com}"

# Reject characters that would break the JSON payload or HTTP header.
case "$HEALTH_CHECK_EMAIL" in
  *\"*|*\\*|*$'\n'*|*$'\r'*)
    echo "Error: HEALTH_CHECK_EMAIL contains invalid characters." >&2
    exit 2
    ;;
esac

tmp_body="$(mktemp)"
cleanup() { rm -f "$tmp_body"; }
trap cleanup EXIT

passed=0
failed=0
total=0

echo "Running timesheet-app health checks against ${BASE_URL}"
echo "Note: POST /api/auth/login will auto-create a user row for '${HEALTH_CHECK_EMAIL}' if not present."
echo ""

# run_check NAME METHOD PATH EXPECTED_CODES_REGEX BODY_CHECK [EXTRA_CURL_ARGS...]
run_check() {
  local name="$1"
  local method="$2"
  local path="$3"
  local expected_re="$4"
  local body_check="$5"
  shift 5

  total=$((total + 1))
  local url="${BASE_URL}${path}"
  : > "$tmp_body"

  local metrics curl_rc=0
  metrics="$(curl -sS --connect-timeout 5 --max-time 10 \
    -X "$method" \
    -o "$tmp_body" \
    -w '%{http_code} %{time_total}' \
    "$@" \
    "$url" 2>/dev/null)" || curl_rc=$?

  local http_code time_total latency_ms
  if [ "$curl_rc" -ne 0 ] || [ -z "$metrics" ]; then
    http_code="000"
    time_total="0"
  else
    read -r http_code time_total <<< "$metrics"
  fi
  latency_ms="$(awk -v t="${time_total:-0}" 'BEGIN { printf "%.1f", t * 1000 }')"

  local ok=1
  local reason=""

  if ! printf '%s' "$http_code" | grep -Eq "^(${expected_re})$"; then
    ok=0
    reason="expected HTTP ${expected_re}, got ${http_code}"
  elif [ -n "$body_check" ]; then
    if ! grep -Eq "$body_check" "$tmp_body"; then
      ok=0
      reason="response body did not match expected pattern"
    fi
  fi

  if [ "$ok" -eq 1 ]; then
    passed=$((passed + 1))
    printf '[PASS] %-42s HTTP %-3s  %7s ms\n' "$name" "$http_code" "$latency_ms"
  else
    failed=$((failed + 1))
    printf '[FAIL] %-42s HTTP %-3s  %7s ms  (%s)\n' "$name" "$http_code" "$latency_ms" "$reason"
  fi

  if [ "$verbose" -eq 1 ]; then
    printf '       -> %s %s\n' "$method" "$url"
    if [ -s "$tmp_body" ]; then
      printf '       <- %s\n' "$(tr '\n' ' ' < "$tmp_body" | cut -c1-300)"
    else
      printf '       <- <empty body>\n'
    fi
  fi
}

# 1. Express liveness (note: /health does not query SQLite)
run_check \
  "GET /health (status OK)" \
  "GET" "/health" "200" '"status"[[:space:]]*:[[:space:]]*"OK"'

# 2. Auth middleware & API routing without x-user-email header
run_check \
  "GET /api/clients (unauthenticated)" \
  "GET" "/api/clients" "401" ""

# 3. DB read/write path via login (201 on first user creation, 200 on subsequent calls)
run_check \
  "POST /api/auth/login (DB read/write)" \
  "POST" "/api/auth/login" "200|201" "" \
  -H "Content-Type: application/json" \
  -d "{\"email\":\"${HEALTH_CHECK_EMAIL}\"}"

# 4. Authenticated DB read
run_check \
  "GET /api/projects (authenticated DB read)" \
  "GET" "/api/projects" "200" "" \
  -H "x-user-email: ${HEALTH_CHECK_EMAIL}"

# 5. Unmatched route returns 404 (uses POST so Docker production SPA fallback does not return 200)
run_check \
  "POST /api/nonexistent-health-check (404)" \
  "POST" "/api/nonexistent-health-check" "404" ""

echo ""
echo "Summary: ${passed}/${total} checks passed, ${failed} failed."

if [ "$failed" -gt 0 ]; then
  exit 1
fi
exit 0
