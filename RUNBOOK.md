# Incident Response Runbook — `timesheet-app`

Operational runbook for diagnosing, mitigating, and resolving incidents in `timesheet-app`.

## Service Architecture & Quick Reference

| Component | Details |
|---|---|
| Runtime | Node.js 20 (`node:20-alpine` in Docker, `dumb-init` entrypoint, non-root user `nodejs` UID/GID `1001`) |
| Backend entry point | `backend/src/server.js` (dev) · `docker/overrides/server.js` (Docker production image, also serves built SPA from `/app/public`) |
| Default port | `3001` (`PORT` env var) |
| API routes | `/api/auth`, `/api/clients`, `/api/work-entries`, `/api/reports`, `/api/projects`, `/api/predict-duration` |
| Health endpoint | `GET /health` → `200 {"status":"OK","timestamp":"..."}` (**does NOT check the database**) |
| Database | SQLite via `sqlite3`. Dev (`backend/src/database/init.js`) uses `:memory:`; Docker (`docker/overrides/database/init.js`) uses `DATABASE_PATH` (default `/app/data/timesheet.db`, falls back to `:memory:` if unset) |
| Migrations | Versioned migrations (1–6) run automatically on startup in `initializeDatabase()` and are tracked in `schema_migrations` |
| Auth | Self-asserted `x-user-email` header (`backend/src/middleware/auth.js`); auto-creates rows in `users` |
| Rate limits | Global: 100 req / 15 min per IP (`RATE_LIMIT_MAX` in `backend/src/server.js`, hardcoded `100` in `docker/overrides/server.js`). Login (`/api/auth/login`): 20 req / 15 min per IP (`LOGIN_RATE_LIMIT_MAX` in `backend/src/server.js`, hardcoded `20` in `docker/overrides/server.js`). `trust proxy` is **not** configured. |
| Body limit | `express.json({ limit: '10mb' })` |
| Logging | HTTP access logs via `morgan('combined')` to stdout; errors via `console.error(...)` to stderr |
| ML inference | Pure JS (`backend/src/ml/durationModel.js`) loading `ml/artifacts/best/model.json` (`ML_MODEL_PATH`); no Python at runtime |
| Runtime image tools | `npm`, `npx`, `yarn`, and the `sqlite3` CLI are **not** installed in the production Docker image (`docker/Dockerfile`) |

> **Important operational caveats:**
> - `/health` only confirms the Express event loop is responding. A healthy `/health` check does **not** guarantee SQLite is readable, writable, or uncorrupted.
> - Because `express-rate-limit` is mounted before `/health`, health checks also count toward the global per-IP rate limit.
> - Running the Docker container without a persistent volume mounted at `/app/data` stores `/app/data/timesheet.db` in the container's writable layer — **all data is lost on container recreation**.

---

## Health Check Script (`scripts/health-check.sh`)

Use `scripts/health-check.sh` for rapid triage, post-deploy verification, and post-mitigation checks. Unlike `GET /health` alone, it verifies routing, authentication middleware, and the SQLite read/write path.

### Usage

```bash
# Default: targets http://localhost:3001
./scripts/health-check.sh

# Target a staging/production instance with verbose response output
BASE_URL=https://timesheet.internal ./scripts/health-check.sh --verbose

# Override the test email used for the login / authenticated read checks
BASE_URL=http://localhost:3001 HEALTH_CHECK_EMAIL=ops-probe@example.com ./scripts/health-check.sh
```

### Environment Variables & Flags

| Option / Env Var | Default | Description |
|---|---|---|
| `BASE_URL` | `http://localhost:3001` | Base URL of the backend service (no trailing slash required) |
| `HEALTH_CHECK_EMAIL` | `healthcheck@example.com` | Email sent to `POST /api/auth/login` and in `x-user-email`. Must use a valid public TLD (Joi rejects reserved TLDs like `.test`). |
| `-v`, `--verbose` | off | Print request method, URL, and response body for each check |
| `-h`, `--help` | — | Print usage information |

### Checks Performed

| # | Request | Expected Status | What It Proves |
|---|---|---|---|
| 1 | `GET /health` | `200` + `"status":"OK"` | Express process is alive and listening |
| 2 | `GET /api/clients` (no `x-user-email`) | `401` | Auth middleware and API routing are active |
| 3 | `POST /api/auth/login` with `HEALTH_CHECK_EMAIL` | `200` or `201` | SQLite read/write path works (`201` on first creation, `200` on subsequent calls) |
| 4 | `GET /api/projects` with `x-user-email` | `200` | Authenticated SQLite read succeeds |
| 5 | `POST /api/nonexistent-health-check` | `404` | Unmatched API routes return 404 (uses `POST` because `docker/overrides/server.js` serves `index.html` for unmatched `GET` routes in production) |

> **Side-effect & rate-limit warnings:**
> - Check 3 calls `POST /api/auth/login`, which **auto-creates a user row** for `HEALTH_CHECK_EMAIL` in the `users` table if it does not already exist. Use a dedicated, recognizable address (such as the default `healthcheck@example.com`) so it can be filtered out of user audits.
> - Each run consumes 5 requests from the global per-IP rate limit (100/15 min) and 1 request from the login rate limit (20/15 min). Running it in a tight loop from one IP will trigger `429` responses.

Exit code is `0` when all checks pass and `1` if any check fails.

---

## Incident Severity & Tracking

Open an incident issue using the matching template in `.github/ISSUE_TEMPLATE/`:

| Severity | Definition | Template | Initial Response Target |
|---|---|---|---|
| **P1 — Critical** | Complete service outage, crash loop, or confirmed/suspected data loss or corruption | [incident-p1.md](.github/ISSUE_TEMPLATE/incident-p1.md) | Immediate (≤ 15 min) |
| **P2 — High** | Major feature degraded, widespread 5xx/429 errors, or suspected unauthorized data access | [incident-p2.md](.github/ISSUE_TEMPLATE/incident-p2.md) | ≤ 30 min |
| **P3 — Medium** | Minor or intermittent degradation, isolated `SQLITE_BUSY` errors, non-critical dependency alert | [incident-p3.md](.github/ISSUE_TEMPLATE/incident-p3.md) | Next business day |
| **P4 — Low** | Cosmetic issue, documentation gap, or no user impact | [incident-p4.md](.github/ISSUE_TEMPLATE/incident-p4.md) | Triage backlog |

---

## Failure Mode Procedures

### (a) Service Down / Crash Loop

#### Symptoms
- All endpoints return connection refused, `502 Bad Gateway`, or `503 Service Unavailable`.
- `scripts/health-check.sh` fails on check 1 with HTTP status `000`.
- Container status cycles between `Up (health: starting)` and `Restarting` with exit code `1`.

#### Detection Signals
- Container orchestrator restart count increasing (`docker ps` / `docker inspect` shows `RestartCount > 0`, `ExitCode: 1`).
- Docker `HEALTHCHECK` (`GET http://localhost:3001/health` every 30s, 3 retries) transitions container to `unhealthy`.
- Stderr contains:
  - `Failed to start server:` (`backend/src/server.js` line 83 / `docker/overrides/server.js` line 114)
  - `Migration <N> (<name>) failed:` (`docker/overrides/database/init.js` line 184)
  - `Error opening database:` (`docker/overrides/database/init.js` line 30)
  - `EACCES: permission denied` or `SQLITE_CANTOPEN`

#### Immediate Mitigation
1. Stop crash-looping restarts if a failing migration is repeatedly hitting a live database:
   ```bash
   docker stop <container>
   ```
2. Back up the entire `/app/data` directory (including any `-wal`/`-shm` sidecar files if WAL mode is enabled) before making any changes:
   ```bash
   BACKUP_DIR="./timesheet-backup-$(date +%Y%m%d-%H%M%S)"
   mkdir -p "$BACKUP_DIR"
   docker cp <container>:/app/data/. "$BACKUP_DIR/"
   ```
3. If the crash started immediately after a deployment, inspect the stopped container's existing volume/bind mount and `DATABASE_PATH`, rename the stopped container to preserve it for forensics without a name collision, and roll back to the last known-good image tag using the **exact same data mount** (restore the pre-deploy database backup first if a partial or incompatible schema change occurred):
   ```bash
   # Confirm the existing data mount and DATABASE_PATH before recreating
   docker inspect --format '{{json .Mounts}} {{json .Config.Env}}' <container>

   # Free the container name while keeping the stopped container for investigation
   docker rename <container> "<container>-failed-$(date +%Y%m%d-%H%M%S)"

   # Recreate with the deployment's actual volume/bind mount and DATABASE_PATH
   docker run -d --name <container> \
     -p 3001:3001 \
     -v <existing-volume-or-host-path>:/app/data \
     -e DATABASE_PATH=/app/data/timesheet.db \
     <previous-known-good-image>
   ```
4. Verify recovery with `./scripts/health-check.sh`.

#### Root-Cause Diagnosis Commands
```bash
# Inspect container state, exit code, and restart count
docker inspect --format '{{.State.Status}} exit={{.State.ExitCode}} oom={{.State.OOMKilled}} restarts={{.RestartCount}}' <container>

# Check startup and migration error logs
docker logs --tail 200 <container> 2>&1 | grep -E "Failed to start server|Migration .* failed|Error opening database|SQLITE_|EACCES|ENOENT"

# Verify volume mount exists (empty output means ephemeral container filesystem!)
docker inspect --format '{{json .Mounts}}' <container>

# Check DB file ownership and permissions (container runs as nodejs uid=1001 gid=1001)
docker run --rm -v timesheet-data:/app/data alpine ls -la /app/data

# Inspect applied migrations on a host copy of the DB
sqlite3 "$BACKUP_DIR/timesheet.db" "SELECT version, name, applied_at FROM schema_migrations ORDER BY version;"
```

#### Resolution
- **Permission error (`SQLITE_CANTOPEN` / `EACCES`):** Fix ownership on the mounted volume so UID/GID `1001` (`nodejs`) can read and write `/app/data`:
  ```bash
  docker run --rm -v timesheet-data:/app/data alpine chown -R 1001:1001 /app/data
  ```
- **Migration failure:** Each migration in `docker/overrides/database/init.js` runs inside a `BEGIN`/`COMMIT` transaction and rolls back on error. Inspect the failing migration SQL against a local copy of the backup DB, fix the migration or dirty data, verify `initializeDatabase()` succeeds against the copy, and redeploy. See [MIGRATION.md](MIGRATION.md) for the version 1–6 migration table.
- **Missing volume mount (ephemeral DB):** Re-create the container with a named volume or bind mount (`-v timesheet-data:/app/data`) and restore the latest backup into `/app/data/timesheet.db`.
- **Port conflict (`EADDRINUSE`):** Identify the conflicting process (`ss -tlnp | grep 3001`) or override `PORT`.

#### Escalation
- Open a **P1** incident issue ([incident-p1.md](.github/ISSUE_TEMPLATE/incident-p1.md)) immediately if the outage exceeds 5 minutes or if data loss from an unmounted volume is suspected.
- Escalate to the backend/database owner if a migration fails due to production data violating schema constraints.

---

### (b) `SQLITE_BUSY` / Database Locked

#### Symptoms
- Intermittent `500` responses on write endpoints (`POST /api/auth/login`, `POST/PUT/DELETE /api/work-entries`, `POST/PUT/DELETE /api/clients`, `POST/PUT/DELETE /api/projects`) under concurrent load.
- Elevated tail latency followed by write failures while reads continue to succeed intermittently.

#### Detection Signals
- Stderr logs contain `SQLITE_BUSY: database is locked` or `SQLITE_LOCKED` (logged via `console.error('Database error:', err)` or `console.error('Error:', err)`).
- Clients receive HTTP `500` with `{"error":"Internal server error"}`, `{"error":"Failed to create ..."}`, or `{"error":"Database error","message":"An error occurred while processing your request"}`.
- Multiple processes or containers accessing the same SQLite file, or concurrent write bursts from multiple users / batch scripts / `POST /api/auth/login` auto-creating users.

#### Immediate Mitigation
1. Confirm only **one** backend instance is mounted against `/app/data/timesheet.db` (SQLite is a single-writer database; horizontal scaling against a shared volume causes immediate lock contention).
2. Stop any ad-hoc CLI/script holding an open write transaction against the DB file (e.g., `scripts/dump-work-entries.js`, backup scripts using raw file copy instead of `.backup`).
3. If the lock is wedged after a crashed writer, perform a controlled restart of the backend container so SQLite releases stale file locks:
   ```bash
   docker restart <container>
   ./scripts/health-check.sh
   ```

#### Root-Cause Diagnosis Commands
```bash
# Count SQLITE_BUSY occurrences in recent logs
docker logs --since 30m <container> 2>&1 | grep -c "SQLITE_BUSY"

# Inspect surrounding error context
docker logs --since 30m <container> 2>&1 | grep -B 2 -A 5 "SQLITE_BUSY"

# Check if multiple containers mount the same volume
docker ps -q | xargs -I{} docker inspect --format '{{.Name}} {{json .Mounts}}' {}

# Check current journal_mode and busy_timeout inside the running container (no sqlite3 CLI in image)
docker exec <container> node -e "
const sqlite3 = require('sqlite3');
const db = new sqlite3.Database(process.env.DATABASE_PATH || '/app/data/timesheet.db');
db.get('PRAGMA journal_mode', (_, r) => console.log('journal_mode:', r));
db.get('PRAGMA busy_timeout', (_, r) => { console.log('busy_timeout:', r); db.close(); });
"

# Identify write-heavy endpoints in morgan access logs
docker logs --since 15m <container> 2>&1 | awk '$6 ~ /"(POST|PUT|DELETE)/ {print $6, $7}' | sort | uniq -c | sort -rn | head -20
```

#### Resolution
Neither `backend/src/database/init.js` nor `docker/overrides/database/init.js` currently configures WAL mode or `busy_timeout`.
1. **Immediate DB-level remediation (persists in the SQLite file header):** Enable WAL journal mode on the file-backed database (while traffic is low or during a brief maintenance window):
   ```bash
   docker exec <container> node -e "
   const sqlite3 = require('sqlite3');
   const db = new sqlite3.Database(process.env.DATABASE_PATH || '/app/data/timesheet.db');
   db.run('PRAGMA journal_mode = WAL;', (err) => {
     if (err) { console.error(err); process.exit(1); }
     db.get('PRAGMA journal_mode;', (_, r) => { console.log(r); db.close(); });
   });
   "
   ```
   > Note: WAL mode creates `-wal` and `-shm` sidecar files in `/app/data`. Ensure `/app/data` is on a local filesystem (not NFS/SMB) and include `-wal`/`-shm` or use SQLite's online backup API when backing up.
2. **Permanent code remediation (follow-up PR):** Configure both `PRAGMA journal_mode = WAL;` and `PRAGMA busy_timeout = 5000;` (or `db.configure('busyTimeout', 5000)`) in `initializeDatabase()` / `getDatabase()` so every connection waits up to 5 seconds before returning `SQLITE_BUSY`.
3. Enforce a single writer replica for SQLite deployments, or plan migration to a client-server RDBMS (e.g., PostgreSQL) if multi-replica write scaling is required.

#### Escalation
- Open a **P2** issue ([incident-p2.md](.github/ISSUE_TEMPLATE/incident-p2.md)) if write error rates exceed 1% or block users from logging time; **P3** ([incident-p3.md](.github/ISSUE_TEMPLATE/incident-p3.md)) for isolated occurrences.
- Escalate to the backend owner for the WAL + `busy_timeout` code change.

---

### (c) 5xx Error Spike

#### Symptoms
- Elevated HTTP `500` responses across one or more `/api/*` endpoints.
- Frontend displays generic error banners ("Internal server error" or "Database error").
- `GET /health` continues returning `200 OK` (masking backend/DB failures from basic liveness probes).

#### Detection Signals
- `morgan('combined')` access logs show `" 500 ` status codes.
- Stderr contains `Error:` (from `backend/src/middleware/errorHandler.js` line 2) or `Database error:` / `Error creating user:` (from route callbacks and `backend/src/middleware/auth.js`).
- `scripts/health-check.sh` passes check 1 (`/health`) and check 2 (`401`), but fails check 3 (`POST /api/auth/login`) or check 4 (`GET /api/projects`) with `500`.

> **Error masking note:** `backend/src/middleware/errorHandler.js` intercepts all errors with `err.code` starting with `SQLITE_` and returns a generic `500 {"error":"Database error","message":"An error occurred while processing your request"}`. Most route handlers also catch callback `err` directly and return `500 {"error":"Internal server error"}`. Always inspect **stderr**, not HTTP response bodies, to see the underlying SQLite or runtime error.

#### Immediate Mitigation
1. Run `./scripts/health-check.sh --verbose` to determine whether failures are global (DB/auth layer) or isolated to a specific route.
2. If all DB-backed routes return `500`, check for `SQLITE_BUSY` (section b), disk full / corruption (section e), or a bad recent deploy (section a).
3. If the spike began right after a release, roll back to the previous image tag.

#### Root-Cause Diagnosis Commands
```bash
# Tally 5xx responses by endpoint from morgan access logs
docker logs --since 15m <container> 2>&1 | awk '$9 ~ /^5[0-9][0-9]$/ {print $9, $6, $7}' | sort | uniq -c | sort -rn

# Inspect underlying errors logged to stderr (unmasked SQLITE_* codes and stack traces)
docker logs --since 15m <container> 2>&1 | grep -E "Error:|Database error:|SQLITE_|TypeError|ReferenceError|RangeError" | tail -50

# Correlate a specific 500 timestamp between stdout (morgan) and stderr (console.error)
docker logs --timestamps --since 10m <container> 2>&1 | grep -E '" 5[0-9]{2} |Error:|Database error:' | tail -60

# Check if ML model artifact is missing (affects /api/predict-duration)
docker exec <container> ls -la /app/ml/artifacts/best/model.json
```

#### Resolution
- **Underlying `SQLITE_*` error:** Follow the corresponding runbook section — `SQLITE_BUSY` → (b), `SQLITE_FULL` / `SQLITE_CORRUPT` / `SQLITE_IOERR` → (e), `SQLITE_CANTOPEN` / `SQLITE_READONLY` → (a).
- **Unhandled route exception:** Capture the full stack trace and triggering request path/method from logs, reproduce with a backend Jest test (`cd backend && npm test`), patch, and deploy.
- **Duration prediction 5xx:** Verify `ML_MODEL_PATH` points to a readable `model.json` (`/app/ml/artifacts/best/model.json` in Docker).

#### Escalation
- Open a **P1** issue ([incident-p1.md](.github/ISSUE_TEMPLATE/incident-p1.md)) if 5xx affects all users across core endpoints; **P2** ([incident-p2.md](.github/ISSUE_TEMPLATE/incident-p2.md)) if limited to a single feature (e.g., reports or duration prediction).

---

### (d) 429 Rate-Limit Lockouts

#### Symptoms
- Legitimate users receive HTTP `429 Too Many Requests` with either:
  - `Too many requests, please try again later.` (global limiter: 100 req / 15 min per IP), or
  - `{"error":"Too many login attempts, please try again later"}` (login limiter on `POST /api/auth/login`: 20 req / 15 min per IP).
- Multiple unrelated users behind the same corporate NAT, VPN, or reverse proxy are locked out simultaneously.
- Even `GET /health` returns `429` once the IP bucket is exhausted (rate limiter is registered before `/health`).

#### Detection Signals
- `morgan('combined')` logs show `" 429 ` responses.
- `morgan` remote IP column (`$1`) shows a single internal proxy/load-balancer IP (e.g., `10.x.x.x`, `172.17.0.1`, `127.0.0.1`) for all traffic — indicating `app.set('trust proxy', ...)` is missing.
- `RateLimit-Remaining: 0` / `Retry-After` headers on `/api/auth/login` responses.

#### Immediate Mitigation
1. **Reset the in-memory rate-limit counters immediately** by restarting the backend process/container (the default `express-rate-limit` `MemoryStore` is in-memory and resets on restart):
   ```bash
   docker restart <container>
   ```
2. **If running `backend/src/server.js` directly (non-Docker):** Temporarily raise the limits via environment variables and restart:
   ```bash
   RATE_LIMIT_MAX=1000 LOGIN_RATE_LIMIT_MAX=100 node src/server.js
   ```
   > **Docker caveat:** `docker/overrides/server.js` currently hardcodes `max: 100` and `max: 20` (lines 49–63) and does **not** read `RATE_LIMIT_MAX` or `LOGIN_RATE_LIMIT_MAX`. In Docker deployments, restarting clears the 15-minute window immediately; raising the limit persistently requires updating `docker/overrides/server.js` to use `envPositiveInt` (matching `backend/src/server.js`) and redeploying.
3. If a single abusive client IP is exhausting a shared proxy bucket, block or rate-limit that client IP at the reverse proxy / WAF / load balancer.

#### Root-Cause Diagnosis Commands
```bash
# Count 429 responses by client IP as seen by Express
docker logs --since 15m <container> 2>&1 | awk '$9 == 429 {print $1, $6, $7}' | sort | uniq -c | sort -rn | head -20

# Check if all traffic appears to originate from a single proxy/gateway IP
docker logs --since 15m <container> 2>&1 | awk '{print $1}' | sort | uniq -c | sort -rn | head -10

# Inspect current rate-limit env vars in the container
docker exec <container> env | grep -E "RATE_LIMIT|PORT|NODE_ENV"

# Check if an automated probe or load test is polling frequently
docker logs --since 15m <container> 2>&1 | awk '{print $1, $12}' | sort | uniq -c | sort -rn | head -20
```

#### Resolution
- **Behind a reverse proxy / load balancer:** Configure `app.set('trust proxy', 1)` (exact hop count matching your proxy topology, never blindly `true`) so `req.ip` reflects the real client IP from `X-Forwarded-For` instead of the proxy IP.
- **Docker env-var parity:** Wire `envPositiveInt('RATE_LIMIT_MAX', 100)` and `envPositiveInt('LOGIN_RATE_LIMIT_MAX', 20)` into `docker/overrides/server.js` so operators can tune limits without rebuilding.
- **Health checks consuming quota:** Mount `/health` before the rate-limiter middleware (or configure `skip` for `/health`) so liveness probes cannot be locked out or starve user quota.
- Document legitimate high-volume callers (e.g., load tests — see `load-tests/README.md`) and ensure they run against dedicated non-production instances.

#### Escalation
- Open a **P2** issue ([incident-p2.md](.github/ISSUE_TEMPLATE/incident-p2.md)) if multiple users are locked out behind a shared proxy; **P3** ([incident-p3.md](.github/ISSUE_TEMPLATE/incident-p3.md)) for isolated single-IP lockouts.
- If 429s on `/api/auth/login` are caused by suspected credential stuffing or account-creation abuse, also follow **section (h)**.

---

### (e) Disk Full / Database Corruption

#### Symptoms
- All write operations fail with `500`; reads may fail or return partial/corrupt data.
- Container crashes on startup or fails `initializeDatabase()`.
- Historical data disappears after a container recreate (if `/app/data` was not backed by a persistent volume).

#### Detection Signals
- Stderr logs contain:
  - `SQLITE_FULL: database or disk is full`
  - `SQLITE_CORRUPT: database disk image is malformed`
  - `SQLITE_NOTADB: file is not a database`
  - `SQLITE_IOERR: disk I/O error`
  - `ENOSPC: no space left on device`
- Host or volume disk usage reaches `100%` (`df -h`).

#### Immediate Mitigation
1. **Stop writes immediately** to prevent further corruption:
   ```bash
   docker stop <container>
   ```
2. **Preserve a forensic copy** of the database file (and any `-wal`/`-shm`/`-journal` files) onto a filesystem with free space before attempting repair:
   ```bash
   mkdir -p /var/backups/timesheet-incident
   docker cp <container>:/app/data/. /var/backups/timesheet-incident/
   ```
3. **If disk is full (`ENOSPC` / `SQLITE_FULL`):** Free disk space on the host/volume (prune old Docker logs, unused images `docker image prune`, rotated archives) — **never** delete `timesheet.db`, `timesheet.db-wal`, or `timesheet.db-shm`.

#### Root-Cause Diagnosis Commands
```bash
# Check host filesystem and Docker volume disk usage
df -h
docker system df

# Inspect /app/data size and files inside the volume
docker run --rm -v timesheet-data:/app/data alpine sh -c 'df -h /app/data && ls -lh /app/data'

# Run SQLite integrity check on the copied backup (host sqlite3 CLI)
sqlite3 /var/backups/timesheet-incident/timesheet.db "PRAGMA integrity_check;"

# If sqlite3 CLI is not installed on the host, run integrity_check using the app image's Node + sqlite3
docker run --rm -v /var/backups/timesheet-incident:/backup:ro <timesheet-image> node -e "
const sqlite3 = require('sqlite3');
const db = new sqlite3.Database('/backup/timesheet.db', sqlite3.OPEN_READONLY);
db.all('PRAGMA integrity_check;', (err, rows) => {
  if (err) { console.error(err); process.exit(1); }
  console.log(rows);
  db.close();
});
"

# Verify row counts across core tables on the backup copy
sqlite3 /var/backups/timesheet-incident/timesheet.db "
SELECT 'users', COUNT(*) FROM users
UNION ALL SELECT 'clients', COUNT(*) FROM clients
UNION ALL SELECT 'projects', COUNT(*) FROM projects
UNION ALL SELECT 'work_entries', COUNT(*) FROM work_entries;
"
```

#### Resolution
- **Disk full, integrity check returns `ok`:**
  1. Confirm adequate free space (> 20% free) on the volume filesystem.
  2. Restart the container and verify with `./scripts/health-check.sh`.
  3. Add disk usage alerting (warn at 75%, critical at 85%) and configure Docker log rotation (`--log-opt max-size=10m --log-opt max-file=5`).
- **Database corrupted (`PRAGMA integrity_check` does NOT return `ok`):**
  1. **Preferred — restore from latest verified backup:**
     ```bash
     # Verify backup integrity first
     sqlite3 /path/to/latest-good-backup.db "PRAGMA integrity_check;"

     # Copy verified backup into the persistent volume with correct ownership (uid/gid 1001)
     docker run --rm \
       -v timesheet-data:/app/data \
       -v /path/to:/restore:ro \
       alpine sh -c 'rm -f /app/data/timesheet.db-wal /app/data/timesheet.db-shm /app/data/timesheet.db-journal && cp /restore/latest-good-backup.db /app/data/timesheet.db && chown 1001:1001 /app/data/timesheet.db'

     # Start container and validate
     docker start <container>
     ./scripts/health-check.sh
     ```
  2. **Last resort — salvage via `.recover` (only if no recent backup exists):**
     ```bash
     sqlite3 /var/backups/timesheet-incident/timesheet.db ".recover" | sqlite3 /var/backups/timesheet-incident/recovered.db
     sqlite3 /var/backups/timesheet-incident/recovered.db "PRAGMA integrity_check;"
     sqlite3 /var/backups/timesheet-incident/recovered.db "PRAGMA foreign_key_check;"
     ```
     Compare row counts and spot-check recent `work_entries` before restoring `recovered.db`.
- **Ephemeral DB data loss (no volume mounted):** Verify whether the previous container still exists (`docker ps -a`) to `docker cp` `/app/data/timesheet.db` out before pruning. Recreate the deployment with an explicit persistent volume mount (`-v timesheet-data:/app/data`) and establish scheduled online backups (`sqlite3 ... ".backup ..."`).

#### Escalation
- Open a **P1** issue ([incident-p1.md](.github/ISSUE_TEMPLATE/incident-p1.md)) immediately for any confirmed DB corruption or data loss.
- Escalate to infrastructure/platform engineering for volume expansion, host disk issues, or backup recovery.

---

### (f) Memory Leak / OOMKilled

#### Symptoms
- Container restarts abruptly with no graceful shutdown message (`Database connection closed` is absent).
- Response latency degrades progressively before the process dies (GC thrashing).
- Large JSON requests or report/PDF exports trigger sudden RSS spikes.

#### Detection Signals
- `docker inspect` shows `OOMKilled: true` and `ExitCode: 137` (`128 + SIGKILL`).
- Host kernel log (`dmesg`) shows `Out of memory: Killed process <pid> (node)`.
- `docker stats` shows container memory usage climbing steadily toward its memory limit without returning to baseline after GC.
- Common contributors in `timesheet-app`:
  - `express.json({ limit: '10mb' })` (`backend/src/server.js` line 50 / `docker/overrides/server.js` line 69) allows concurrent 10 MB JSON bodies to consume large heap buffers.
  - `DATABASE_PATH` unset or set to `:memory:` causes the entire SQLite database to grow unbounded in RAM.
  - `express-rate-limit` default `MemoryStore` retains per-IP entries for the 15-minute window (grows under distributed traffic/bot scans).
  - Unbounded report queries / PDF generation (`pdfkit` in `/api/reports/export/pdf/:id`) on large `work_entries` sets.

#### Immediate Mitigation
1. Restart the container to restore service if it is stuck or thrashing:
   ```bash
   docker restart <container>
   ./scripts/health-check.sh
   ```
2. Temporarily increase the container memory limit (e.g., `--memory=1g`) and cap Node's old-space heap (`NODE_OPTIONS="--max-old-space-size=768"`) so Node crashes with a diagnostic heap error rather than silently hitting kernel OOM.
3. If large request bodies are causing the spike, enforce a tighter `client_max_body_size` (e.g., `1m`) at the reverse proxy in front of Express.

#### Root-Cause Diagnosis Commands
```bash
# Confirm OOMKilled and exit code 137
docker inspect --format 'Status={{.State.Status}} ExitCode={{.State.ExitCode}} OOMKilled={{.State.OOMKilled}} Restarts={{.RestartCount}}' <container>

# Check kernel OOM killer logs on the host
dmesg -T | grep -i -E "oom|killed process" | tail -20

# Monitor live container CPU and memory usage
docker stats --no-stream <container>

# Verify DATABASE_PATH is file-backed (NOT :memory:)
docker exec <container> env | grep DATABASE_PATH

# Check for oversized request bodies in morgan access logs (column 10 = response bytes; inspect proxy logs for request Content-Length)
docker logs --since 30m <container> 2>&1 | awk '{print $10, $6, $7}' | sort -rn | head -20

# Capture a V8 heap snapshot on demand (requires starting Node with --heapsnapshot-signal=SIGUSR2 or invoking v8.writeHeapSnapshot)
docker exec <container> node -e "console.log('Current process memory (separate PID):', process.memoryUsage())"
# To capture the running server's heap snapshot without restarting when started with NODE_OPTIONS="--heapsnapshot-signal=SIGUSR2":
docker kill -s SIGUSR2 <container>
# Then copy the generated Heap.*.heapsnapshot file out of /app for Chrome DevTools analysis:
docker cp <container>:/app/. ./heap-snapshots/
```

#### Resolution
- **If `DATABASE_PATH` was `:memory:`:** Set `DATABASE_PATH=/app/data/timesheet.db` with a persistent volume mount.
- **If caused by oversized payloads:** Reduce `express.json({ limit: '10mb' })` to an appropriate ceiling (e.g., `100kb`–`1mb`, since timesheet payloads are small JSON objects) in a follow-up PR and enforce matching limits at the ingress/proxy.
- **If caused by a heap leak:** Compare two heap snapshots taken 15–30 minutes apart in Chrome DevTools (Memory → Comparison view) to identify retained objects (e.g., unclosed streams, growing maps, report buffers), patch the leak, and verify stability with `load-tests/suite.js` (see `load-tests/README.md`).

#### Escalation
- Open a **P1** issue ([incident-p1.md](.github/ISSUE_TEMPLATE/incident-p1.md)) if OOMKilled restarts occur repeatedly (< 15 min apart); **P2** ([incident-p2.md](.github/ISSUE_TEMPLATE/incident-p2.md)) for slow leaks requiring periodic restarts.

---

### (g) Dependency Failure

#### Symptoms
- CI `PR Quality Checks` fails on `npm audit`, Trivy filesystem/image scan, or SBOM license check.
- Runtime crash or security advisory affecting a direct or transitive npm package in `backend/` or `frontend/`.
- Build fails during `docker build` (`npm ci`) or native `sqlite3` binary load fails on Node version mismatch.

#### Detection Signals
- GitHub Dependabot alerts or PRs (`.github/dependabot.yml`).
- Failing GitHub Actions workflows: `.github/workflows/pr-checks.yml` (`npm audit`, Trivy), `.github/workflows/codeql.yml`, `.github/workflows/sast-scan.yml`.
- Non-zero exit from `node scripts/sbom-license-audit.js sbom/*.cdx.json` (exits `1` if any copyleft, weak-copyleft, or restrictive license is detected).
- Startup errors referencing `MODULE_NOT_FOUND` or `ERR_DLOPEN_FAILED` (native `sqlite3` addon ABI mismatch).

#### Immediate Mitigation
1. If a newly deployed dependency update caused a runtime failure, roll back to the previous known-good Docker image tag immediately.
2. If a critical CVE is disclosed in a production dependency:
   - Determine whether the vulnerable package is in the runtime image (`sbom/backend.cdx.json` with `prod` scope, or `sbom/frontend.cdx.json`) vs. dev/test-only (`e2e.cdx.json`, `dev` scope).
   - If actively exploitable via HTTP, apply a temporary WAF / reverse-proxy rule or restrict network access while patching.

#### Root-Cause Diagnosis Commands
```bash
# Run npm audit for backend and frontend (use Node 20 to match CI & Docker)
(cd backend && npm audit --omit=dev)
(cd backend && npm audit)
(cd frontend && npm audit)

# Search existing CycloneDX SBOMs in sbom/ for a specific package name or version
grep -n "sqlite3\|express\|lodash" sbom/backend.cdx.json sbom/frontend.cdx.json | head -40

# Run the license compliance audit across all SBOMs
node scripts/sbom-license-audit.js sbom/*.cdx.json

# Machine-readable JSON output for triage or ticket attachment
node scripts/sbom-license-audit.js --json sbom/*.cdx.json > /tmp/license-audit.json

# Inspect dependency tree for why a vulnerable transitive package is installed
(cd backend && npm ls <package-name>)
(cd frontend && npm ls <package-name>)
```

#### Resolution
1. Update the affected package(s) or apply targeted lockfile remediation:
   ```bash
   cd backend && npm audit fix --package-lock-only
   # or bump the direct dependency in package.json and regenerate package-lock.json
   ```
   > Note: Per `AGENTS.md`, do not weaken or bypass registry minimum-release-age policies if an upstream package was published too recently.
2. Regenerate the CycloneDX SBOMs (`sbom/{root,backend,frontend,e2e}.cdx.json`) and re-run the license audit:
   ```bash
   ./scripts/generate-sbom.sh
   ```
3. Run the full verification suite before merging:
   ```bash
   (cd backend && npm test)
   (cd frontend && npm run lint && npm run build)
   ```
4. Rebuild and redeploy the Docker image, then verify with `./scripts/health-check.sh`.

#### Escalation
- Open a **P1** issue ([incident-p1.md](.github/ISSUE_TEMPLATE/incident-p1.md)) for actively exploited critical CVEs in production runtime packages; **P2** ([incident-p2.md](.github/ISSUE_TEMPLATE/incident-p2.md)) for high-severity CVEs or broken production builds; **P3** ([incident-p3.md](.github/ISSUE_TEMPLATE/incident-p3.md)) for moderate/dev-only advisories or license warnings.
- Follow private disclosure guidance in [SECURITY.md](SECURITY.md) for unreported vulnerabilities.

---

### (h) Auth Anomaly / Suspicious `x-user-email` Usage

#### Symptoms
- Unexpected user accounts appearing in the `users` table.
- Users report missing, altered, or unfamiliar work entries, projects, or archived/modified shared clients (`DELETE /api/clients` archives **all** active clients for every user).
- Sudden spike in `POST /api/auth/login` or `401`/`400`/`429` responses from unfamiliar IPs.

#### Detection Signals
- `backend/src/middleware/auth.js` trusts the self-asserted `x-user-email` header without verifying a password, token, or session, and auto-inserts unknown valid emails into `users` (both in `authenticateUser` and `POST /api/auth/login`). See [SECURITY.md](SECURITY.md).
- `morgan('combined')` logs show:
  - High volume of `POST /api/auth/login` requests or `201` responses (new user auto-creation).
  - Unexpected `DELETE /api/clients` or bulk `PUT`/`DELETE` calls from unknown IPs or user-agents.
  - Requests from external/untrusted IPs if the service was accidentally exposed outside an internal network.
- Unfamiliar email addresses in `users` (`created_at` clustering in a short window).

#### Immediate Mitigation
1. **Restrict network exposure immediately:** Confirm the service is not publicly reachable. Place it behind a VPN, private network, or authenticating reverse proxy (e.g., SSO/OAuth2 proxy that strips client-supplied `x-user-email` and injects a verified identity header).
2. **Block offending source IPs** at the reverse proxy, firewall, or load balancer.
3. **Preserve evidence before cleanup:** Export access logs and copy the entire `/app/data` directory (including any `-wal`/`-shm` sidecar files so uncheckpointed WAL commits are preserved):
   ```bash
   INCIDENT_DIR="/var/backups/timesheet-auth-incident-$(date +%Y%m%d-%H%M%S)"
   mkdir -p "$INCIDENT_DIR"
   docker logs <container> > "$INCIDENT_DIR/container.log" 2>&1
   docker cp <container>:/app/data/. "$INCIDENT_DIR/"
   ```
4. If non-Docker (`backend/src/server.js`), tighten `LOGIN_RATE_LIMIT_MAX` (e.g., `LOGIN_RATE_LIMIT_MAX=5`) to slow account auto-creation while investigating.

#### Root-Cause Diagnosis Commands
```bash
# List recently created users (check for bulk auto-creation or unexpected domains)
sqlite3 "$INCIDENT_DIR/timesheet.db" \
  "SELECT email, created_at FROM users ORDER BY created_at DESC LIMIT 50;"

# Count users created per hour to spot enumeration/auto-creation bursts
sqlite3 "$INCIDENT_DIR/timesheet.db" \
  "SELECT strftime('%Y-%m-%d %H:00', created_at) AS hour, COUNT(*) AS new_users FROM users GROUP BY hour ORDER BY hour DESC LIMIT 24;"

# Check for recently archived clients (remember: DELETE /api/clients archives ALL clients globally)
sqlite3 "$INCIDENT_DIR/timesheet.db" \
  "SELECT id, name, archived_at, updated_at FROM clients WHERE archived_at IS NOT NULL ORDER BY archived_at DESC LIMIT 30;"

# Audit login attempts and destructive API calls in morgan access logs
docker logs --since 24h <container> 2>&1 | grep -E 'POST /api/auth/login|DELETE /api/' | tail -100

# Top source IPs hitting /api/auth/login
docker logs --since 24h <container> 2>&1 | grep 'POST /api/auth/login' | awk '{print $1, $9}' | sort | uniq -c | sort -rn | head -20
```

#### Resolution
1. **Restore impacted data:**
   - Restore accidentally archived clients via `POST /api/clients/:id/restore`.
   - Restore deleted/modified `work_entries` or `projects` from the last clean backup if needed.
   - Remove junk auto-created accounts from `users` only after confirming they own no legitimate `work_entries` or `projects` (note `ON DELETE CASCADE` on `work_entries.user_email` and `projects.user_email`).
2. **Short-term hardening:** Enforce upstream authentication at the reverse proxy so untrusted clients cannot forge `x-user-email`, and log the `x-user-email` header at the proxy layer for auditability (standard `morgan('combined')` does not log custom headers).
3. **Long-term fix:** Track implementation of real authentication (credential verification + signed session/JWT, disabling unauthenticated auto-creation) as documented in [SECURITY.md](SECURITY.md) and [SECURITY_BACKLOG.md](SECURITY_BACKLOG.md).

#### Escalation
- Open a **P1** issue ([incident-p1.md](.github/ISSUE_TEMPLATE/incident-p1.md)) if unauthorized modification/exfiltration of real user data is confirmed, or **P2** ([incident-p2.md](.github/ISSUE_TEMPLATE/incident-p2.md)) for suspicious activity without confirmed data impact.
- Notify the security owner / maintainers privately per [SECURITY.md](SECURITY.md) rather than posting sensitive user details or attacker indicators in public issues.
