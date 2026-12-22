const { readFile } = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const { test, expect } = require('@playwright/test');

test.afterEach(async ({ page, request }) => {
  const token = await page.evaluate(() => window.localStorage.getItem('authToken')).catch(() => null);
  if (token) {
    const response = await request.delete('/api/clients', {
      headers: { Authorization: `Bearer ${token}` }
    });
    expect(response.ok()).toBeTruthy();
  }
});

const loginMode = process.env.E2E_AUTH_MODE ?? 'dev';
test(`logs in with ${loginMode}, creates a client, logs work, and downloads its report`, async ({ page, request }) => {
  const client = 'Northwind Workshop';
  const description = 'Planning session';

  await page.goto('/');
  if (loginMode === 'oidc') {
    await expect(page.getByRole('textbox', { name: 'Email Address' })).toHaveCount(0);
    await expect((await request.post('/api/auth/login', { data: { email: 'blocked@example.com' } })).status()).toBe(404);
    const authorization = page.waitForRequest((req) =>
      new URL(req.url()).searchParams.get('code_challenge_method') === 'S256', { timeout: 10000 });
    await page.getByRole('link', { name: 'Sign in with SSO' }).click();
    const url = new URL((await authorization).url());
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('code_challenge')).toBeTruthy();
    expect(url.searchParams.get('nonce')).toBeTruthy();
  } else {
    await page.getByRole('textbox', { name: 'Email Address' }).fill(`workshop-${randomUUID()}@example.com`);
    await page.getByRole('button', { name: 'Log In' }).click();
  }
  await expect(page).toHaveURL(/\/dashboard$/);
  if (loginMode === 'oidc' && !process.env.E2E_BASE_URL) {
    const token = await page.evaluate(() => window.localStorage.getItem('authToken'));
    const response = await request.get('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } });
    expect((await response.json()).user.email).toBe('oidc-workshop@example.com');
  }
  await page.reload();
  await expect(page).toHaveURL(/\/dashboard$/);

  const nav = page.getByRole('navigation');
  await nav.getByRole('button', { name: 'Clients', exact: true }).click();
  await page.getByRole('button', { name: 'Add Client' }).click();
  const clientDialog = page.getByRole('dialog');
  await clientDialog.getByRole('textbox', { name: 'Client Name' }).fill(client);
  await clientDialog.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('row', { name: new RegExp(client) })).toBeVisible();

  await nav.getByRole('button', { name: 'Work Entries' }).click();
  await page.getByRole('button', { name: 'Add Work Entry' }).click();
  const entryDialog = page.getByRole('dialog');
  await entryDialog.getByRole('combobox').click();
  await page.getByRole('option', { name: client }).click();
  await entryDialog.getByRole('spinbutton', { name: 'Hours' }).fill('2.5');
  await entryDialog.getByRole('textbox', { name: 'Description' }).fill(description);
  await entryDialog.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByRole('row', { name: new RegExp(description) })).toBeVisible();

  await nav.getByRole('button', { name: 'Reports' }).click();
  await page.getByRole('combobox').click();
  await page.getByRole('option', { name: client }).click();
  await expect(page.getByRole('row', { name: /2\.5 hours.*Planning session/ })).toBeVisible();

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export as CSV' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^Northwind_Workshop_report_.*\.csv$/);
  const csv = await readFile(await download.path(), 'utf8');
  expect(csv).toContain('Date,Hours,Description,Created At');
  expect(csv).toContain('2.5,Planning session');
});
