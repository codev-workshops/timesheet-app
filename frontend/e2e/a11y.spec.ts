import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

const WCAG_22_AA_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const DEMO_EMAIL = 'a11y-test@example.com';

async function waitForDialogSettled(page: Page) {
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await page.waitForFunction(() => {
    const container = document.querySelector('.MuiDialog-container');
    if (!container) return false;
    return getComputedStyle(container).opacity === '1';
  });
}

async function assertNoA11yViolations(page: Page, contextLabel: string) {
  const results = await new AxeBuilder({ page })
    .withTags(WCAG_22_AA_TAGS)
    .analyze();
  expect(results.violations, `WCAG 2.2 AA violations on ${contextLabel}`).toEqual([]);
}

async function assertSingleH1AndLogicalHeadings(page: Page, route: string) {
  await expect(page.locator('h1')).toBeVisible();
  const headings = await page.evaluate(() =>
    Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6')).map((el) => ({
      level: Number(el.tagName[1]),
      text: (el.textContent || '').trim(),
    }))
  );
  const h1Count = headings.filter((h) => h.level === 1).length;
  expect(h1Count, `Expected exactly one <h1> on ${route}`).toBe(1);

  for (let i = 1; i < headings.length; i++) {
    const prev = headings[i - 1].level;
    const curr = headings[i].level;
    expect(
      curr - prev,
      `Skipped heading level on ${route}: h${prev} -> h${curr} ("${headings[i].text}")`
    ).toBeLessThanOrEqual(1);
  }
}

async function loginViaUi(page: Page) {
  await page.goto('/login');
  await page.fill('input[name="email"]', DEMO_EMAIL);
  await page.click('button[type="submit"]');
  await page.waitForURL('**/dashboard');
  await page.waitForLoadState('networkidle');
}

test.describe('WCAG 2.2 Level AA Accessibility', () => {
  test.beforeAll(async ({ request }) => {
    const apiBase = 'http://localhost:3001/api';
    const headers = { 'Content-Type': 'application/json', 'x-user-email': DEMO_EMAIL };
    await request.post(`${apiBase}/auth/login`, { headers, data: { email: DEMO_EMAIL } });
    const existing = await (await request.get(`${apiBase}/clients`, { headers })).json();
    let clients = existing.clients || [];
    if (clients.length === 0) {
      await request.post(`${apiBase}/clients`, {
        headers,
        data: {
          name: 'Acme Corp',
          department: 'Engineering',
          email: 'eng@acme.com',
          description: 'Platform modernization',
        },
      });
      clients = (await (await request.get(`${apiBase}/clients`, { headers })).json()).clients || [];
    }
    const existingEntries = await (await request.get(`${apiBase}/work-entries`, { headers })).json();
    if ((existingEntries.workEntries || []).length === 0 && clients.length > 0) {
      await request.post(`${apiBase}/work-entries`, {
        headers,
        data: {
          clientId: clients[0].id,
          hours: 4.5,
          date: '2026-12-20',
          description: 'API performance tuning',
        },
      });
    }
  });
  test('/login has zero WCAG 2.2 AA violations and no autofocus trap', async ({ page }) => {
    await page.goto('/login', { waitUntil: 'networkidle' });
    await assertSingleH1AndLogicalHeadings(page, '/login');
    await assertNoA11yViolations(page, '/login');

    const activeTag = await page.evaluate(() => document.activeElement?.tagName.toLowerCase());
    expect(activeTag).not.toBe('input');
  });

  test('/dashboard has skip link, keyboard-accessible stat cards, and zero violations', async ({ page }) => {
    await loginViaUi(page);
    await assertSingleH1AndLogicalHeadings(page, '/dashboard');
    await assertNoA11yViolations(page, '/dashboard');

    // Verify skip link is the first focusable element
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.press('Tab');
    const skipLink = page.locator('a[href="#main-content"]');
    await expect(skipLink).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#main-content')).toBeFocused();

    // Verify nav landmark label
    await expect(page.locator('nav[aria-label="Main navigation"]')).toBeVisible();

    // Verify dashboard stat card is keyboard focusable and activates with Enter
    const clientsCard = page.getByRole('button', { name: /Total Clients:/i });
    await clientsCard.focus();
    await expect(clientsCard).toBeFocused();
    await page.keyboard.press('Enter');
    await page.waitForURL('**/clients');
  });

  test('/clients page, icon buttons, and dialog have zero violations', async ({ page }) => {
    await loginViaUi(page);
    await page.goto('/clients', { waitUntil: 'networkidle' });
    await assertSingleH1AndLogicalHeadings(page, '/clients');
    await assertNoA11yViolations(page, '/clients');

    await expect(page.getByRole('button', { name: /Edit client/i }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /Delete client/i }).first()).toBeVisible();

    await page.getByRole('button', { name: /Add Client/i }).click();
    await waitForDialogSettled(page);
    await assertNoA11yViolations(page, '/clients dialog');

    // Trigger validation error and verify aria-invalid / aria-describedby
    await page.getByRole('button', { name: /^Create$/i }).click();
    const errorAlert = page.locator('#client-form-error');
    await expect(errorAlert).toBeVisible();
    const nameInput = page.getByLabel(/Client Name/i);
    await expect(nameInput).toHaveAttribute('aria-invalid', 'true');
    await expect(nameInput).toHaveAttribute('aria-describedby', 'client-form-error');
    await assertNoA11yViolations(page, '/clients dialog error state');

    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();
  });

  test('/work-entries page, Select label, validation error, and dialog have zero violations', async ({ page }) => {
    await loginViaUi(page);
    await page.goto('/work-entries', { waitUntil: 'networkidle' });
    await assertSingleH1AndLogicalHeadings(page, '/work-entries');
    await assertNoA11yViolations(page, '/work-entries');

    await expect(page.getByRole('button', { name: /Edit work entry/i }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /Delete work entry/i }).first()).toBeVisible();

    await page.getByRole('button', { name: /Add Work Entry/i }).click();
    await waitForDialogSettled(page);
    await assertNoA11yViolations(page, '/work-entries dialog');

    // Submit empty to trigger client validation error
    await page.getByRole('button', { name: /^Create$/i }).click();
    await expect(page.locator('#work-entry-form-error')).toBeVisible();
    await assertNoA11yViolations(page, '/work-entries dialog error state');

    await page.keyboard.press('Escape');
  });

  test('/reports page, Select label, and CSV/PDF export buttons have zero violations', async ({ page }) => {
    await loginViaUi(page);
    await page.goto('/reports', { waitUntil: 'networkidle' });
    await assertSingleH1AndLogicalHeadings(page, '/reports');

    await expect(page.getByRole('button', { name: 'Export report as CSV' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Export report as PDF' })).toBeVisible();

    await page.locator('.MuiSelect-select').first().click();
    await page.getByRole('option', { name: 'Acme Corp' }).click();
    await page.waitForLoadState('networkidle');
    await assertNoA11yViolations(page, '/reports populated');
  });

  test('narrow viewport (320x568) passes WCAG 2.2 AA', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await loginViaUi(page);
    for (const route of ['/dashboard', '/clients', '/work-entries', '/reports']) {
      await page.goto(route, { waitUntil: 'networkidle' });
      await assertNoA11yViolations(page, `${route} (320px)`);
    }
  });
});
