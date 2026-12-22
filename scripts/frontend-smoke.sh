#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
image="${1:-timesheet-frontend:smoke}"
container=
cleanup() {
  local result=$?
  if [[ -n "$container" ]]; then
    if (( result != 0 )); then docker logs "$container" >&2 || true; fi
    docker rm -f "$container" >/dev/null || true
  fi
}
trap cleanup EXIT

docker build --build-arg "VITE_API_URL=${VITE_API_URL:-}" -f "$repo_root/frontend/Dockerfile" -t "$image" "$repo_root"
container="$(docker run -d -p '127.0.0.1::8080' "$image")"
base_url="http://$(docker port "$container" 8080/tcp)"
http=(curl -fsS --retry 10 --retry-all-errors --retry-delay 1 --max-time 3)
for probe in healthz readyz; do
  [[ "$("${http[@]}" -o /dev/null -w '%{http_code}' "$base_url/$probe")" == 200 ]]
  printf 'PASS GET /%s -> 200\n' "$probe"
done
home="$("${http[@]}" "$base_url/")"
[[ "$home" == *'<div id="root"></div>'* ]]
[[ "$("${http[@]}" "$base_url/dashboard")" == "$home" ]]
asset="$(printf '%s\n' "$home" | sed -n 's/.*src="\([^"]*\.js\)".*/\1/p')"
[[ -n "$asset" ]]
"${http[@]}" "$base_url$asset" >/dev/null
printf 'PASS GET /, /dashboard (SPA fallback), and %s\n' "$asset"
