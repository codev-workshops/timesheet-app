# Employee Time Tracking Application

A full-stack web application for tracking and reporting employee hourly work across different clients.

## ⚠️ Important Notes

### Data Persistence
The backend stores data in PostgreSQL. The local Compose stack persists data in a named volume.

### Authentication
- Production requires company SSO via OIDC. The app issues a JWT only after verifying the provider's ID token and verified email claim.
- Local development and tests can use email-only sign-in with `AUTH_MODE=dev`. This mode does not prove email ownership and cannot be enabled in production.

## Features

- ✅ User authentication (OIDC SSO with app JWTs, or dev-only email sign-in)
- ✅ Add, edit, and delete clients
- ✅ Add, edit, and delete hourly work entries for each client
- ✅ View hourly reports for each client
- ✅ Export hourly reports to CSV or PDF

## Tech Stack

### Frontend
- **React** with TypeScript
- **Vite** for build tooling
- **Material UI** for components
- **React Query** for server state management
- **React Router** for navigation
- **Axios** for API calls

### Backend
- **Node.js** with Express
- **PostgreSQL** with `pg` and versioned `node-pg-migrate` migrations
- **JWT** for authentication
- **Joi** for validation
- **PDFKit** for PDF generation
- **csv-writer** for CSV export

## Project Structure

```
.
├── backend/
│   ├── src/
│   │   ├── database/
│   │   │   └── init.js           # Database initialization
│   │   ├── middleware/
│   │   │   ├── auth.js           # JWT authentication
│   │   │   └── errorHandler.js  # Error handling
│   │   ├── routes/
│   │   │   ├── auth.js           # Authentication endpoints
│   │   │   ├── clients.js        # Client CRUD
│   │   │   ├── workEntries.js    # Work entry CRUD
│   │   │   └── reports.js        # Reporting & export
│   │   ├── validation/
│   │   │   └── schemas.js        # Joi validation schemas
│   │   └── server.js             # Express server
│   ├── package.json
│   └── DEPLOYMENT.md             # Production deployment guide
│
└── frontend/
    ├── src/
    │   ├── api/
    │   │   └── client.ts         # API client with JWT
    │   ├── components/
    │   │   └── Layout.tsx        # Main layout
    │   ├── contexts/
    │   │   └── AuthContext.tsx   # Auth state management
    │   ├── pages/
    │   │   ├── LoginPage.tsx     # Login page
    │   │   ├── DashboardPage.tsx # Dashboard
    │   │   ├── ClientsPage.tsx   # Client management
    │   │   ├── WorkEntriesPage.tsx # Work entry management
    │   │   └── ReportsPage.tsx   # Reports & exports
    │   ├── types/
    │   │   └── api.ts            # TypeScript interfaces
    │   └── App.tsx               # Main app component
    └── package.json
```

## Getting Started

### Prerequisites
- Node.js 22+ installed
- npm and either a PostgreSQL instance or Docker with Compose

### Local Docker Compose

From the repository root:

```bash
export JWT_SECRET="$(openssl rand -hex 32)"
export POSTGRES_PASSWORD="$(openssl rand -hex 24)"
docker compose up --build -d --wait
```

Open http://localhost:3001. Reuse the same generated values on subsequent runs.
`docker compose down` preserves the database; `docker compose down --volumes`
deletes it. Use `docker compose up -d --wait postgres` for native development;
the database is published at `127.0.0.1:5432` by default.

### Backend Setup

1. Navigate to backend directory:
```bash
cd backend
```

2. Install dependencies:
```bash
npm install
```

3. Create environment file:
```bash
cp .env.example .env
```

4. Set a private JWT signing secret in `.env`:
```bash
openssl rand -hex 32
```

Copy the generated value to `JWT_SECRET`. The server refuses to start without it.
Set `DATABASE_URL` in `backend/.env` to your PostgreSQL connection URL (for the
local Compose database, `postgres://timesheet:<password>@127.0.0.1:5432/timesheet`).
Versioned migrations in `backend/migrations/` run before the server listens.
To manage them separately, run `npm run migrate` in `backend/` and set
`MIGRATE_ON_START=false` on the app.
`SERVE_STATIC` and `STATIC_DIR` control SPA hosting. Set `CORS_ORIGINS` to a
comma-separated list of origins. Production requires an explicit list and
rejects `*`. Compose includes Redis; without `REDIS_URL`, dev and test use
in-memory limiting.

5. Start the development server:
```bash
npm run dev
```

Backend will be running at `http://localhost:3001`

### Import Existing SQLite Data

Back up the SQLite file and stop writes to the old app before migrating. Use a
fresh PostgreSQL database so existing numeric IDs cannot collide. From the
repository root, with backend development dependencies installed and
`DATABASE_URL` and `JWT_SECRET` exported:

```bash
npm run migrate --prefix backend
node scripts/migrate-sqlite-to-postgres.js /path/to/timesheet.db
```

The importer reads SQLite without modifying it, preserves IDs and existing
timestamps, and does not overwrite rows on reruns. It imports all three tables
in one PostgreSQL transaction. Legacy client tables without `department` or
`email` import those fields as null.

To try the import with a sample, use the SQLite CLI and a fresh PostgreSQL database:

```bash
sqlite3 sample.db <<'SQL'
CREATE TABLE users (email TEXT PRIMARY KEY, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE clients (id INTEGER PRIMARY KEY, name TEXT, user_email TEXT);
CREATE TABLE work_entries (id INTEGER PRIMARY KEY, client_id INT, user_email TEXT, hours NUMERIC, date DATE);
INSERT INTO users (email) VALUES ('sample@example.com');
INSERT INTO clients VALUES (10, 'Sample client', 'sample@example.com');
INSERT INTO work_entries VALUES (20, 10, 'sample@example.com', 2.5, '2025-01-15');
SQL
npm run migrate --prefix backend
node scripts/migrate-sqlite-to-postgres.js sample.db
node scripts/migrate-sqlite-to-postgres.js sample.db
psql "$DATABASE_URL" -c 'SELECT id, client_id, hours, date FROM work_entries;'
```

The last command should show one row: entry 20 for client 10, with 2.50 hours on 2025-01-15.

### Frontend Setup

1. Navigate to frontend directory:
```bash
cd frontend
```

2. Install dependencies:
```bash
npm install
```

3. Start the development server:
```bash
npm run dev
```

Frontend will be running at `http://localhost:5173`

By default, API requests use the Vite proxy in development and the same origin in
production. For standalone hosting, copy `frontend/.env.example` to `.env` and set
`VITE_API_URL` to the API origin before building. Docker builds accept
`--build-arg VITE_API_URL=...`; PR CI reads the optional GitHub variable `VITE_API_URL`.

## Usage

1. Open `http://localhost:5173` in your browser
2. Select **Sign in with SSO** in OIDC mode, or enter an email in dev mode
3. Start adding clients and tracking work hours
4. View reports and export data as CSV or PDF

## API Endpoints

### Authentication
- `POST /api/auth/login` - Login with email, returns JWT token
- `GET /api/auth/me` - Get current user info (requires auth)

### Clients
- `GET /api/clients` - Get all clients
- `POST /api/clients` - Create new client
- `GET /api/clients/:id` - Get specific client
- `PUT /api/clients/:id` - Update client
- `DELETE /api/clients/:id` - Delete client

### Work Entries
- `GET /api/work-entries` - Get all work entries (optional ?clientId filter)
- `POST /api/work-entries` - Create new work entry
- `GET /api/work-entries/:id` - Get specific work entry
- `PUT /api/work-entries/:id` - Update work entry
- `DELETE /api/work-entries/:id` - Delete work entry

### Reports
- `GET /api/reports/client/:clientId` - Get hourly report for client
- `GET /api/reports/export/csv/:clientId` - Export report as CSV
- `GET /api/reports/export/pdf/:clientId` - Export report as PDF

All authenticated endpoints require `Authorization: Bearer <token>` header.

## Security Features

- JWT-based authentication with 24-hour token expiration
- Rate limiting on authentication endpoints (5 attempts per 15 minutes)
- CORS protection
- Helmet security headers
- Input validation with Joi schemas
- SQL injection protection with parameterized queries

## Development

### Backend Development
```bash
cd backend
npm run dev  # Starts with nodemon for auto-reload
```

### Frontend Development
```bash
cd frontend
npm run dev  # Starts Vite dev server with HMR
```

### Running Tests

**Backend:**
```bash
cd backend
npm test                    # Run mocked unit tests
npm run test:coverage       # Run tests with coverage report
npm run test:watch          # Run tests in watch mode
npm run test:integration    # Run Supertest against app and PostgreSQL containers
```

The default Jest suite mocks `pg` and needs no database. Integration tests
require Docker; they start PostgreSQL and build the application image, or reuse
a local image tagged with `INTEGRATION_APP_IMAGE`.

**Container smoke test (from the repository root):**
```bash
bash scripts/container-smoke.sh
```

**Browser end-to-end tests (from the repository root):**
```bash
npm ci --prefix backend
npm ci --prefix frontend
cd e2e
npm ci
npx playwright install --with-deps chromium
npm run test:e2e
```

The E2E command starts a disposable PostgreSQL instance using Docker Compose
unless `E2E_DATABASE_URL` points to a test database (as in CI). It runs both
dev login and OIDC login against a local mock provider. Leave ports 3001, 3010,
and 5173 free.

### Test Coverage

The backend has a separate unit suite covering:

| File | Statements | Branches | Functions | Lines |
|------|------------|----------|-----------|-------|
| **Overall** | **90.16%** | **93.82%** | **92.18%** | **90.35%** |
| database/init.js | 100% | 100% | 100% | 100% |
| middleware/auth.js | 100% | 100% | 100% | 100% |
| middleware/errorHandler.js | 100% | 100% | 100% | 100% |
| routes/auth.js | 100% | 100% | 100% | 100% |
| routes/clients.js | 97.89% | 100% | 100% | 97.89% |
| routes/workEntries.js | 98.41% | 100% | 100% | 98.41% |
| routes/reports.js | 64.15% | 69.44% | 68.75% | 64.42% |
| validation/schemas.js | 100% | 100% | 100% | 100% |

Coverage thresholds are configured in `jest.config.js`:
- Statements: 60%
- Branches: 60%
- Functions: 65%
- Lines: 60%

### Building for Production

**Backend:**
```bash
cd backend
npm start  # Production mode
```

**Frontend:**
```bash
cd frontend
npm run build  # Creates optimized production build in dist/
npm run preview  # Preview production build
```

## Production Deployment

See `backend/DEPLOYMENT.md` for detailed production deployment instructions.

### Kubernetes and Releases

The release uses separate images: build the API with
`docker build --target api -f docker/Dockerfile .` and the unprivileged nginx
frontend with `docker build -f frontend/Dockerfile .`. The frontend accepts
`--build-arg VITE_API_URL=...`; leave it empty for same-origin Ingress routing.
The default target of `docker/Dockerfile` is still the all-in-one image used by
local Compose. Run `bash scripts/frontend-smoke.sh` to check nginx separately.

Kustomize overlays are in `k8s/overlays/{staging,production}`. Provision the
matching `timesheet-staging` and `timesheet-production` namespaces and a
separate managed PostgreSQL database and Redis instance for each. Use
`rediss://` if the Redis service requires TLS. Create the `timesheet-secrets`
Secret in each namespace with `DATABASE_URL`, `JWT_SECRET`, `REDIS_URL`,
`OIDC_ISSUER_URL`, `OIDC_CLIENT_ID`, and `OIDC_CLIENT_SECRET` (see
`k8s/secret.example.yaml`; never apply or commit real values from that template).
The database role must be able to run migrations. Each API pod runs
`npm run migrate` in an init container; the PostgreSQL advisory lock serializes
concurrent migrations, and the API runs with `MIGRATE_ON_START=false`. Use
backward-compatible migrations so old and new pods can overlap during rollouts.

Both clusters need an Ingress controller for class `nginx`, DNS for the
environment hostname, cert-manager, the `letsencrypt-staging` or
`letsencrypt-production` ClusterIssuer (use DNS-01 so no ingress exception
is needed for solver pods), and Metrics Server or equivalent for CPU autoscaling.
The browser must trust the staging certificate for hosted Playwright; use a
trusted issuer configuration even if its ClusterIssuer name is `letsencrypt-staging`.
The policy selectors expect controller pods in `ingress-nginx` and CoreDNS
pods in `kube-system`; adjust if your controller or DNS setup differs.
`TRUST_PROXY=1` assumes exactly one trusted hop from backend to ingress; keep
backend traffic restricted to that ingress and make sure the ingress replaces
untrusted forwarded headers.
If GHCR packages are private, provision image-pull credentials in each
namespace (for example, attach an image pull Secret to the default ServiceAccount).
The deploy identities need namespace-scoped access to apply the rendered
workloads, Services, ConfigMap, Ingress, HPAs, PDBs, and NetworkPolicies and watch rollouts.
Keep the metrics endpoint internal; the Ingress routes `/api` to the API and
all other paths to nginx.

`.github/workflows/cd.yml` supersedes the legacy `deploy.yml`, which remains
unchanged. Disable the legacy workflow in GitHub settings before enabling the
new release flow so both don't deploy on pushes to `main`. Configure these
GitHub environments **before merging**:

| Environment | Secret (raw kubeconfig) | Variable | Protection |
|---|---|---|---|
| `staging` | `KUBE_CONFIG_STAGING` | `STAGING_URL` | Use an isolated test environment reachable from GitHub runners |
| `production` | `KUBE_CONFIG_PRODUCTION` | `PRODUCTION_URL` | Configure required reviewers for manual approval; restrict deployments to `main` |

Use self-contained kubeconfigs and HTTPS origins for the URLs. CD uses each URL
as the Ingress host, TLS host, CORS origin and OIDC callback origin. Register
`https://<environment-host>/api/auth/oidc/callback` with the provider for each
confidential client (using `client_secret_basic`). The provider must issue a
signed ID token with `email` and boolean `email_verified: true`; tenant ownership
uses that email, so configure a trusted provider and stable, non-reassignable email claims.
SSO uses same-origin frontend/API routing. Configure ingress access logs to omit
query strings on the OIDC callback.

Set GitHub environment variables `K8S_POSTGRES_CIDR`, `K8S_REDIS_CIDR`, and
`K8S_OIDC_CIDR` to the actual allowed ranges (not the TEST-NET placeholders in
`k8s/base/network-policies.yaml`). PostgreSQL uses TCP 5432, Redis TCP 6379,
and the OIDC provider HTTPS 443 for discovery, token exchange, and JWKS.
Patch the policy if your services use other ports, multiple ranges, or a
supported egress proxy. Verify DNS resolution and that resulting IPs are within
the allowed ranges. A policy-enforcing CNI is required.

The workflow
uses the built-in `GITHUB_TOKEN` with GHCR package write access. It scans
both images for fixable high and critical vulnerabilities before pushing SHA
tags. It deploys those digests to staging and runs Playwright against
`STAGING_URL`. Provision an isolated staging IdP/client with a browser test
identity that signs in noninteractively (or adapt the Playwright sign-in step
to your provider's test login). The local mock provider is not for production.
After approval, CD re-tags the same digests as `production` and deploys them
without rebuilding. To test staging manually, run
`E2E_AUTH_MODE=oidc E2E_BASE_URL=https://staging.example.com npm run test:e2e --prefix e2e`.

### Observability

- `GET /healthz` checks that the HTTP process is alive without querying PostgreSQL. `/health` remains a compatibility alias.
- `GET /readyz` checks PostgreSQL and configured Redis with one-second deadlines and returns HTTP 503 if either check fails or the server is draining.
- `GET /metrics` exposes Prometheus process metrics and HTTP request duration in seconds by method, route template, and status. It does not require authentication and is not rate limited. Restrict access at the network or proxy layer in production.
- Pino logs are JSON outside development. Authorization and cookie headers are redacted. Set `LOG_LEVEL` to adjust verbosity (default: `info`).

### Quick Production Checklist
- [ ] Set strong `JWT_SECRET` in environment variables
- [ ] Configure explicit `CORS_ORIGINS`
- [ ] Configure a persistent PostgreSQL database and set `DATABASE_URL`
- [ ] Set up HTTPS/SSL certificates
- [ ] Configure proper logging and monitoring
- [ ] Set up automated backups (if using persistent storage)
- [ ] Review and adjust rate limiting settings
- [ ] Configure the OIDC client and shared `REDIS_URL`

## Known Limitations

1. **In-memory database** - All data is lost on server restart
2. **Dev-only email auth** - Intended for local development and tests, not production
3. **No user roles** - All users have equal access to all data
4. **Single-server architecture** - Not designed for horizontal scaling
5. **No real-time updates** - Changes require page refresh

## Future Enhancements

- Persistent database storage
- User roles and permissions
- Multi-tenancy support
- Real-time updates with WebSockets
- Advanced reporting and analytics
- Email notifications
- Mobile app
- Integration with calendar systems

## License

MIT

## Support

For issues or questions, please contact your system administrator.
