import { expect, test, type Locator, type Page } from '@playwright/test';

const date = '2024-02-29';
const description = 'Synthetic inventory review';
const example = {
  predictedHours: 2.5, lowerHours: 1.75, upperHours: 3.5, intervalLevel: 0.9,
  confidence: null, modelVersion: 'cod10-01f21ac1f5b4',
};
const suggestionText = 'Suggested: 2.5h (1.75–3.5h)';

async function openAddDialog(page: Page, scenario: string) {
  await page.clock.setFixedTime(new Date('2024-03-01T01:00:00Z'));
  await page.goto('/login');
  const email = `cod15-${scenario}@example.com`;
  await page.getByRole('textbox', { name: 'Email Address' }).fill(email);
  await page.getByRole('button', { name: /log in/i }).click();
  await expect(page).toHaveURL(/\/dashboard$/);

  const response = await page.request.post('/api/clients', {
    headers: { 'x-user-email': email },
    data: { name: 'Synthetic inventory client' },
  });
  expect(response.status()).toBe(201);
  await page.getByRole('button', { name: 'Work Entries' }).click();
  await expect(page.getByText('No work entries found.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Add Work Entry' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: /Client/ }).click();
  await page.getByRole('option', { name: 'Synthetic inventory client' }).click();
  return dialog;
}

async function pressUntilFocused(page: Page, key: 'Tab' | 'Shift+Tab', destination: Locator) {
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press(key);
    if (await destination.evaluate(element => element === document.activeElement)) return;
  }
  await expect(destination).toBeFocused();
}

function captureCreate(page: Page) {
  return page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/api/work-entries'));
}

test('QE09/QE10: suggests, applies via keyboard and persists the displayed provenance', async ({ page }, testInfo) => {
  let release!: () => void;
  const loading = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/predictions/duration', async route => {
    expect(route.request().postDataJSON()).toEqual({
      date, description, clientId: expect.any(Number),
    });
    await loading;
    await route.fulfill({ json: example });
  });
  const dialog = await openAddDialog(page, 'success');
  const hours = dialog.getByRole('spinbutton', { name: 'Hours' });
  const descriptionInput = dialog.getByRole('textbox', { name: 'Description' });
  await descriptionInput.focus();
  await page.keyboard.type(description);
  await expect(dialog.getByRole('progressbar', { name: 'Loading suggested duration' })).toBeVisible();
  await expect(hours).toBeEditable();
  if (process.env.COD15_SCREENSHOTS) await dialog.screenshot({ path: testInfo.outputPath('loading.png') });
  release();
  await expect(dialog.getByText(suggestionText)).toBeVisible();
  await expect(dialog.getByText('90% range')).toBeVisible();
  await expect(hours).toHaveValue('');
  if (process.env.COD15_SCREENSHOTS) await dialog.screenshot({ path: testInfo.outputPath('suggestion.png') });

  const apply = dialog.getByRole('button', { name: 'Apply suggested 2.5 hours' });
  await pressUntilFocused(page, 'Shift+Tab', apply);
  await page.keyboard.press('Enter');
  await expect(hours).toHaveValue('2.5');
  if (process.env.COD15_SCREENSHOTS) await dialog.screenshot({ path: testInfo.outputPath('applied.png') });
  const create = dialog.getByRole('button', { name: 'Create' });
  await pressUntilFocused(page, 'Tab', create);
  const createRequest = captureCreate(page);
  await page.keyboard.press('Enter');
  const request = await createRequest;
  expect(request.postDataJSON()).toEqual({
    clientId: expect.any(Number), description, date, hours: 2.5,
    predictedHours: 2.5, predictionModelVersion: example.modelVersion,
  });
  expect((await request.response())?.status()).toBe(201);
  const row = page.getByRole('row', { name: /Synthetic inventory review/ });
  await expect(row.getByText('2.5 hours')).toBeVisible();
  await expect(row.getByText('02/29/2024')).toBeVisible();
});

test('QE10: 503 leaves manual entry working without provenance', async ({ page }, testInfo) => {
  await page.route('**/api/predictions/duration', route => route.fulfill({ status: 503, json: { error: 'Unavailable' } }));
  const dialog = await openAddDialog(page, 'unavailable');
  const predictionResponse = page.waitForResponse('**/api/predictions/duration');
  await dialog.getByRole('textbox', { name: 'Description' }).fill(description);
  expect((await predictionResponse).status()).toBe(503);
  await expect(dialog.getByRole('progressbar', { name: 'Loading suggested duration' })).toBeHidden();
  await expect(dialog.getByText(/Suggested:/)).toHaveCount(0);
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await dialog.getByRole('spinbutton', { name: 'Hours' }).fill('3');
  if (process.env.COD15_SCREENSHOTS) await dialog.screenshot({ path: testInfo.outputPath('unavailable.png') });
  const createRequest = captureCreate(page);
  await dialog.getByRole('button', { name: 'Create' }).click();
  const request = await createRequest;
  expect(request.postDataJSON()).toEqual({
    clientId: expect.any(Number), description, date, hours: 3,
  });
  expect((await request.response())?.status()).toBe(201);
  await expect(page.getByRole('row', { name: /Synthetic inventory review/ }).getByText('3 hours')).toBeVisible();
});
