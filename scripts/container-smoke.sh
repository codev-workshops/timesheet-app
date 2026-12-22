#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
image="${1:-timesheet-app:smoke}"
container=

cleanup() {
  local result=$?
  if [[ -n "$container" ]]; then
    if (( result != 0 )); then
      docker logs "$container" >&2 || true
    fi
    docker rm -f "$container" >/dev/null || true
  fi
}
trap cleanup EXIT

docker build --build-arg "VITE_API_URL=${VITE_API_URL:-}" \
  -f "$repo_root/docker/Dockerfile" -t "$image" "$repo_root"
export JWT_SECRET="$(openssl rand -hex 32)"
container="$(docker run -d -e JWT_SECRET -p '127.0.0.1::3001' "$image")"
base_url="http://$(docker port "$container" 3001/tcp)"

health_code="$(curl -fsS --retry 15 --retry-all-errors --retry-delay 1 --retry-max-time 30 --max-time 5 \
  --output /dev/null --write-out '%{http_code}' "$base_url/health")"
[[ "$health_code" == 200 ]]
printf 'PASS GET /health -> %s\n' "$health_code"

index="$(curl -fsS --max-time 5 "$base_url/")"
[[ "$index" == *'<div id="root"></div>'* ]]
asset="$(printf '%s\n' "$index" | sed -n 's/.*<script[^>]*src="\(\/assets\/[^"]*\.js\)".*/\1/p')"
[[ -n "$asset" ]]
content_type="$(curl -fsS --max-time 5 --output /dev/null --write-out '%{content_type}' "$base_url$asset")"
[[ "$content_type" == *javascript* ]]
printf 'PASS GET / -> built SPA index and JavaScript asset\n'
