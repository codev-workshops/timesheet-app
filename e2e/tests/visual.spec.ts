import { test, expect, type APIRequestContext, type Page, type TestInfo } from '@playwright/test';
import { createClientViaApi } from './helpers';

/**
 * Visual regression tests, run by the `visual-desktop` (1280x720) and `visual-mobile` (375x667)
 * projects: `npm run test:visual`. Regenerate baselines with `npm run test:visual:update`.
 *
 * Determinism notes:
 * - The backend uses an in-memory SQLite DB, so `beforeAll` seeds a fixed user, client and work
 *   entry on every backend start (idempotently, so both projects share the same rows).
 * - Clients are shared across users, so clients created by other specs would show up in the
 *   tables and counts. The `/api/clients` list is narrowed to the seeded client in the browser.
 * - `created_at` is a server timestamp; it is pinned in API responses so the "Created" columns
 *   are stable. Dates are rendered with `toLocaleDateString`, whose output depends on the
 *   browser's locale and time zone; the visual projects pin `locale: 'en-US'` and
 *   `timezoneId: 'UTC'` in playwright.config.ts so baselines match across machines.
 * - The browser clock is frozen because the work-entry form defaults its date to `new Date()`.
 * - Baselines are platform-specific (`-linux.png`) and made with the headless shell; the spec
 *   skips on macOS/Windows, and `--headed` runs (full Chromium) render overlays slightly differently.
 */

const EMAIL = 'visual-test@example.com';
const CLIENT_NAME = 'Visual Regression Client';
const FIXED_NOW = new Date('2026-01-15T10:00:00Z');
const FIXED_CREATED_AT = '2026-01-15T10:00:00.000Z';
const ENTRY = { hours: 7.5, date: '2026-01-15', description: 'Visual baseline work entry' };

const authHeaders = { 'x-user-email': EMAIL };

type ClientRow = { id: number; name: string; archived_at?: string | null; created_at: string };
type EntryRow = { id: number; client_id: number; created_at: string };

async function findSeededClient(api: APIRequestContext): Promise<ClientRow | undefined> {
  const response = await api.get('/api/clients', { headers: authHeaders });
  expect(response.ok(), await response.text()).toBe(true);
  const { clients } = (await response.json()) as { clients: ClientRow[] };
  return clients.find((c) => c.name === CLIENT_NAME && !c.archived_at);
}

/** Seed the fixed user, client and work entry. Safe to call repeatedly against the same backend. */
async function seed(api: APIRequestContext): Promise<void> {
  // The login endpoint auto-creates the user; do it first so later requests don't race to create it.
  const login = await api.post('/api/auth/login', { data: { email: EMAIL } });
  expect(login.ok(), await login.text()).toBe(true);

  let client = await findSeededClient(api);
  if (!client) {
    await createClientViaApi(api, EMAIL, CLIENT_NAME);
    client = await findSeededClient(api);
  }
  expect(client, 'seeded client').toBeDefined();
  const clientId = client!.id;

  const entriesResponse = await api.get('/api/work-entries', { headers: authHeaders });
  expect(entriesResponse.ok(), await entriesResponse.text()).toBe(true);
  const { workEntries } = (await entriesResponse.json()) as { workEntries: EntryRow[] };
  if (!workEntries.some((e) => e.client_id === clientId)) {
    const created = await api.post('/api/work-entries', {
      headers: authHeaders,
      data: { clientId, ...ENTRY },
    });
    expect(created.status(), await created.text()).toBe(201);
  }
}

/** Keep only the seeded client in client lists and pin server timestamps in the browser. */
async function stabilizeApi(page: Page): Promise<void> {
  await page.route(
    (url) => url.pathname === '/api/clients',
    async (route) => {
      if (route.request().method() !== 'GET') return route.fallback();
      const response = await route.fetch();
      const body = (await response.json()) as { clients: ClientRow[] };
      const clients = body.clients
        .filter((c) => c.name === CLIENT_NAME)
        .map((c) => ({ ...c, created_at: FIXED_CREATED_AT }));
      await route.fulfill({ response, json: { ...body, clients } });
    },
  );
  await page.route(
    (url) => url.pathname.startsWith('/api/reports/client/'),
    async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as { workEntries?: EntryRow[] };
      const workEntries = body.workEntries?.map((e) => ({ ...e, created_at: FIXED_CREATED_AT }));
      await route.fulfill({ response, json: { ...body, workEntries } });
    },
  );
}

/** Wait until the page is settled: no spinners, fonts loaded, no hover state. */
async function settle(page: Page): Promise<void> {
  await expect(page.locator('.MuiCircularProgress-root')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(0, 0);
}

/** Open an authenticated route and wait for its page heading. */
async function openPage(page: Page, path: string, heading: string): Promise<void> {
  await page.goto(path);
  await expect(page.getByRole('heading', { name: heading, level: 4 })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${path}$`));
  await expect(page.getByRole('banner').getByText(EMAIL)).toBeVisible();
  await settle(page);
}

/** The dashboard has no spinner: wait until both its queries (clients, work entries) have rendered. */
async function expectDashboardLoaded(page: Page): Promise<void> {
  const stats: Array<[string, string]> = [
    ['Total Clients', '1'],
    ['Total Work Entries', '1'],
    ['Total Hours', ENTRY.hours.toFixed(2)],
  ];
  for (const [title, value] of stats) {
    const card = page.locator('.MuiCard-root').filter({ hasText: title });
    await expect(card.getByText(value, { exact: true })).toBeVisible();
  }
  await expect(page.getByText(ENTRY.description)).toBeVisible();
}

/**
 * On mobile, wide tables scroll inside their container, so the page shot misses the right-hand
 * columns (row actions). Capture the whole table with the container unclipped rather than
 * scrolling it: a scrolled position renders text with different anti-aliasing on CI.
 */
async function expectFullTableScreenshot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  if (testInfo.project.name !== 'visual-mobile') return;
  const unclip = await page.addStyleTag({ content: '.MuiTableContainer-root { overflow: visible !important; }' });
  await expect(page.locator('.MuiTable-root')).toHaveScreenshot(name);
  await unclip.evaluate((el) => (el as Element).remove());
}

test.describe('Visual regression', () => {
  // Committed baselines are Linux-only (-linux.png); font rendering differs on macOS/Windows.
  test.skip(process.platform !== 'linux', 'Visual baselines are Linux-only; run in CI or a Linux container');

  test.beforeAll(async ({ playwright }, testInfo) => {
    const api = await playwright.request.newContext({ baseURL: testInfo.project.use.baseURL });
    try {
      await seed(api);
    } finally {
      await api.dispose();
    }
  });

  test.beforeEach(async ({ page }) => {
    await page.clock.setFixedTime(FIXED_NOW);
    await stabilizeApi(page);
  });

  test('login page', async ({ page }) => {
    // Each test gets a fresh context, so localStorage is empty and the user is logged out.
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'Time Tracker' })).toBeVisible();
    await settle(page);
    await expect(page).toHaveScreenshot('login.png', { fullPage: true });
  });

  test.describe('authenticated', () => {
    test.beforeEach(async ({ page }) => {
      // Pre-authenticate: the app reads this on load and sends it as the x-user-email header.
      await page.addInitScript((email) => localStorage.setItem('userEmail', email), EMAIL);
    });

    test('dashboard', async ({ page }) => {
      await openPage(page, '/dashboard', 'Dashboard');
      await expectDashboardLoaded(page);
      await expect(page).toHaveScreenshot('dashboard.png', { fullPage: true });
      // Component-level shot: small changes such as a stat icon colour stay under the 0.2%
      // full-page threshold but are well above it relative to the cards alone.
      const statsCards = page.locator('.MuiGrid-container').filter({ hasText: 'Total Clients' });
      await expect(statsCards).toHaveScreenshot('dashboard-stats.png');
    });

    test('clients table', async ({ page }, testInfo) => {
      await openPage(page, '/clients', 'Clients');
      await expect(page.getByRole('row').filter({ hasText: CLIENT_NAME })).toHaveCount(1);
      await expect(page).toHaveScreenshot('clients.png', { fullPage: true });
      await expectFullTableScreenshot(page, testInfo, 'clients-table.png');
    });

    test('work entries list and add dialog', async ({ page }, testInfo) => {
      await openPage(page, '/work-entries', 'Work Entries');
      await expect(page.getByRole('row').filter({ hasText: ENTRY.description })).toHaveCount(1);
      await expect(page).toHaveScreenshot('work-entries.png', { fullPage: true });
      await expectFullTableScreenshot(page, testInfo, 'work-entries-table.png');

      await page.getByRole('button', { name: 'Add Work Entry' }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByRole('heading', { name: 'Add New Work Entry' })).toBeVisible();
      // The date field defaults to "today", which is the frozen clock.
      await expect(dialog.getByRole('group', { name: 'Date' })).toContainText('01');
      await settle(page);
      await expect(page).toHaveScreenshot('work-entry-dialog.png');
    });

    test('client report with export buttons', async ({ page }) => {
      await openPage(page, '/reports', 'Reports');
      // The MUI Select's label isn't wired to the combobox, so it has no accessible name.
      await page.getByRole('combobox').filter({ hasText: 'Choose a client...' }).click();
      await page.getByRole('option', { name: CLIENT_NAME }).click();
      await expect(page.getByRole('row').filter({ hasText: ENTRY.description })).toHaveCount(1);
      await expect(page.getByRole('button', { name: 'Export as CSV' })).toBeEnabled();
      await expect(page.getByRole('button', { name: 'Export as PDF' })).toBeEnabled();
      await settle(page);
      await expect(page).toHaveScreenshot('reports.png', { fullPage: true });
    });

    test('mobile navigation drawer', async ({ page }, testInfo) => {
      test.skip(testInfo.project.name !== 'visual-mobile', 'The drawer is permanent on desktop');
      await openPage(page, '/dashboard', 'Dashboard');
      await expectDashboardLoaded(page);
      await page.getByRole('button', { name: 'open drawer' }).click();
      const drawer = page.locator('.MuiDrawer-modal .MuiDrawer-paper');
      await expect(drawer.getByRole('button', { name: 'Reports' })).toBeVisible();
      await settle(page);
      await expect(page).toHaveScreenshot('mobile-drawer.png');
    });
  });
});
