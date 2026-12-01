#!/usr/bin/env bash
# T38: Compose harness smoke test (synthetic bundle only). Run from anywhere; needs Docker Compose v2.
set -euo pipefail
cd "$(dirname "$0")/.."

export ML_SERVICE_JWT_SECRET="${ML_SERVICE_JWT_SECRET:-$(python3 -c 'import secrets; print(secrets.token_hex(32))')}"
export TIMESHEET_ML_PSEUDONYM_KEY="${TIMESHEET_ML_PSEUDONYM_KEY:-timesheet-ml-synthetic-dev-key}"
compose() { docker compose -f compose.yml "$@"; }
probe() {
  compose exec -T backend node -e "fetch('http://ml-serving:8000/health').then(async r => { console.log(r.status, await r.text()); }).catch(e => { console.log('ERR', e.message); process.exit(1); })"
}
cleanup() { compose down -v --remove-orphans >/dev/null 2>&1 || true; rm -rf "${EMPTY_DIR:-}"; }
trap cleanup EXIT

# Image builds download native prebuilts (backend sqlite3); retry transient download failures.
for attempt in 1 2 3; do compose build && break; [ "$attempt" = 3 ] && exit 1; sleep 15; done
compose up -d --wait --wait-timeout 180 ml-serving
compose up -d backend
uid=$(compose exec -T ml-serving id -u)
echo "ml-serving uid=$uid"; [ "$uid" != "0" ]
ports=$(docker port "$(compose ps -q ml-serving)")
echo "published ml host ports: '${ports}'"; [ -z "$ports" ]
[ "$(compose exec -T ml-serving sh -c 'touch /app/models/x 2>&1 >/dev/null; echo $?')" != "0" ]
for _ in $(seq 1 30); do out=$(probe || true); [[ "$out" == 200* ]] && break; sleep 2; done
echo "backend -> ml-serving /health: $out"; [[ "$out" == 200* ]] && [[ "$out" == *'"status":"ok"'* ]]

EMPTY_DIR=$(mktemp -d)
chmod 755 "$EMPTY_DIR"
ML_MODEL_HOST_DIR="$EMPTY_DIR" compose up -d --force-recreate ml-serving
sleep 60
state=$(docker inspect -f '{{.State.Status}}' "$(compose ps -q ml-serving)")
echo "ml-serving state after 60s with empty mount: $state"; [ "$state" = "running" ]
out=$(probe)
echo "backend -> ml-serving /health (empty mount): $out"
[[ "$out" == 503* ]] && [[ "$out" == *'"reason":"model_missing"'* ]]
echo "T38 compose harness: PASS"
