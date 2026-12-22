# Employee Time Tracking Application

A full-stack web application for tracking and reporting employee hourly work across different clients.

## ⚠️ Important Notes

### Data Persistence
**This application uses SQLite in-memory database as specified in requirements.**
- ⚠️ **All data is lost when the backend server restarts**
- Suitable for development and testing
- For production use, modify `backend/src/database/init.js` to use file-based SQLite instead of `:memory:`

### Authentication
- Email-only authentication via the `x-user-email` HTTP header (no JWT tokens or passwords)
- Assumes a trusted internal network — unknown valid emails are auto-provisioned on first use
- Consider integrating with company SSO for production use

## Features

- ✅ User authentication (email-based via `x-user-email` header)
- ✅ Add, edit, archive, and restore shared clients without losing historical work entries
- ✅ Add, edit, duplicate, categorize (LLM), and delete hourly work entries for each client
- ✅ Manage user-scoped projects linked to shared clients
- ✅ ML-based work entry duration prediction
- ✅ View hourly reports for each client
- ✅ Export hourly reports to CSV or PDF
- ✅ Interactive OpenAPI 3.0.3 documentation via Swagger UI at `/api-docs`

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
- **Email header auth** (`x-user-email`)
- **Joi** for validation
- **Swagger UI** (`swagger-ui-express`) for OpenAPI 3.0.3 documentation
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
│   │   │   ├── auth.js           # x-user-email header authentication
│   │   │   └── errorHandler.js  # Error handling
│   │   ├── routes/
│   │   │   ├── auth.js           # Authentication endpoints
│   │   │   ├── clients.js        # Client CRUD
│   │   │   ├── projects.js       # Project CRUD
│   │   │   ├── workEntries.js    # Work entry CRUD, duplicate & categorize
│   │   │   ├── reports.js        # Reporting & export
│   │   │   └── predictDuration.js # ML duration prediction
│   │   ├── validation/
│   │   │   └── schemas.js        # Joi validation schemas
│   │   ├── app.js                # Shared Express app factory
│   │   ├── openapi.js            # OpenAPI 3.0.3 specification
│   │   └── server.js             # Express server entrypoint
│   ├── package.json
│   └── DEPLOYMENT.md             # Production deployment guide
│
└── frontend/
    ├── src/
    │   ├── api/
    │   │   └── client.ts         # API client with x-user-email header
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
JWT_EXPIRES_IN=24h
DATABASE_URL=
SENDGRID_API_KEY=
```

In production, `JWT_SECRET`, `DATABASE_URL` and `SENDGRID_API_KEY` must be provided from the hosting platform's secret store; `config/production.js` throws at startup if any of them is missing.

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

## Usage

1. Open `http://localhost:5173` in your browser
2. Enter any email address to log in (no password required)
3. Start adding clients and tracking work hours
4. View reports and export data as CSV or PDF

## API Documentation

Interactive OpenAPI 3.0.3 documentation (Swagger UI) is served by the backend at **`/api-docs`** (e.g., `http://localhost:3001/api-docs`).

- Click **Authorize** in Swagger UI and enter any valid email address for the `x-user-email` header (`apiKey` in header) to use **Try it out** on authenticated endpoints.
- `/api-docs` is exempt from the global rate limiter.

## API Endpoints

All authenticated endpoints require the `x-user-email: <email>` request header (missing or malformed values return `401`). Only `GET /health` and `POST /api/auth/login` do not require authentication.

### Health
- `GET /health` - Service health check (no auth)

### Authentication
- `POST /api/auth/login` - Login with email (`200` for existing users, `201` for auto-created users; no auth)
- `GET /api/auth/me` - Get current user info (requires `x-user-email`)

### Clients
- `GET /api/clients` - Get active shared clients (`?includeArchived=true` includes archived clients)
- `POST /api/clients` - Create new client
- `GET /api/clients/:id` - Get specific client, including archived clients
- `PUT /api/clients/:id` - Update client
- `DELETE /api/clients` - Archive all active clients without deleting historical data
- `DELETE /api/clients/:id` - Archive client without deleting historical data
- `POST /api/clients/:id/restore` - Restore archived client

### Work Entries
- `GET /api/work-entries` - Get all work entries (optional `?clientId` filter)
- `POST /api/work-entries` - Create new work entry
- `GET /api/work-entries/:id` - Get specific work entry
- `PUT /api/work-entries/:id` - Update work entry
- `DELETE /api/work-entries/:id` - Delete work entry
- `POST /api/work-entries/:id/duplicate` - Duplicate a work entry onto today's date (or an optional `{ "date": "YYYY-MM-DD" }`)
- `POST /api/work-entries/:id/categorize` - Categorize and summarize a work entry with an LLM (see [LLM Categorization](#llm-categorization))

The work-entry `date` is a calendar date in `YYYY-MM-DD` format, not a timestamp. The API rejects impossible dates and returns dates in the same format.

### Projects
- `GET /api/projects` - Get all projects for the authenticated user (optional `?clientId` and `?status` filters)
- `POST /api/projects` - Create new project
- `GET /api/projects/:id` - Get specific project
- `PUT /api/projects/:id` - Update project
- `DELETE /api/projects/:id` - Delete project

### Reports
- `GET /api/reports/client/:clientId` - Get hourly report for client
- `GET /api/reports/export/csv/:clientId` - Export report as CSV
- `GET /api/reports/export/pdf/:clientId` - Export report as PDF

### Duration Prediction
- `GET /api/predict-duration` - Predict work entry duration in hours (`?clientId` required; optional `category`, `description`, `summary`, `date`)

## LLM Categorization

`POST /api/work-entries/:id/categorize` asks an LLM to assign one category to a work entry and write a one-sentence summary, saves both on the entry (`category` and `summary` columns, returned by the work-entry `GET` endpoints) and returns:

```json
{ "workEntry": { "id": 1, "category": "development", "summary": "Fixed the login redirect bug.", "...": "..." },
  "category": "development", "summary": "Fixed the login redirect bug.", "source": "llm", "keptExisting": false }
```

In the UI, use the sparkle (Categorize) button in a row's Actions column; the category shows as a chip and the summary under the description.

**Categories:** `development`, `meeting`, `review`, `admin`, `planning`, `support`, `research`, `other`. Any other value the model returns is stored as `other`.

**Configuration** (backend environment variables):

| Variable | Default | Description |
| --- | --- | --- |
| `LLM_API_KEY` | _(unset)_ | API key sent as `Authorization: Bearer`. When unset, no LLM call is made and every request uses the fallback. |
| `LLM_BASE_URL` | `https://api.openai.com/v1` | Base URL of any OpenAI-compatible API; the backend calls `{LLM_BASE_URL}/chat/completions`. |
| `LLM_MODEL` | `gpt-4o-mini` | Model name passed in the request. |
| `LLM_TIMEOUT_MS` | `10000` | Request timeout in milliseconds. |

It works with any endpoint that implements the OpenAI chat-completions schema (with `response_format: { "type": "json_object" }`), for example OpenAI, Azure OpenAI, Ollama (`LLM_BASE_URL=http://localhost:11434/v1`) or a LiteLLM proxy.

**Rate limit:** 10 requests per minute per user (keyed by `x-user-email`), on top of the global per-IP limit. Extra requests get `429` with `{ "error": "Too many categorization requests: ..." }`.

**Fallback:** if `LLM_API_KEY` is unset, the entry has no description, or the LLM call fails (network error, timeout, non-2xx response, malformed JSON), the endpoint still returns `200` with `source: "fallback"`:

- If the entry has no category yet, it saves and returns `{ "category": "other", "summary": <description>, "source": "fallback", "keptExisting": false }`.
- If the entry is already categorized (checked when saving, so a category saved by a concurrent request also counts), nothing is overwritten: the response returns the stored `category` and `summary` with `"keptExisting": true`, and the UI shows an info message that the LLM was unavailable and the existing category was kept (not for entries without a description, which are never sent to the LLM).

An LLM result (`source: "llm"`, `keptExisting: false`) always replaces the stored category and summary. In every case the save only happens if the description is unchanged since categorization started; otherwise the endpoint returns `409`. The API key and model responses are never logged.

## Security Features

- Email-based authentication via the `x-user-email` header (see `SECURITY.md` for threat model notes)
- Rate limiting: global per-IP limit (100 requests / 15 min), stricter login limit (20 requests / 15 min), and per-user LLM categorization limit (10 requests / min)
- CORS protection
- Helmet security headers
- Input validation with Joi schemas
- SQL injection protection with parameterized queries

## Development

### Git Hooks

[Husky](https://typicode.github.io/husky/) manages two local git hooks:

- **`.husky/pre-commit`** scans staged files with [gitleaks](https://github.com/gitleaks/gitleaks) and blocks the commit if it finds a secret. CI runs the same scan in `.github/workflows/secret-scan.yml`.
- **`.husky/commit-msg`** validates commit messages with [commitlint](https://commitlint.js.org/) (`commitlint.config.js`, `@commitlint/config-conventional`) to enforce [Conventional Commits](https://www.conventionalcommits.org/).

```bash
npm install        # from the repo root; installs Husky + commitlint and sets core.hooksPath to .husky/_
gitleaks version   # needs gitleaks v8.20.0+ on your PATH (brew install gitleaks, or a release binary)
```

If gitleaks isn't installed, the pre-commit hook stops the commit and prints install instructions. For a false positive, add the fingerprint the hook prints to `.gitleaksignore`; `git commit --no-verify` skips hooks.

### Releases

Releases use Conventional Commits, `scripts/tag-release.sh`, and `.github/workflows/release.yml`:

1. **Write Conventional Commits** (e.g., `feat(reports): add CSV summary`, `fix(auth): handle expired token`). The `.husky/commit-msg` hook rejects non-conforming messages.
2. **Prepare the release commit and tag** from a clean `main` branch:
   ```bash
   ./scripts/tag-release.sh 1.1.0
   ```
   This updates `backend/package.json` (and `backend/package-lock.json`), runs `scripts/generate-changelog.sh` from the latest `v*` tag to `HEAD`, prepends the new `[1.1.0]` section to `CHANGELOG.md` without overwriting existing curated entries, updates the compare links, commits as `chore(release): v1.1.0`, and creates annotated tag `v1.1.0`. You can also bump `backend/package.json` manually and run `./scripts/tag-release.sh` with no arguments.
3. **Publish the GitHub Release** by pushing the commit and tag:
   ```bash
   git push origin main --follow-tags
   ```
   Pushing any `v*` tag triggers `.github/workflows/release.yml`, which generates release notes via `scripts/generate-changelog.sh` and creates the GitHub Release. Tags with `-alpha`, `-beta`, or `-rc` suffixes are automatically marked as prereleases.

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

**Load tests (k6):** see [load-tests/README.md](load-tests/README.md) and the [baseline results](load-tests/BASELINE.md).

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

### Deployment secrets
The Deploy workflow (`.github/workflows/deploy.yml`) reads its credentials from GitHub Actions repository secrets. Set these under **Settings → Secrets and variables → Actions**:

- `AWS_ACCESS_KEY_ID`
- `AWS_SECRET_ACCESS_KEY`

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
