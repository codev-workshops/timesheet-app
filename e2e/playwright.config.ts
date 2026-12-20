import { defineConfig, devices } from '@playwright/test';

const BASE_URL = process.env.E2E_BASE_URL ?? 'http://localhost:5173';

/**
 * E2E tests for timesheet-app.
 *
 * Expects the backend on :3001 and the frontend (Vite dev server) on :5173.
 * If they are not already running, Playwright starts them via `webServer`.
 * Install their dependencies first (`npm ci` in backend/ and frontend/).
 * Note: the backend uses an in-memory SQLite DB and a global rate limit of
 * 100 requests / 15 min, so restart it if you run the suite many times in a row.
 */
export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 30_000,
  expect: {
    timeout: 10_000,
    // Visual regression defaults: fail when more than 0.2% of pixels differ.
    toHaveScreenshot: { maxDiffPixelRatio: 0.002, animations: 'disabled' },
  },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'on',
    video: 'on',
    viewport: { width: 1280, height: 800 },
  },
  projects: [
    {
      name: 'chromium',
      testIgnore: '**/visual.spec.ts',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
    // Visual regression projects. Baselines live in tests/visual.spec.ts-snapshots/ and are
    // named per project and platform (e.g. dashboard-visual-desktop-linux.png).
    // `toLocaleDateString` output depends on the browser's locale and time zone, so both are
    // pinned here to keep baselines reproducible across machines. They are set per project
    // (not globally) so the functional tests keep comparing against the host's local date.
    {
      name: 'visual-desktop',
      testMatch: '**/visual.spec.ts',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1280, height: 720 },
        locale: 'en-US',
        timezoneId: 'UTC',
      },
    },
    {
      name: 'visual-mobile',
      testMatch: '**/visual.spec.ts',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 375, height: 667 },
        locale: 'en-US',
        timezoneId: 'UTC',
      },
    },
  ],
  webServer: [
    {
      command: 'npm run dev',
      cwd: '../backend',
      url: 'http://localhost:3001/health',
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      env: {
        RATE_LIMIT_MAX: process.env.RATE_LIMIT_MAX ?? '1000',
        LOGIN_RATE_LIMIT_MAX: process.env.LOGIN_RATE_LIMIT_MAX ?? '100',
      },
    },
    {
      command: 'npm run dev -- --port 5173 --strictPort',
      cwd: '../frontend',
      url: BASE_URL,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
  ],
});
