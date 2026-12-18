# Playwright End-to-End Tests

End-to-end tests covering authentication, route protection/navigation, client CRUD, work entry CRUD, and client reporting against the real Express backend (in-memory SQLite) and React/Vite frontend.

## Prerequisites

1. Install dependencies in both `backend/` and `frontend/`:
   ```bash
   cd backend && npm install
   cd ../frontend && npm install
   ```
2. Install the Playwright Chromium browser binary (first time only):
   ```bash
   cd frontend && npx playwright install chromium
   ```

## Running the Tests

From `frontend/`:

```bash
# Run the full suite headless (auto-starts backend on :3001 and frontend on :5173)
npm run test:e2e

# Open Playwright's interactive UI mode
npm run test:e2e:ui

# Run a single spec file
npx playwright test e2e/clients.spec.ts

# View the last HTML report
npx playwright show-report
```

## How It Works

- `frontend/playwright.config.ts` configures `webServer` entries for both `backend/` (`npm start` on `http://localhost:3001/health`) and `frontend/` (`npm run dev` on `http://localhost:5173`) with `reuseExistingServer: true`. If either server is already running locally, Playwright reuses it; otherwise it starts and stops them automatically.
- Because the backend uses in-memory SQLite and scopes all records by `x-user-email`, each test generates a unique email address so tests remain isolated and repeatable without database cleanup.
