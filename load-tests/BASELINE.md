# Baseline results

Measured on 2026-12-05 against `main` at `b343db4` (plus the rate-limit env vars from this change), with `k6 run suite.js`.

## Verdict

All thresholds pass with large headroom at both the `load` (25 VUs) and `stress` (50 VUs) profiles:
overall p95 is about 7 ms against the 500 ms target and no request failed. PDF export is the slowest
endpoint (p95 about 20 ms, 12 ms under stress), but still well inside the target. At 1–3 s of think time
these profiles do not saturate the backend; this is a baseline to detect regressions against, not a
capacity limit.

## Environment

| Item | Value |
| --- | --- |
| Host | Devin Linux VM, 8 vCPU Intel Xeon, 31 GB RAM; k6 and backend on the same host (loopback, no network latency) |
| Backend | Node.js 20.20.2, `node src/server.js`, in-memory SQLite, morgan logging to a file |
| Rate limits | `RATE_LIMIT_MAX=1000000 LOGIN_RATE_LIMIT_MAX=1000000` |
| k6 | v1.4.2 |
| Seed data | 10 report users × 60 work entries on one report client |
| State | Backend restarted before each run |

## `load` profile — 1 m ramp-up to 25 VUs, 3 m sustained, 1 m ramp-down

| Metric | Value |
| --- | --- |
| Requests (test phase) | 5388 |
| Throughput (all requests, incl. setup) | 19.53 req/s |
| Peak VUs | 25 |
| Iterations | 1056 |
| p50 / p90 / p95 / p99 latency | 1.14 / 2.14 / 7.43 / 13.87 ms |
| Max latency | 103.16 ms |
| Error rate | 0.000% |
| Checks passed | 100.000% |

| Endpoint | Requests | p50 (ms) | p90 (ms) | p95 (ms) | p99 (ms) | Max (ms) | Errors | Thresholds |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `DELETE /api/clients/:id` | 300 | 1.02 | 1.69 | 2.32 | 8.37 | 24.38 | 0.00% | pass |
| `DELETE /api/work-entries/:id` | 405 | 0.78 | 1.08 | 1.34 | 12.47 | 24.49 | 0.00% | pass |
| `GET /api/auth/me` | 298 | 1.06 | 1.55 | 1.86 | 13.17 | 18.18 | 0.00% | pass |
| `GET /api/auth/me (no header)` | 298 | 0.40 | 0.55 | 0.69 | 8.52 | 21.23 | 0.00% | pass |
| `GET /api/clients` | 150 | 1.19 | 1.67 | 2.25 | 7.57 | 17.10 | 0.00% | pass |
| `GET /api/clients/:id` | 150 | 1.12 | 1.61 | 2.12 | 8.85 | 11.75 | 0.00% | pass |
| `GET /api/reports/client/:clientId` | 203 | 1.61 | 2.21 | 2.65 | 6.35 | 16.92 | 0.00% | pass |
| `GET /api/reports/export/csv/:clientId` | 203 | 1.75 | 2.37 | 3.35 | 8.96 | 22.84 | 0.00% | pass |
| `GET /api/reports/export/pdf/:clientId` | 203 | 8.03 | 12.94 | 19.63 | 38.71 | 49.28 | 0.00% | pass |
| `GET /api/work-entries` | 810 | 1.07 | 1.68 | 2.22 | 13.53 | 44.85 | 0.00% | pass |
| `GET /api/work-entries/:id` | 405 | 0.68 | 1.01 | 1.43 | 8.88 | 30.67 | 0.00% | pass |
| `POST /api/auth/login` | 298 | 1.20 | 1.85 | 2.84 | 9.11 | 17.70 | 0.00% | pass |
| `POST /api/clients` | 150 | 1.49 | 2.17 | 3.28 | 13.18 | 23.59 | 0.00% | pass |
| `POST /api/clients/:id/restore` | 150 | 0.94 | 1.15 | 1.36 | 5.93 | 25.83 | 0.00% | pass |
| `POST /api/work-entries` | 405 | 1.65 | 2.51 | 4.60 | 12.27 | 103.16 | 0.00% | pass |
| `POST /api/work-entries/:id/duplicate` | 405 | 1.72 | 2.13 | 2.56 | 11.00 | 41.81 | 0.00% | pass |
| `PUT /api/clients/:id` | 150 | 1.04 | 1.36 | 1.61 | 3.20 | 12.88 | 0.00% | pass |
| `PUT /api/work-entries/:id` | 405 | 1.04 | 1.43 | 1.87 | 10.30 | 27.66 | 0.00% | pass |

## `stress` profile — 2 m ramp-up to 50 VUs, 5 m sustained, 1 m ramp-down

| Metric | Value |
| --- | --- |
| Requests (test phase) | 17411 |
| Throughput (all requests, incl. setup) | 36.92 req/s |
| Peak VUs | 50 |
| Iterations | 3409 |
| p50 / p90 / p95 / p99 latency | 1.05 / 1.96 / 6.96 / 10.64 ms |
| Max latency | 67.44 ms |
| Error rate | 0.000% |
| Checks passed | 100.000% |

| Endpoint | Requests | p50 (ms) | p90 (ms) | p95 (ms) | p99 (ms) | Max (ms) | Errors | Thresholds |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| `DELETE /api/clients/:id` | 970 | 0.90 | 1.51 | 1.85 | 6.58 | 35.02 | 0.00% | pass |
| `DELETE /api/work-entries/:id` | 1311 | 0.73 | 1.08 | 1.42 | 6.43 | 27.39 | 0.00% | pass |
| `GET /api/auth/me` | 964 | 0.91 | 1.35 | 1.70 | 7.98 | 32.55 | 0.00% | pass |
| `GET /api/auth/me (no header)` | 964 | 0.37 | 0.49 | 0.58 | 1.96 | 18.39 | 0.00% | pass |
| `GET /api/clients` | 485 | 0.96 | 1.54 | 2.87 | 7.79 | 19.82 | 0.00% | pass |
| `GET /api/clients/:id` | 485 | 0.98 | 1.53 | 2.30 | 9.41 | 24.84 | 0.00% | pass |
| `GET /api/reports/client/:clientId` | 649 | 1.41 | 2.20 | 2.88 | 11.90 | 49.15 | 0.00% | pass |
| `GET /api/reports/export/csv/:clientId` | 649 | 1.45 | 2.10 | 2.70 | 11.18 | 35.37 | 0.00% | pass |
| `GET /api/reports/export/pdf/:clientId` | 649 | 7.81 | 9.87 | 12.08 | 29.59 | 67.44 | 0.00% | pass |
| `GET /api/work-entries` | 2622 | 1.13 | 1.66 | 1.97 | 7.18 | 41.35 | 0.00% | pass |
| `GET /api/work-entries/:id` | 1311 | 0.65 | 0.91 | 1.11 | 4.49 | 32.01 | 0.00% | pass |
| `POST /api/auth/login` | 964 | 0.95 | 1.46 | 2.35 | 9.21 | 26.27 | 0.00% | pass |
| `POST /api/clients` | 485 | 1.22 | 1.78 | 2.52 | 11.83 | 33.90 | 0.00% | pass |
| `POST /api/clients/:id/restore` | 485 | 0.90 | 1.30 | 1.81 | 5.05 | 38.61 | 0.00% | pass |
| `POST /api/work-entries` | 1311 | 1.39 | 2.15 | 3.61 | 13.86 | 38.32 | 0.00% | pass |
| `POST /api/work-entries/:id/duplicate` | 1311 | 1.45 | 2.30 | 3.55 | 15.29 | 45.93 | 0.00% | pass |
| `PUT /api/clients/:id` | 485 | 0.98 | 1.43 | 1.80 | 8.37 | 20.53 | 0.00% | pass |
| `PUT /api/work-entries/:id` | 1311 | 0.97 | 1.36 | 1.90 | 8.64 | 28.45 | 0.00% | pass |

## Findings

- **Default rate limits block any load test.** The global limiter allows 100 requests per IP per 15 minutes
  and login 20. One user doing a normal session hits that within minutes, and a load test from one machine
  within seconds (every request after that is a 429). This change makes the limits configurable through
  `RATE_LIMIT_MAX` and `LOGIN_RATE_LIMIT_MAX`; defaults are unchanged.
- **Race in lazy user provisioning (500s).** The first parallel requests for a new email both run the auth
  middleware's `SELECT` then `INSERT INTO users` (`backend/src/middleware/auth.js`), and the loser fails with
  `SQLITE_CONSTRAINT: UNIQUE constraint failed: users.email` and returns 500 `Failed to create user`. Seen
  when seeding work entries with `http.batch`; `POST /api/auth/login` has the same pattern. A browser
  that fires several API calls on first visit can hit it. `INSERT OR IGNORE` would fix it; not changed here.
  The seed step logs each user in first to avoid it.
- **PDF export costs most.** It is about 5–8× slower than the JSON report and CSV export for the same 60
  entries and is the first endpoint to watch as data per user grows.
- **Caveats.** Loopback numbers exclude network latency, TLS and a reverse proxy. The in-memory database
  grows during a run (each work-entry iteration keeps one entry), so longer runs read larger lists.

## Re-running

Restart the backend with the rate limits raised, then run `k6 run suite.js` (and `-e PROFILE=stress`)
from `load-tests/`. Each run writes `results/suite-<profile>.md` in the table format above; compare it
with this file.
