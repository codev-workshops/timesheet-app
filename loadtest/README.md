# k6 Load & Stress Testing

Load, stress, spike, and soak tests for the Timesheet backend API using [k6](https://k6.io/), enforcing a **500ms p95 latency SLO** globally and per endpoint.

## Prerequisites

k6 is a standalone Go binary (not an npm dependency). Install it via your package manager:

- **macOS (Homebrew):**
  ```bash
  brew install k6
  ```
- **Ubuntu / Debian:**
  ```bash
  sudo gpg -k
  sudo gpg --no-default-keyring --keyring /usr/share/keyrings/k6-archive-keyring.gpg \
    --keyserver hkp://keyserver.ubuntu.com:80 --recv-keys C5AD17C747E3415A3642D57D77C6C491D6AC1D69
  echo "deb [signed-by=/usr/share/keyrings/k6-archive-keyring.gpg] https://dl.k6.io/deb stable main" \
    | sudo tee /etc/apt/sources.list.d/k6.list
  sudo apt-get update && sudo apt-get install k6
  ```
- **Linux binary tarball (no root required):**
  ```bash
  mkdir -p ~/.local/bin
  curl -fsSL https://github.com/grafana/k6/releases/download/v0.55.2/k6-v0.55.2-linux-amd64.tar.gz \
    | tar -xz --strip-components=1 -C ~/.local/bin k6-v0.55.2-linux-amd64/k6
  ```
- **Docker:**
  ```bash
  docker run --rm --network=host -v "$PWD/loadtest:/loadtest" grafana/k6 run -e PROFILE=smoke /loadtest/main.js
  ```

## Starting the Backend

The backend defaults to a rate limit of 100 requests per 15 minutes per IP (`express-rate-limit`). For load testing from localhost, disable or raise the rate limit when starting the server:

```bash
cd backend
DISABLE_RATE_LIMIT=true npm start
```

Or raise the cap explicitly:

```bash
cd backend
RATE_LIMIT_MAX=100000 npm start
```

Verify the server is ready:

```bash
curl http://localhost:3001/health
```

## Running Tests

### Via npm scripts (from `backend/`)

```bash
cd backend
npm run test:load:smoke   # 2 VUs, 30s sanity check
npm run test:load         # ramp to 20 VUs over 1m, hold 3m
npm run test:load:stress  # ramp 50 -> 100 -> 200 VUs
npm run test:load:spike   # sudden 0 -> 100 VU burst
npm run test:load:soak    # 16 VUs for 30m (override with SOAK_DURATION)
```

### Direct `k6 run` (from repo root)

```bash
# Select a profile (default: smoke)
k6 run -e PROFILE=smoke loadtest/main.js
k6 run -e PROFILE=load loadtest/main.js
k6 run -e PROFILE=stress loadtest/main.js
k6 run -e PROFILE=spike loadtest/main.js
k6 run -e PROFILE=soak -e SOAK_DURATION=15m loadtest/main.js

# Target a non-default backend URL or custom p95 SLO
k6 run -e PROFILE=load -e BASE_URL=http://localhost:3001 -e SLO_P95_MS=500 loadtest/main.js

# Run a single scenario standalone
k6 run loadtest/scenarios/auth.js
k6 run loadtest/scenarios/clients.js
k6 run loadtest/scenarios/work_entries.js
k6 run loadtest/scenarios/reports.js
```

## Structure

- `loadtest/main.js` — Single entry point using k6 `options.scenarios` and `-e PROFILE=` selection (`smoke`, `load`, `stress`, `spike`, `soak`).
- `loadtest/lib/common.js` — Shared `BASE_URL`, `login()`, `seedClient()`, `seedWorkEntries()`, custom `Trend` metrics, and `buildThresholds()`.
- `loadtest/scenarios/auth.js` — `POST /api/auth/login` and `GET /api/auth/me`.
- `loadtest/scenarios/clients.js` — Full CRUD: `POST`, `GET` (list), `GET /:id`, `PUT /:id`, `DELETE /:id` on `/api/clients`.
- `loadtest/scenarios/work_entries.js` — Seeds a client in `setup()`, then runs `POST`, `GET ?clientId=`, `GET /:id`, `PUT /:id`, `DELETE /:id` on `/api/work-entries`.
- `loadtest/scenarios/reports.js` — Seeds a client + work entries in `setup()`, then hits all 3 report routes:
  - `GET /api/reports/client/:clientId` (JSON)
  - `GET /api/reports/export/csv/:clientId` (CSV)
  - `GET /api/reports/export/pdf/:clientId` (PDF)

## Enforced SLO Thresholds

Every run fails with a non-zero exit code if any threshold is breached:

| Metric / Tag | Threshold |
|---|---|
| `http_req_duration` (global) | `p(95) < 500ms` |
| `http_req_failed` | `rate < 0.01` (< 1%) |
| `http_req_duration{endpoint:auth}` | `p(95) < 500ms` |
| `http_req_duration{endpoint:clients}` | `p(95) < 500ms` |
| `http_req_duration{endpoint:work_entries}` | `p(95) < 500ms` |
| `http_req_duration{endpoint:reports}` | `p(95) < 500ms` |
| `http_req_duration{endpoint:reports,report_type:json}` | `p(95) < 500ms` |
| `http_req_duration{endpoint:reports,report_type:csv}` | `p(95) < 500ms` |
| `http_req_duration{endpoint:reports,report_type:pdf}` | `p(95) < 500ms` |
