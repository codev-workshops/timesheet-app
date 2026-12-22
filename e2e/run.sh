#!/usr/bin/env bash
set -euo pipefail

if [[ -z "${E2E_BASE_URL:-}" && -z "${E2E_DATABASE_URL:-}" ]]; then
  repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
  export JWT_SECRET="$(openssl rand -hex 32)"
  export POSTGRES_PASSWORD="$(openssl rand -hex 24)"
  export POSTGRES_PORT=0
  compose=(docker compose -f "$repo_root/docker-compose.yml" -p "timesheet-e2e-$$")
  trap '"${compose[@]}" down --volumes >/dev/null || true' EXIT
  "${compose[@]}" up -d --wait --wait-timeout 60 postgres
  export E2E_DATABASE_URL="postgres://timesheet:$POSTGRES_PASSWORD@$("${compose[@]}" port postgres 5432)/timesheet"
fi

if [[ -n "${E2E_AUTH_MODE:-}" || -n "${E2E_BASE_URL:-}" ]]; then
  npx playwright test "$@"
else
  E2E_AUTH_MODE=dev npx playwright test "$@"
  E2E_AUTH_MODE=oidc npx playwright test "$@"
fi
