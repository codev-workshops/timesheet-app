# Projects API Load Tests (k6)

Load test profiles for the `/api/projects` endpoints using [k6](https://k6.io/).

## Prerequisites

- [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/) installed locally
- Backend server running (default `http://localhost:3001`)

### Rate Limiting Note

`backend/src/server.js` enforces a global rate limit of **100 requests per 15 minutes per IP** by default. Running any of these load test profiles against a default instance will hit HTTP `429 Too Many Requests`.

Start the backend against a local or test instance with `RATE_LIMIT_MAX` raised or disabled (`0` disables rate limiting):

```bash
cd backend
RATE_LIMIT_MAX=0 npm start
# or raise the ceiling:
RATE_LIMIT_MAX=100000 npm start
```

## Running the Profiles

All scripts read `BASE_URL` (default `http://localhost:3001`) and `USER_EMAIL` (for the `x-user-email` authentication header):

```bash
# Read-heavy profile (GET /api/projects + GET /api/projects/:id)
k6 run load-tests/projects-read.js

# Write profile (POST /api/projects + PUT /api/projects/:id)
k6 run load-tests/projects-write.js

# Realistic mixed workload (~80% list, 10% detail, 5% create, 5% update/delete)
k6 run load-tests/projects-mixed.js
```

Override target URL or user email:

```bash
BASE_URL=http://localhost:3001 USER_EMAIL=perf@example.com k6 run load-tests/projects-mixed.js
```

## Profile Summary

| Script | Endpoints | Stages (`ramping-vus`) | Thresholds |
|--------|-----------|------------------------|------------|
| `projects-read.js` | `GET /api/projects`, `GET /api/projects/:id` | 0→20 (1m) → 20 (3m) → 50 (1m) → 50 (2m) → 0 (1m) | `p(95)<500ms`, `failed<1%` |
| `projects-write.js` | `POST /api/projects`, `PUT /api/projects/:id` | 0→5 (30s) → 5 (2m) → 0 (30s) | `p(95)<500ms`, `failed<1%` |
| `projects-mixed.js` | 80% `GET /`, 10% `GET /:id`, 5% `POST /`, 5% `PUT/DELETE /:id` | 0→10 (1m) → 10 (5m) → 0 (1m) | `p(95)<500ms`, `failed<1%` |

## Intentionally Excluded Endpoints

- **`DELETE /api/projects/:id` standalone profile**: low-frequency operation, already exercised inside `projects-mixed.js` and `teardown()` cleanup.
- **Auth endpoints (`/api/auth/*`)**: already covered by existing traffic patterns; the Projects API authenticates via the `x-user-email` header.
