import { expect, test } from '@playwright/test';
import { canaries, compose, cookieName, mode, privateText } from '../live-fixture.cjs';
import {
  accuracy, alice, bob, card, carol, date, duration, enterDescription, entries, expectNoSuggestion, expectSuggestion,
  fixedDescription, fixedTime, headers, hours, list, login, openAdd, report, responseFor, row, save, seedClients,
} from './live-support';

test.beforeEach(() => mode('normal'));

const predictionLogCount = () => compose('logs', '--no-color', 'ml-serving').split('\n')
  .filter(line => line.includes('"route":"/predict"')).length;

test('QE06: tenant model and stored pairs stay isolated across logout and login in the same tab', async ({ page }) => {
  await page.clock.setFixedTime(new Date(fixedTime));
  const [a, b] = await seedClients(page, 'isolation');
  await login(page, alice);
  const dialog = await openAdd(page);
  const first = await enterDescription(page, dialog, fixedDescription);
  expect(first.request().postDataJSON()).toEqual({ description: fixedDescription, date });
  expect((await expectSuggestion(dialog, first)).predictedHours).toBe(1.5);
  await dialog.getByRole('combobox', { name: /Client/ }).click();
  const owned = responseFor(page, duration, 'POST');
  await page.getByRole('option', { name: a.name }).click();
  await expectSuggestion(dialog, await owned);
  await dialog.getByRole('button', { name: /Apply suggested/i }).click();
  expect((await save(page, dialog)).status()).toBe(201);
  await expect(row(page, fixedDescription)).toBeVisible();
  await page.getByRole('button', { name: 'Dashboard' }).click();
  await expect(card(page).getByText('100%', { exact: true })).toBeVisible();
  await expect(page.getByText(fixedDescription, { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Logout' }).click();
  await expect(page).toHaveURL(/\/login$/);
  const newAccuracy = responseFor(page, accuracy);
  const responseForBobEntries = responseFor(page, entries);
  const bobEntriesRequested = page.waitForRequest(request =>
    new URL(request.url()).pathname === entries && request.method() === 'GET');
  let releaseEntries!: () => void;
  const holdEntries = new Promise<void>(resolve => { releaseEntries = resolve; });
  await page.route(`**${entries}`, async route => {
    await holdEntries;
    await route.continue();
  }, { times: 1 });
  try {
    await login(page, bob);
    await bobEntriesRequested;
    await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible();
    expect.soft(await page.getByText(fixedDescription, { exact: true }).isVisible(),
      'the prior tenant row must stay hidden while the next tenant list is loading').toBe(false);
  } finally {
    releaseEntries();
  }
  expect((await responseForBobEntries).ok()).toBe(true);
  expect(await (await newAccuracy).json()).toMatchObject({ count: 0, byClient: [] });
  await expect(card(page).getByText('No predictions yet')).toBeVisible();
  await expect(page.getByText(fixedDescription, { exact: true })).toHaveCount(0);
  expect(await list(page, bob)).toEqual([]);
  const foreignReport = await page.request.get(`/api/reports/client/${a.id}`, { headers: headers(bob) });
  expect(foreignReport.status()).toBe(404);
  expect((await report(page, b)).workEntries).toEqual([]);

  await openAdd(page);
  await expectNoSuggestion(dialog);
  const second = await enterDescription(page, dialog, fixedDescription);
  expect(second.request().postDataJSON()).toEqual(first.request().postDataJSON());
  expect((await expectSuggestion(dialog, second)).predictedHours).toBe(2);
  const upstreamBefore = predictionLogCount();
  const predictForeign = (clientId: number) => page.request.post(duration, {
    headers: headers(bob), data: { description: fixedDescription, date, clientId },
  });
  const foreign = await predictForeign(a.id);
  const unknown = await predictForeign(1_000_000);
  expect([foreign.status(), unknown.status()]).toEqual([404, 404]);
  expect(await foreign.json()).toEqual(await unknown.json());
  expect(await unknown.json()).toEqual({ error: 'Client not found' });
  expect(predictionLogCount()).toBe(upstreamBefore);

  await dialog.getByRole('combobox', { name: /Client/ }).click();
  await page.route('**/api/predictions/duration', route => route.continue({
    postData: { ...route.request().postDataJSON(), clientId: a.id },
  }), { times: 1 });
  const rejected = responseFor(page, duration, 'POST');
  await page.getByRole('option', { name: b.name }).click();
  expect((await rejected).status()).toBe(404);
  await expectNoSuggestion(dialog);
  await hours(dialog).fill('2.25');
  const saved = await save(page, dialog);
  expect(saved.status()).toBe(201);
  expect(saved.request().postDataJSON()).toEqual({ clientId: b.id, date, description: fixedDescription, hours: 2.25 });
  await expect(row(page, fixedDescription).getByText('2.25 hours')).toBeVisible();
  expect(await list(page, bob)).toMatchObject([{ client_id: b.id, predicted_hours: null, prediction_model_version: null }]);
});

test('QE07: header-only and invalid identity fail; the browser redirects exactly once', async ({ page, playwright, baseURL }) => {
  await page.clock.setFixedTime(new Date(fixedTime));
  const [target] = await seedClients(page, 'auth');
  const unsigned = await playwright.request.newContext({ baseURL });
  try {
    for (const identity of [{}, { 'x-user-email': alice }, { 'x-user-email': alice, cookie: `${cookieName}=invalid` }]) {
      const response = await unsigned.post(duration, { headers: identity, data: { description: 'Synthetic identity check', date } });
      expect(response.status()).toBe(401);
      expect(await response.json()).toEqual({ error: 'Unauthorized' });
    }
  } finally {
    await unsigned.dispose();
  }
  await login(page, alice);
  const dialog = await openAdd(page, target.name);
  await page.context().clearCookies({ name: cookieName });
  const redirects: string[] = [];
  page.on('request', request => {
    if (request.isNavigationRequest() && new URL(request.url()).pathname === '/login') redirects.push('/login');
  });
  const response = await enterDescription(page, dialog, 'Synthetic expired fixture');
  expect(response.status()).toBe(401);
  await expect(page.getByRole('textbox', { name: 'Email Address' })).toBeVisible();
  expect(redirects).toEqual(['/login']);
  expect(await page.evaluate(() => localStorage.getItem('userEmail'))).toBeNull();
  const allHeaders = await response.request().allHeaders();
  expect(allHeaders.authorization).toBeUndefined();
});

test('QE08: synthetic canary is confined to prediction/create input, not error surfaces or logs', async ({ page }) => {
  await page.clock.setFixedTime(new Date(fixedTime));
  const [, , target] = await seedClients(page, 'privacy');
  const text = canaries.join(' ');
  expect(Boolean(process.env.ML_SERVICE_JWT_SECRET && process.env.TIMESHEET_ML_PSEUDONYM_KEY && process.env.COD20_FIXTURE_KEY)).toBe(true);
  const clean = (value: string) => !privateText(value);
  const consoleText: string[] = [];
  page.on('console', message => consoleText.push(message.text()));
  page.on('pageerror', error => consoleText.push(error.message));
  const requests: { url: string; body: string | null; headers: Record<string, string> }[] = [];
  page.on('request', request => requests.push({ url: request.url(), body: request.postData(), headers: request.headers() }));
  await login(page, carol);
  const dialog = await openAdd(page, target.name);
  const predicted = responseFor(page, duration, 'POST');
  await dialog.getByRole('textbox', { name: 'Description' }).evaluate((node, value) => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(node, value);
    node.dispatchEvent(new Event('input', { bubbles: true }));
  }, text);
  expect((await predicted).status()).toBe(200);
  await dialog.getByText(/Suggested:/).waitFor({ state: 'visible', timeout: 5_000 });
  await dialog.getByRole('button', { name: 'Create' }).click();
  await dialog.waitFor({ state: 'visible', timeout: 5_000 });
  expect(clean((await page.getByRole('alert').allTextContents()).join('\n'))).toBe(true);
  await hours(dialog).fill('2.5');
  expect((await save(page, dialog)).status()).toBe(201);
  await dialog.waitFor({ state: 'hidden', timeout: 5_000 });
  expect(requests.filter(request => request.body?.includes(text)).map(request => new URL(request.url).pathname))
    .toEqual([duration, entries]);
  expect(requests.every(request => clean(request.url) && clean(JSON.stringify(request.headers)))).toBe(true);
  const storage = await page.evaluate(() => JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]));
  expect(clean(storage) && clean(consoleText.join('\n')) && clean(page.url())).toBe(true);
  expect(clean((await page.getByRole('alert').allTextContents()).join('\n'))).toBe(true);
  expect(clean(compose('logs', '--no-color', 'backend', 'ml-serving'))).toBe(true);
});
