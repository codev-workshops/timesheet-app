import { expect, test, type Page } from '@playwright/test';

const VERSION = 'cod10-01f21ac1f5b4';
const empty = { count: 0, mae: null, withinHalfHourRate: null, toleranceHours: 0.5, modelVersion: null, byClient: [] };

async function login(page: Page, scenario: string) {
  const email = `cod16-${scenario}@example.com`;
  await page.goto('/login');
  await page.getByRole('textbox', { name: 'Email Address' }).fill(email);
  await page.getByRole('button', { name: /log in/i }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  return email;
}

async function seed(page: Page, email: string) {
  const headers = { 'x-user-email': email };
  const ids: number[] = [];
  for (const name of ['Synthetic Alpha', 'Synthetic Beta']) {
    const response = await page.request.post('/api/clients', { headers, data: { name } });
    expect(response.status()).toBe(201);
    ids.push((await response.json()).client.id);
  }
  for (const [clientId, hours, predictedHours] of [[ids[0], 3, 2.5], [ids[0], 2, null], [ids[1], 1.25, 1]] as const) {
    const pair = predictedHours === null ? {} : { predictedHours, predictionModelVersion: VERSION };
    const response = await page.request.post('/api/work-entries', {
      headers, data: { clientId, hours, description: 'Synthetic QE entry', date: '2024-02-29', ...pair },
    });
    expect(response.status()).toBe(201);
  }
  return ids;
}

function card(page: Page) {
  return page.getByRole('region', { name: 'Prediction accuracy' });
}

test('QE10: Dashboard and Reports show stubbed accuracy, and invalidation refetches on the next Dashboard visit', async ({ page }) => {
  const email = await login(page, 'values');
  const ids = await seed(page, email);
  const body = {
    count: 2, mae: 0.375, withinHalfHourRate: 0.5, toleranceHours: 0.5, modelVersion: null,
    byClient: [
      { clientId: ids[0], count: 1, mae: 0.5, withinHalfHourRate: 1 },
      { clientId: ids[1], count: 1, mae: 0.25, withinHalfHourRate: 0 },
    ],
  };
  const urls: string[] = [];
  await page.route('**/api/predictions/accuracy**', async route => {
    urls.push(route.request().url());
    await route.fulfill({ json: body });
  });
  await page.reload();
  await expect(card(page).getByText('0.38h')).toBeVisible();
  await expect(card(page).getByText('50%')).toBeVisible();
  await expect(card(page).getByText('Within ±0.5h')).toBeVisible();
  await expect(page.getByText('3 hours - 02/29/2024')).toBeVisible();
  await page.screenshot({ path: 'screenshots/dashboard-values.png', fullPage: true });
  expect(urls.every(url => new URL(url).pathname === '/api/predictions/accuracy' && new URL(url).search === '')).toBe(true);
  expect(urls.join()).not.toContain('@');

  await page.getByRole('button', { name: 'Reports', exact: true }).click();
  await page.getByRole('combobox').click();
  await page.getByRole('option', { name: 'Synthetic Alpha' }).click();
  await expect(page.getByRole('listbox')).toBeHidden();
  const reportTable = page.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'Predicted' }) });
  await expect(reportTable.getByRole('cell', { name: '2.50h' })).toBeVisible();
  await expect(reportTable.getByRole('cell', { name: '—' })).toBeVisible();
  const breakdown = page.getByRole('region', { name: 'Predicted vs actual by client' });
  await expect(breakdown.getByRole('row', { name: /Synthetic Alpha.*0\.50h.*100%/ })).toHaveAttribute('aria-selected', 'true');
  await expect(breakdown.getByRole('row', { name: /Synthetic Beta.*0\.25h.*0%/ })).toBeVisible();
  await page.screenshot({ path: 'screenshots/reports-values.png', fullPage: true });

  const before = urls.length;
  await page.getByRole('button', { name: 'Work Entries', exact: true }).click();
  page.once('dialog', dialog => dialog.accept());
  const deleted = page.waitForResponse(response =>
    response.request().method() === 'DELETE' && response.url().includes('/api/work-entries/'));
  await page.getByTestId('DeleteIcon').first().click();
  expect((await deleted).status()).toBe(200);
  await expect(page.getByTestId('DeleteIcon')).toHaveCount(2);
  expect(urls.length).toBe(before);
  await page.getByRole('button', { name: 'Dashboard', exact: true }).click();
  await expect.poll(() => urls.length).toBeGreaterThan(before);
});

test('QE10: empty, loading and unavailable states', async ({ page }) => {
  await page.route('**/api/predictions/accuracy**', route => route.fulfill({ json: empty }));
  await login(page, 'empty');
  await expect(card(page).getByText('No predictions yet')).toBeVisible();
  await page.screenshot({ path: 'screenshots/dashboard-empty.png', fullPage: true });
  const email = (await page.evaluate(() => localStorage.getItem('userEmail')))!;
  await page.request.post('/api/clients', { headers: { 'x-user-email': email }, data: { name: 'Synthetic Empty' } });
  await page.getByRole('button', { name: 'Reports', exact: true }).click();
  await expect(page.getByText('No predictions for any client yet')).toBeVisible();
  await page.screenshot({ path: 'screenshots/reports-empty.png', fullPage: true });

  await page.unrouteAll();
  await page.route('**/api/predictions/accuracy**', () => new Promise(() => {}));
  await page.getByRole('button', { name: 'Dashboard', exact: true }).click();
  await page.reload();
  await expect(card(page).getByRole('progressbar', { name: 'Loading prediction accuracy' })).toBeVisible();
  await page.screenshot({ path: 'screenshots/dashboard-loading.png', fullPage: true });

  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await page.route('**/api/predictions/accuracy**', route =>
    route.fulfill({ status: 503, json: { error: 'Synthetic canary@example.invalid' } }));
  await page.reload();
  await expect(card(page).getByText('Prediction accuracy is unavailable')).toBeVisible();
  await expect(page.getByText('canary@example.invalid')).toHaveCount(0);
  await expect(page.getByText('Quick Actions')).toBeVisible();
  await page.screenshot({ path: 'screenshots/dashboard-unavailable.png', fullPage: true });
});
