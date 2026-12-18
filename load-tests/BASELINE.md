# Load Test Baseline Results

Recorded baseline for `timesheet-app` backend (`load-tests/full-suite.js`).

## Test Environment & Configuration

- **Date:** 2026-12-18
- **Tool:** `k6 v2.4.0` (local execution against `http://localhost:3001`)
- **Backend:** Node.js + Express + SQLite (`:memory:`), started with `RATE_LIMIT_MAX=100000`
- **Profile (`LOAD_PROFILE=load`):**
  - Ramp-up: `20s` -> `20` VUs
  - Sustained load: `40s` at `20` VUs
  - Ramp-down: `15s` -> `0` VUs
  - Total duration: `~75s`

## Summary Metrics

| Metric | Measured Value | Threshold | Status |
| :--- | :--- | :--- | :--- |
| Total HTTP Requests | `14,266` (`188.50 req/s`) | — | — |
| Completed User Journeys | `1,019` (`13.46 iter/s`) | — | — |
| Overall `http_req_duration` (avg) | `3.00 ms` | — | — |
| Overall `http_req_duration` (p50) | `1.56 ms` | — | — |
| Overall `http_req_duration` (p90) | `5.41 ms` | — | — |
| Overall `http_req_duration` (p95) | `9.51 ms` | `< 500 ms` | PASS |
| Overall `http_req_duration` (max) | `121.00 ms` | — | — |
| Error Rate (`http_req_failed`) | `0.00%` (`0 / 14,266`) | `< 1%` | PASS |
| Checks Passed | `100.00%` (`28,532 / 28,532`) | `> 99%` | PASS |

## Per-Flow Latency Breakdown

| Flow | Endpoints | Avg | p50 | p90 | p95 | Max | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Authentication | `POST /api/auth/login`, `GET /api/auth/me` | `1.95 ms` | `1.03 ms` | `2.69 ms` | `6.66 ms` | `68.08 ms` | PASS |
| Client CRUD | `POST/GET/PUT/DELETE /api/clients` | `2.52 ms` | `1.33 ms` | `3.81 ms` | `8.09 ms` | `101.49 ms` | PASS |
| Work Entries | `POST/GET /api/work-entries` | `3.02 ms` | `1.65 ms` | `5.26 ms` | `9.45 ms` | `100.37 ms` | PASS |
| Report (JSON) | `GET /api/reports/client/:id` | `3.16 ms` | `1.74 ms` | `5.16 ms` | `9.60 ms` | `73.32 ms` | PASS |
| Report (CSV Export) | `GET /api/reports/export/csv/:id` | `4.40 ms` | `2.56 ms` | `6.91 ms` | `13.05 ms` | `121.00 ms` | PASS |
| Report (PDF Export) | `GET /api/reports/export/pdf/:id` | `5.85 ms` | `4.02 ms` | `10.28 ms` | `15.69 ms` | `60.04 ms` | PASS |

## Key Observations & Bottleneck Notes

1. **Report exports are the slowest endpoints (2x-3x CRUD latency):**
   - `GET /api/reports/export/pdf/:id` has the highest p95 (`15.69 ms`) because `pdfkit` renders PDFs synchronously on Node's single-threaded event loop. Under larger entry counts per client, PDF generation will be the first CPU bottleneck.
   - `GET /api/reports/export/csv/:id` had the highest single-request spike (`121.00 ms` max) because it writes a temporary file to `backend/temp/`, streams it via `res.download()`, and deletes it via `fs.unlink()`. Streaming CSV directly in memory would remove disk I/O contention.
2. **Default rate limiting (`100 req / 15 min` per IP):**
   - `backend/src/server.js` defaults to `RATE_LIMIT_MAX=100`, which rejects local load tests with HTTP `429` after the first 100 requests unless overridden via `RATE_LIMIT_MAX`.
3. **In-memory SQLite caveat:**
   - The backend uses `:memory:` SQLite, so baseline latencies reflect RAM-speed queries with small table sizes. Re-run this suite and update the baseline if switching to disk-backed SQLite or PostgreSQL with production-scale row counts.
