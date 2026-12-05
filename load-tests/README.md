# k6 load tests

[k6](https://grafana.com/docs/k6/latest/) load test suite for the timesheet-app backend API.
Baseline results are in [BASELINE.md](BASELINE.md).

## What is covered

| Script | Flow | Endpoints | Peak VUs (`load`) |
| --- | --- | --- | ---: |
| `scenarios/auth.js` | Login (20% of iterations sign up a new email), current user, missing-header rejection (expected 401) | `POST /api/auth/login`, `GET /api/auth/me` | 5 |
| `scenarios/clients.js` | List, create, read, update, archive, restore and re-archive a shared client | `GET/POST /api/clients`, `GET/PUT/DELETE /api/clients/:id`, `POST /api/clients/:id/restore` | 5 |
| `scenarios/workEntries.js` | Log time, list (all and by client), read, edit, duplicate, delete the duplicate | `GET/POST /api/work-entries`, `GET/PUT/DELETE /api/work-entries/:id`, `POST /api/work-entries/:id/duplicate` | 10 |
| `scenarios/reports.js` | View a client report, export CSV, export PDF | `GET /api/reports/client/:id`, `GET /api/reports/export/{csv,pdf}/:id` | 5 |
| `suite.js` | All four flows at once as one mixed workload | all of the above | 25 |

`setup()` (in `lib/seed.js`) creates two shared clients and `REPORT_USERS` report users, each with
`ENTRIES_PER_REPORT_USER` work entries (default 10 users × 60 entries, about a month of time at
3 entries per working day), so reports and exports render realistic volumes. Each VU acts as its own
user via the `x-user-email` header, with 1–3 s of think time between actions.

## Load profiles

Every scenario uses a `ramping-vus` executor: ramp-up → sustained load → ramp-down.

| `PROFILE` | Ramp-up | Sustain | Ramp-down | VUs (suite) | Use |
| --- | --- | --- | --- | ---: | --- |
| `smoke` | 10 s | 30 s | 10 s | 5 (1 per flow) | Sanity check that every flow works |
| `load` (default) | 1 m | 3 m | 1 m | 25 | Expected busy-hour traffic; the baseline |
| `stress` | 2 m | 5 m | 1 m | 50 | 2× peak, to find headroom |

## Thresholds

The run fails (non-zero exit) if any of these break. Requests made in `setup()` are excluded (`phase:setup`).

- `http_req_duration` p95 < 500 ms, overall and **for every endpoint**
- `http_req_failed` < 1%, overall and **for every endpoint**
- `checks` pass rate > 99%

## Running

1. Install k6 (v1.x): <https://grafana.com/docs/k6/latest/set-up/install-k6/>.
2. Start the backend with the rate limits raised. By default it allows 100 requests and 20 logins
   per IP per 15 minutes, which a load test from one machine exceeds within seconds:

   ```bash
   cd backend
   RATE_LIMIT_MAX=1000000 LOGIN_RATE_LIMIT_MAX=1000000 npm start
   ```

   Restart the backend between runs for comparable numbers: the database is in memory and keeps
   growing during a run.
3. Run the suite or a single flow from this directory:

   ```bash
   cd load-tests
   k6 run suite.js                        # load profile (default)
   k6 run -e PROFILE=smoke suite.js
   k6 run -e PROFILE=stress suite.js
   k6 run scenarios/reports.js            # one flow on its own
   ```

Each run prints the k6 summary and writes `results/<script>-<profile>.json` (raw k6 summary) and
`results/<script>-<profile>.md` (per-endpoint table, the format used in BASELINE.md).
The summary uses `textSummary` from jslib.k6.io, so the first run needs internet access.

## Options

Pass with `-e NAME=value`.

| Variable | Default | Meaning |
| --- | --- | --- |
| `BASE_URL` | `http://localhost:3001` | Backend base URL |
| `PROFILE` | `load` | `smoke`, `load` or `stress` |
| `RAMP_UP`, `SUSTAIN`, `RAMP_DOWN` | from profile | Override stage durations (e.g. `30s`, `10m`) |
| `VU_SCALE` | from profile | Multiplier on each flow's peak VUs |
| `THINK_MIN`, `THINK_MAX` | `1`, `3` | Think time range in seconds |
| `REPORT_USERS`, `ENTRIES_PER_REPORT_USER` | `10`, `60` | Report seed data volume |
| `P95_MS`, `MAX_ERROR_RATE` | `500`, `0.01` | Threshold values |
| `RESULTS_DIR` | `results` | Where summary files are written (must already exist; k6 does not create it) |
