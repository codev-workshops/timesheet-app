import { expect, test } from '@playwright/test';
import { mode } from '../live-fixture.cjs';
import {
  accuracy, alice, bob, card, carol, date, duration, enterDescription, entries, expectSuggestion, fixedTime,
  headers, hours, list, login, openAdd, report, responseFor, row, save, seedClients, client, storedDate, version,
} from './live-support';

test.beforeEach(() => mode('normal'));

for (const [timezoneId, instant, label] of [
  ['Asia/Colombo', '2024-02-29T18:00:00Z', 'late Colombo'],
  ['America/New_York', fixedTime, 'late New York'],
] as const) {
  test.describe(label, () => {
    test.use({ timezoneId });
    test('QE02/QE09/QE10: predicts, applies, creates and edits the same leap day', async ({ page }) => {
      await page.clock.setFixedTime(new Date(instant));
      const [target] = await seedClients(page, label);
      await login(page, alice);
      const dialog = await openAdd(page, target.name);
      const calls: unknown[] = [];
      page.on('request', request => {
        if (new URL(request.url()).pathname === duration) calls.push(request.postDataJSON());
      });
      const input = dialog.getByRole('textbox', { name: 'Description' });
      await input.fill('a');
      await input.fill('ab');
      const prediction = await enterDescription(page, dialog, 'abc');
      const pair = await expectSuggestion(dialog, prediction);
      expect(calls).toEqual([{ description: 'abc', clientId: target.id, date }]);
      await expect(hours(dialog)).toHaveValue('');
      await dialog.getByRole('button', { name: /apply suggested/i }).click();
      await expect(hours(dialog)).toHaveValue(String(pair.predictedHours));
      const created = await save(page, dialog);
      expect(created.status()).toBe(201);
      expect(created.request().postDataJSON()).toEqual({
        clientId: target.id, description: 'abc', date, hours: pair.predictedHours, ...pair,
      });
      const displayed = row(page, 'abc');
      await expect(displayed.getByText('02/29/2024')).toBeVisible();
      await expect(displayed.getByText(`${pair.predictedHours} hours`)).toBeVisible();
      const added = (await list(page, alice)).find((item: { client_id: number }) => item.client_id === target.id);
      expect(Object.keys(added).sort()).toEqual([
        'client_id', 'client_name', 'created_at', 'date', 'description', 'hours', 'id',
        'predicted_hours', 'prediction_model_version', 'updated_at',
      ]);
      expect(added).toMatchObject({ predicted_hours: pair.predictedHours, prediction_model_version: version });
      expect(storedDate(added.date)).toBe(date);
      expect(await toLocalParts(page)).toEqual([29, timezoneId === 'Asia/Colombo' ? 23 : 20, timezoneId === 'Asia/Colombo' ? 30 : 0]);

      await displayed.getByRole('button').first().click();
      await hours(dialog).fill('3.25');
      const edit = await save(page, dialog, `${entries}/${added.id}`, 'PUT');
      expect(edit.status()).toBe(200);
      expect(edit.request().postDataJSON()).toEqual({ clientId: target.id, description: 'abc', date, hours: 3.25 });
      await expect(displayed.getByText('3.25 hours')).toBeVisible();
      const result = await report(page, target);
      expect(result.workEntries).toHaveLength(1);
      expect(result.workEntries[0]).toMatchObject({ hours: 3.25, predicted_hours: pair.predictedHours, prediction_model_version: version });
      expect(storedDate(result.workEntries[0].date)).toBe(date);
      await expect(row(page, 'abc').getByText('02/29/2024')).toBeVisible();

      const second = await openAdd(page, target.name);
      const unapplied = await expectSuggestion(second, await enterDescription(page, second, 'Unapplied synthetic audit'));
      await hours(second).fill('4');
      const saved = await save(page, second);
      expect(saved.status()).toBe(201);
      expect(saved.request().postDataJSON()).toEqual({
        clientId: target.id, description: 'Unapplied synthetic audit', date, hours: 4, ...unapplied,
      });
      await expect(row(page, 'Unapplied synthetic audit').getByText('4 hours')).toBeVisible();
      const persisted = (await list(page, alice)).find((item: { description: string }) => item.description === 'Unapplied synthetic audit');
      expect(persisted).toMatchObject({ predicted_hours: unapplied.predictedHours, prediction_model_version: version });
    });
  });
}

async function toLocalParts(page: import('@playwright/test').Page) {
  return page.evaluate(() => {
    const now = new Date();
    return [now.getDate(), now.getHours(), now.getMinutes()];
  });
}

test('QE05/QE10: shows inclusive accuracy, owned-client breakdown and Reports; empty and failure are distinct', async ({ page }) => {
  await page.clock.setFixedTime(new Date(fixedTime));
  const [x, y] = await seedClients(page, 'accuracy');
  const second = { id: await client(page, alice, 'Synthetic accuracy second'), name: 'Synthetic accuracy second' };
  for (const [email, clientId, actual] of [[alice, x.id, 2.5], [alice, x.id, 3], [alice, second.id, 3.25], [bob, y.id, 9]] as const) {
    const result = await page.request.post(entries, {
      headers: headers(email),
      data: { clientId, hours: actual, date, description: `Measurement ${actual}`, predictedHours: 2.5, predictionModelVersion: version },
    });
    expect(result.status()).toBe(201);
  }
  const capture = responseFor(page, accuracy);
  await login(page, alice);
  expect(await (await capture).json()).toEqual({
    count: 3, mae: 0.4167, withinHalfHourRate: 0.6667, toleranceHours: 0.5, modelVersion: null,
    byClient: [
      { clientId: x.id, count: 2, mae: 0.25, withinHalfHourRate: 1 },
      { clientId: second.id, count: 1, mae: 0.75, withinHalfHourRate: 0 },
    ],
  });
  for (const value of ['3', '0.42h', '67%']) await expect(card(page).getByText(value, { exact: true })).toBeVisible();
  const reportData = await report(page, x);
  expect(reportData).toMatchObject({ totalHours: 5.5, entryCount: 2 });
  expect(reportData.workEntries.every((entry: { predicted_hours: number }) => entry.predicted_hours === 2.5)).toBe(true);
  await expect(page.getByText('5.50', { exact: true })).toBeVisible();
  await expect(row(page, 'Measurement 2.5').getByText('2.50h', { exact: true })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: x.name }).getByText('100%', { exact: true })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: second.name }).getByText('0%', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Logout' }).click();
  await expect(page).toHaveURL(/\/login$/);
  const empty = responseFor(page, accuracy);
  await login(page, carol);
  expect(await (await empty).json()).toEqual({
    count: 0, mae: null, withinHalfHourRate: null, toleranceHours: 0.5, modelVersion: null, byClient: [],
  });
  await expect(card(page).getByText('No predictions yet')).toBeVisible();
  await expect(card(page).getByText(/0\.00h|0%|NaN/)).toHaveCount(0);
  mode('accuracy-error');
  const failure = responseFor(page, accuracy);
  await page.reload();
  expect((await failure).status()).toBe(503);
  await expect(card(page).getByText('Prediction accuracy is unavailable')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await expect(page.getByText('Total Hours', { exact: true })).toBeVisible();
});
