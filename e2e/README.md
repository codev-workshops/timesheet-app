# Timesheet App — E2E Tests (Playwright)

Self-contained Playwright end-to-end test suite for the full-stack Timesheet App.

## Prerequisites

1. Install backend and frontend dependencies:
   ```bash
   cd backend && npm install
   cd ../frontend && npm install
   ```
2. Configure environment files:
   - `backend/.env` (from `backend/.env.example`):
     ```env
     PORT=3001
     NODE_ENV=development
     FRONTEND_URL=http://localhost:5173
     JWT_SECRET=local-dev-jwt-secret-key-minimum-32-chars
     ```
   - `frontend/.env`:
     ```env
     VITE_API_URL=http://localhost:3001
     ```
3. Install E2E dependencies and Chromium:
   ```bash
   cd e2e
   npm install
   npx playwright install chromium
   ```

## Running the Tests

`playwright.config.ts` is configured with `webServer` entries for both `backend` (port `3001`) and `frontend` (port `5173`), with `reuseExistingServer: !process.env.CI`. You can either let Playwright start both servers automatically or start them manually in separate terminals:

```bash
# Optional manual startup
cd backend && npm run dev    # http://localhost:3001
cd frontend && npm run dev   # http://localhost:5173
```

Run the suite from `e2e/`:

```bash
cd e2e
npm test             # Headless run
npm run test:headed  # Watch in Chromium
npm run report       # Open HTML report
```

## Recordings & Artifacts

- Video recording is enabled (`video: 'on'`) and saved under `e2e/test-results/` after each run.
- HTML reports are written to `e2e/playwright-report/`.
- Because the backend uses in-memory SQLite, each test uses a unique email address and creates its own prerequisite data (such as a client) before exercising the workflow.
