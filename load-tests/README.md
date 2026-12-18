# k6 Load Test Suite (`timesheet-app`)

Modular [k6](https://k6.io/) load tests covering the critical `timesheet-app` backend API flows:

| Script | Coverage |
| :--- | :--- |
| `load-tests/full-suite.js` | End-to-end user journey: Auth -> Client CRUD -> Work Entries -> JSON/CSV/PDF Reports -> Cleanup |
| `load-tests/scenarios/auth.js` | `POST /api/auth/login`, `GET /api/auth/me` |
| `load-tests/scenarios/clients.js` | `POST /api/clients`, `GET /api/clients`, `GET /api/clients/:id`, `PUT /api/clients/:id`, `DELETE /api/clients/:id` |
| `load-tests/scenarios/work-entries.js` | `POST /api/work-entries`, `GET /api/work-entries?clientId=:id` |
| `load-tests/scenarios/reports.js` | `GET /api/reports/client/:id`, `GET /api/reports/export/csv/:id`, `GET /api/reports/export/pdf/:id` |

## Prerequisites

- [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/) installed (`k6 version`)
- `timesheet-app` backend running locally

## Quick Start

1. Start the backend with a higher rate limit (the default `express-rate-limit` is `100` requests / 15 min per IP):

```bash
cd backend
RATE_LIMIT_MAX=100000 PORT=3001 node src/server.js
```

2. Run the full load test suite (default `load` profile: 20s ramp-up -> 40s sustained at 20 VUs -> 15s ramp-down):

```bash
k6 run load-tests/full-suite.js
```

## Load Profiles

Select a profile with `LOAD_PROFILE`:

| Profile | Stages | Purpose |
| :--- | :--- | :--- |
| `smoke` | 5s -> 2 VUs, 10s sustain, 5s -> 0 | Fast sanity check (~20s) |
| `load` *(default)* | 20s -> 20 VUs, 40s sustain, 15s -> 0 | Normal peak baseline (~75s) |
| `stress` | 15s -> 25, 20s -> 50, 20s -> 100, 20s sustain, 15s -> 0 | Push toward saturation (~90s) |

Examples:

```bash
# Quick smoke check
LOAD_PROFILE=smoke k6 run load-tests/full-suite.js

# Run a single scenario
LOAD_PROFILE=load k6 run load-tests/scenarios/reports.js

# Target a non-default URL
BASE_URL=http://localhost:3001 LOAD_PROFILE=stress k6 run load-tests/full-suite.js
```

## Thresholds

All scripts enforce:
- `http_req_duration`: `p(95) < 500ms`
- `http_req_failed`: `rate < 1%` (`< 0.01`)
- `checks`: `rate > 99%` (`> 0.99`)
- Per-flow custom latency trends: `p(95) < 500ms`

See [`BASELINE.md`](./BASELINE.md) for the recorded baseline metrics.
