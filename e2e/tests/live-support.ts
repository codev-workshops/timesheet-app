import { expect, type Locator, type Page, type Response } from '@playwright/test';
import { cookieName, credential, date, headers, tenants, version } from '../live-fixture.cjs';

export const duration = '/api/predictions/duration';
export const accuracy = '/api/predictions/accuracy';
export const entries = '/api/work-entries';
export const [alice, bob, carol] = tenants as string[];
export const fixedTime = '2024-03-01T01:00:00.000Z';
export const fixedDescription = 'Synthetic inventory review';
export const chip = /Suggested:/;
export const unavailable = { error: 'Prediction unavailable' };
export { date, headers, version };

type Prediction = {
  predictedHours: number;
  lowerHours: number;
  upperHours: number;
  intervalLevel: number;
  confidence: number | null;
  modelVersion: string;
};

export const responseFor = (page: Page, path: string, method = 'GET') =>
  page.waitForResponse(response => new URL(response.url()).pathname === path && response.request().method() === method);

export async function login(page: Page, email: string) {
  await page.context().addCookies([{
    name: cookieName, value: credential(email), domain: 'localhost', path: '/api',
    httpOnly: true, sameSite: 'Strict',
  }]);
  await page.route('**/api/auth/login', route =>
    route.continue({ headers: { ...route.request().headers(), 'x-user-email': email } }), { times: 1 });
  if (!page.url().endsWith('/login')) await page.goto('/login');
  await page.getByRole('textbox', { name: 'Email Address' }).fill(email);
  await page.getByRole('button', { name: /log in/i }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

export async function client(page: Page, email: string, name: string) {
  const result = await page.request.post('/api/clients', { headers: headers(email), data: { name } });
  expect(result.status()).toBe(201);
  return (await result.json()).client.id as number;
}

export async function seedClients(page: Page, label: string) {
  return Promise.all(tenants.map(async (email: string, i: number) => {
    for (const entry of await list(page, email)) {
      const cleared = await page.request.delete(`${entries}/${entry.id}`, { headers: headers(email) });
      expect(cleared.ok()).toBe(true);
    }
    const cleared = await page.request.delete('/api/clients', { headers: headers(email) });
    expect(cleared.ok()).toBe(true);
    const name = `Synthetic ${label} ${i + 1}`;
    return { name, id: await client(page, email, name) };
  })) as Promise<{ name: string; id: number }[]>;
}

export async function selectClient(page: Page, combo: Locator, name: string) {
  await combo.click();
  await page.getByRole('option', { name, exact: true }).click();
}

export async function openAdd(page: Page, name?: string) {
  if (!page.url().endsWith('/work-entries')) await page.getByRole('button', { name: 'Work Entries' }).click();
  await expect(page.getByRole('columnheader', { name: 'Actions' })).toBeVisible();
  const add = page.getByRole('button', { name: 'Add Work Entry' });
  await expect(add).toBeVisible();
  await add.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  if (name) await selectClient(page, dialog.getByRole('combobox', { name: /Client/ }), name);
  return dialog;
}

export async function enterDescription(page: Page, dialog: Locator, text: string) {
  const response = responseFor(page, duration, 'POST');
  await dialog.getByRole('textbox', { name: 'Description' }).fill(text);
  return response;
}

export async function expectSuggestion(dialog: Locator, response: Response) {
  expect(response.status()).toBe(200);
  const prediction: Prediction = await response.json();
  expect(Object.keys(prediction).sort()).toEqual([
    'confidence', 'intervalLevel', 'lowerHours', 'modelVersion', 'predictedHours', 'upperHours',
  ]);
  const { predictedHours, lowerHours, upperHours } = prediction;
  for (const value of [lowerHours, predictedHours, upperHours]) {
    expect(value).toBeGreaterThanOrEqual(0.25);
    expect(value).toBeLessThanOrEqual(24);
    expect(Number.isInteger(value * 4)).toBe(true);
  }
  expect(lowerHours).toBeLessThanOrEqual(predictedHours);
  expect(predictedHours).toBeLessThanOrEqual(upperHours);
  expect(prediction).toMatchObject({ modelVersion: version, intervalLevel: 0.9, confidence: null });
  await expect(dialog.getByText(`Suggested: ${predictedHours}h (${lowerHours}–${upperHours}h)`, { exact: true })).toBeVisible();
  const suggestion = dialog.locator('[aria-live="polite"]');
  await expect(suggestion.getByText('90% range', { exact: true })).toBeVisible();
  await expect(suggestion.getByText(/confidence/i)).toHaveCount(0);
  return { predictedHours, predictionModelVersion: prediction.modelVersion };
}

export async function expectNoSuggestion(dialog: Locator) {
  await expect(dialog.getByRole('progressbar', { name: 'Loading suggested duration' })).toBeHidden();
  await expect(dialog.getByText(chip)).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: /apply suggested/i })).toHaveCount(0);
  await expect(dialog.getByRole('alert')).toHaveCount(0);
}

export async function save(page: Page, dialog: Locator, path = entries, method = 'POST') {
  const response = responseFor(page, path, method);
  await dialog.getByRole('button', { name: method === 'POST' ? 'Create' : 'Update' }).click();
  return response;
}

export const hours = (dialog: Locator) => dialog.getByRole('spinbutton', { name: 'Hours' });
export const storedDate = (value: number | string) => new Date(value).toISOString().slice(0, 10);
export const card = (page: Page) => page.getByRole('region', { name: 'Prediction accuracy' });
export const row = (page: Page, description: string) => page.getByRole('row').filter({ hasText: description });

export async function list(page: Page, email: string) {
  const response = await page.request.get(entries, { headers: headers(email) });
  expect(response.status()).toBe(200);
  return (await response.json()).workEntries;
}

export async function report(page: Page, target: { name: string; id: number }) {
  await page.getByRole('button', { name: 'Reports', exact: true }).click();
  const response = responseFor(page, `/api/reports/client/${target.id}`);
  await selectClient(page, page.getByRole('combobox'), target.name);
  const captured = await response;
  expect(captured.status()).toBe(200);
  await expect(page.getByRole('columnheader', { name: 'Predicted' })).toBeVisible();
  return captured.json();
}
