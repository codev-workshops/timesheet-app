# Employee Time Tracking Application

A full-stack web application for tracking and reporting employee hourly work across different clients.

## ⚠️ Important Notes

### Data Persistence
**This application uses SQLite in-memory database as specified in requirements.**
- ⚠️ **All data is lost when the backend server restarts**
- Suitable for development and testing
- For production use, modify `backend/src/database/init.js` to use file-based SQLite instead of `:memory:`

### Authentication
- Email-only login for the ordinary app; its `x-user-email` header is unverified.
- No password required - assumes trusted internal network
- Anyone with a valid email can create an account and log in
- Consider integrating with company SSO for production use

## Features

- ✅ Email-based login
- ✅ Add, edit, and delete clients
- ✅ Add, edit, and delete hourly work entries for each client
- ✅ View hourly reports for each client
- ✅ Export hourly reports to CSV or PDF
- ✅ ML training dataset extraction from work entries (see [`ml/README.md`](ml/README.md))
- Duration suggestions and prediction accuracy (synthetic dev/QE only)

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
- **SQLite** in-memory database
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
- Node.js 18+ installed
- npm or yarn package manager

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

4. Update `.env` with your configuration:
```bash
PORT=3001
NODE_ENV=development
FRONTEND_URL=http://localhost:5173
JWT_SECRET=your-secure-secret-key-change-this
```

5. Start the development server:
```bash
npm run dev
```

Backend will be running at `http://localhost:3001`

### Frontend Setup

1. Navigate to frontend directory:
```bash
cd frontend
```

2. Install dependencies:
```bash
npm install
```

3. Create environment file:
```bash
cp .env.example .env
```

4. Update `.env`:
```bash
VITE_API_URL=http://localhost:3001
```

5. Start the development server:
```bash
npm run dev
```

Frontend will be running at `http://localhost:5173`

### Synthetic ML integration

The browser sends a description, optional owned client ID and local calendar date to Express
(`POST /api/predictions/duration`). The proxy verifies the caller, checks client ownership,
then signs a short-lived server-to-server JWT for private FastAPI `ml-serving` (`POST /predict`).
The pinned `cod10-01f21ac1f5b4` bundle serves tenant-local models, not a pooled model. If a
suggestion is unavailable, the form stays manual: there is no fallback estimate.

The saved work entry can carry the displayed suggestion and its model version
(`predicted_hours`, `prediction_model_version`). Express aggregates those pairs for the caller at
`GET /api/predictions/accuracy`; the Dashboard and Reports show accuracy and Reports shows the
stored prediction per row. Accuracy means **suggestion shown vs hours saved**, not held-out model
performance. E2E rows never feed training. See the [model card](ml/MODEL_CARD.md),
[security review](ml/SECURITY_REVIEW.md) and [latest QE results](docs/ml/e2e-results.md).

#### Run locally

For the ordinary app without ML, run `cd backend && npm run dev` and
`cd frontend && npm run dev` in separate terminals (after dependency installation above).
Stop both before the live suite: the fixture needs ports 3001 and 5173.

For live synthetic QE, use Node.js 24, Python 3 and Docker with Compose v2. From the repo root:

```bash
npm --prefix backend ci
npm --prefix frontend ci
cd e2e
npm ci
npx playwright install chromium

export ML_SERVICE_JWT_SECRET="$(node -p 'require("node:crypto").randomBytes(32).toString("hex")')"
export COD20_FIXTURE_KEY="$(node -p 'require("node:crypto").randomBytes(32).toString("hex")')"
export TIMESHEET_ML_PSEUDONYM_KEY="$(PYTHONPATH=../ml python3 -c 'from timesheet_ml.data.pseudonymize import SYNTHETIC_DEV_KEY; print(SYNTHETIC_DEV_KEY)')"

node live-fixture.cjs up
COD20_LIVE=1 npm run test:e2e
node check-live-report.cjs
node live-load.cjs > .cod20/latency-first.json
node live-load.cjs --compare .cod20/latency-first.json > .cod20/latency-second.json
node live-fixture.cjs down
```

The QE overlay uses [the COD-11 Compose harness](ml/serving/README.md#compose-harness) with the
read-only pinned bundle, no published ML port, and the real Express proxy on loopback port 3001.
Only the three synthetic fixture tenants are admitted and all database state is in memory.
Playwright starts Vite on 5173 for live tests and keeps the stubbed tests on separate ports.
Without `COD20_LIVE=1`, `cd e2e && npm run test:e2e` runs the original stubbed tests only.
The [load check](e2e/live-load.cjs) measures proxy HTTP round-trip in milliseconds (excluding
debounce/rendering), fails on any error or p95 ≥ 300 ms, and compares consecutive runs within 20%.

#### ML configuration

| Variable | Default | Purpose |
|---|---|---|
| `ML_PREDICTIONS_ENABLED` | Off | Set to `true` only in the synthetic harness. |
| `ML_PREDICTIONS_SYNTHETIC_ALLOWLIST` | Unset; fail closed | Comma-separated synthetic identities verified by the fixture. |
| `ML_SERVICE_URL` | Unset; Compose uses `http://ml-serving:8000` | Private upstream origin, never a browser API. |
| `ML_SERVICE_TIMEOUT_MS` | `1500` | Proxy deadline in milliseconds; browser timeout is 2000 ms. |
| `ML_SERVICE_JWT_SECRET` | Unset; requires at least 32 bytes | Proxy signing and service verification — **secret — never commit**. |
| `TIMESHEET_ML_PSEUDONYM_KEY` | Unset; required | Serving tenant/client pseudonymization — **secret — never commit**; the pinned synthetic bundle requires its synthetic development key. |
| `ML_MODEL_ROOT` | `/app/models` | Read-only root for the approved bundle. |
| `ML_MODEL_DIR`, `ML_MODEL_HOST_DIR` | Root itself; `../models/cod10-01f21ac1f5b4` in Compose | Relative directory under the root and host mount directory respectively. |
| `ML_MODEL_SHA256` | Unset outside Compose; Compose pins the approved digest | Check both model and metadata before loading. |
| `ML_PREDICTION_RATE_LIMIT_IP`, `ML_PREDICTION_RATE_LIMIT_USER`, `ML_PREDICTION_RATE_LIMIT_WINDOW_MS` | `120`, `60`, `60000` | Proxy request caps per IP and verified user and fixed-window length in milliseconds. Only the load fixture raises the caps to `100000`. |
| `ML_PREDICTION_TRUSTED_PROXIES` | Unset | No forwarding-header trust by default; not set in QE. |
| `ML_RATE_LIMIT_PER_TENANT`, `ML_INFERENCE_MAX_WORKERS` | `60`, `2` | Service limit per tenant/window and inference worker slots; the QE overlay uses `100000` and `10` for the benchmark. |
| `COD20_LIVE`, `COD20_FIXTURE_KEY` | Off, unset | Opt into live Playwright tests and verify their loopback-only fixture capability — **secret — never commit** the ephemeral key. This is not production authentication. |

Set runtime values via the environment. [Backend](backend/.env.example) and
[serving](ml/serving/.env.example) examples use placeholders for secrets.

## Usage

1. Open `http://localhost:5173` in your browser
2. Enter any email address to log in (no password required)
3. Start adding clients and tracking work hours
4. View reports and export data as CSV or PDF

## API Endpoints

### Authentication
- `POST /api/auth/login` - Log in with email and return the user record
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

### Predictions (synthetic QE only)
- `POST /api/predictions/duration` - Get a duration and prediction range in hours; no fallback on failure.
- `GET /api/predictions/accuracy` - Get tenant-scoped count, mean absolute error in hours, inclusive ±0.5h rate (0–1) and per-client breakdown; optional `modelVersion` filter.

The ML endpoints require verified identity through the in-process QE fixture; the legacy
`x-user-email` header alone does not verify a caller.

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
npm test                    # Run all tests
npm run test:coverage       # Run tests with coverage report
npm run test:watch          # Run tests in watch mode
```

### Test Coverage

The backend has comprehensive test coverage with **161 tests** across 8 test suites:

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

### Quick Production Checklist
- [ ] Set strong `JWT_SECRET` in environment variables
- [ ] Configure proper `FRONTEND_URL` for CORS
- [ ] Consider switching to file-based SQLite for data persistence
- [ ] Set up HTTPS/SSL certificates
- [ ] Configure proper logging and monitoring
- [ ] Set up automated backups (if using persistent storage)
- [ ] Review and adjust rate limiting settings
- [ ] Consider integrating with company SSO

## Known Limitations

1. **In-memory database** - All data is lost on server restart
2. **Email-only auth** - No password protection, assumes trusted network
3. **No user roles** - All users have equal access to all data
4. **Single-server architecture** - Not designed for horizontal scaling
5. **No real-time updates** - Changes require page refresh
6. **ML is synthetic-only** - No real tenant data, production exposure or fallback estimate.
   `x-user-email` is unverified; beyond the loopback QE fixture, ML waits on the verified
   session/token or trusted-gateway decision.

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
