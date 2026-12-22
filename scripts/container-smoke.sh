#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
export APP_IMAGE="${1:-timesheet-app:smoke}"
export JWT_SECRET="$(openssl rand -hex 32)"
export POSTGRES_PASSWORD="$(openssl rand -hex 24)"
export APP_PORT=0 POSTGRES_PORT=0 MIGRATE_ON_START=true
export APP_NODE_ENV=production AUTH_MODE=oidc
export CORS_ORIGINS=https://allowed.example.com
export OIDC_ISSUER_URL=https://issuer.example.com OIDC_CLIENT_ID=smoke-client
export OIDC_CLIENT_SECRET="$(openssl rand -hex 24)"
export OIDC_REDIRECT_URI=https://allowed.example.com/api/auth/oidc/callback
compose=(docker compose -f "$repo_root/docker-compose.yml" -p "timesheet-smoke-$$")

cleanup() {
  local result=$?
  if (( result != 0 )); then
    "${compose[@]}" logs >&2 || true
  fi
  "${compose[@]}" down --volumes >/dev/null || true
}
trap cleanup EXIT

"${compose[@]}" up -d --build --wait --wait-timeout 90
base_url="http://$("${compose[@]}" port app 3001)"

for probe in healthz readyz; do
  health_code="$(curl -fsS --retry 15 --retry-all-errors --retry-delay 1 --retry-max-time 30 --max-time 5 \
    --output /dev/null --write-out '%{http_code}' "$base_url/$probe")"
  [[ "$health_code" == 200 ]]
  printf 'PASS GET /%s -> %s\n' "$probe" "$health_code"
done
headers="$(curl -fsS --max-time 5 -D - -o /dev/null -H 'Origin: https://allowed.example.com' "$base_url/healthz")"
printf '%s\n' "$headers" | rg -qi '^strict-transport-security: max-age=31536000; includeSubDomains'
printf '%s\n' "$headers" | rg -qi '^access-control-allow-origin: https://allowed\.example\.com'
headers="$(curl -fsS --max-time 5 -D - -o /dev/null -H 'Origin: https://denied.example.com' "$base_url/healthz")"
if printf '%s\n' "$headers" | rg -qi '^access-control-allow-origin:'; then exit 1; fi
printf 'PASS production HSTS and allowed/denied CORS origins\n'

index="$(curl -fsS --max-time 5 "$base_url/")"
[[ "$index" == *'<div id="root"></div>'* ]]
asset="$(printf '%s\n' "$index" | sed -n 's/.*<script[^>]*src="\(\/assets\/[^"]*\.js\)".*/\1/p')"
[[ -n "$asset" ]]
content_type="$(curl -fsS --max-time 5 --output /dev/null --write-out '%{content_type}' "$base_url$asset")"
[[ "$content_type" == *javascript* ]]
printf 'PASS GET / -> built SPA index and JavaScript asset\n'
