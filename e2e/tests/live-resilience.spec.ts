import { expect, test } from '@playwright/test';
import { performance } from 'node:perf_hooks';
import { compose, mode, version } from '../live-fixture.cjs';
import {
  alice, chip, duration, enterDescription, entries, expectNoSuggestion, expectSuggestion, fixedTime, headers, hours,
  list, login, openAdd, responseFor, row, save, seedClients, unavailable,
} from './live-support';

test.beforeEach(() => mode('normal'));
test.afterEach(() => mode('normal'));

test('QE01: Compose service is healthy on the approved bundle without a published ML port', async () => {
  const services = compose('ps', '--format', 'json').trim().split('\n').flatMap(line => JSON.parse(line));
  expect(services.map(({ Service, Health }: { Service: string; Health: string }) => ({ Service, Health }))
    .sort((a, b) => a.Service.localeCompare(b.Service))).toEqual([
    { Service: 'backend', Health: 'healthy' }, { Service: 'ml-serving', Health: 'healthy' },
  ]);
  const ml = services.find(({ Service }: { Service: string }) => Service === 'ml-serving');
  expect((ml.Publishers ?? []).every(({ PublishedPort }: { PublishedPort: number }) => !PublishedPort)).toBe(true);
  const health = compose('exec', '-T', 'ml-serving', 'python', '-c',
    "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:8000/health').read().decode())");
  expect(JSON.parse(health)).toEqual({ status: 'ok', model_version: version });
});

test('QE03: proxy failures are sanitized; manual validation and CRUD survive, then service recovers', async ({ page }) => {
  test.setTimeout(120_000);
  await page.clock.install({ time: new Date(fixedTime) });
  const [target] = await seedClients(page, 'fallback');
  await login(page, alice);
  const dialog = page.getByRole('dialog');
  const calls: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname === duration) calls.push(request.postDataJSON().description);
  });
  await openAdd(page, target.name);
  await expectSuggestion(dialog, await enterDescription(page, dialog, 'Synthetic ready'));
  compose('stop', '-t', '2', 'ml-serving');
  try {
    for (const [name, text] of [
      ['normal', 'Synthetic service stopped'],
      ['bad-url', 'Synthetic invalid destination'],
      ['delayed', 'Synthetic delayed inference'],
      ['missing-url', 'Synthetic missing service location'],
      ['missing-secret', 'Synthetic missing service configuration'],
      ['off', 'Synthetic feature disabled'],
    ]) {
      mode(name);
      const response = await enterDescription(page, dialog, text);
      expect(response.status()).toBe(503);
      expect(await response.json()).toEqual(unavailable);
      const timing = response.request().timing();
      expect(timing.responseEnd).toBeGreaterThanOrEqual(name === 'delayed' ? 350 : 0);
      expect(timing.responseEnd).toBeLessThanOrEqual(2_000);
      await page.clock.runFor(1_100);
      await expectNoSuggestion(dialog);
      await expect(hours(dialog)).toBeEditable();
      await expect(hours(dialog)).toHaveValue('');
      expect(calls.filter(description => description === text)).toHaveLength(1);
      const unusable = await hours(dialog).evaluate(input => (input as HTMLInputElement).validity.valueMissing);
      expect(unusable).toBe(true);
      await dialog.getByRole('button', { name: 'Create' }).click();
      await expect(dialog).toBeVisible();
      await hours(dialog).fill('3');
      const created = await save(page, dialog);
      expect(created.status()).toBe(201);
      expect(created.request().postDataJSON()).not.toHaveProperty('predictedHours');
      const added = (await list(page, alice)).find((item: { client_id: number }) => item.client_id === target.id);
      expect(added).toMatchObject({ predicted_hours: null, prediction_model_version: null });
      const visible = row(page, text);
      await expect(visible.getByText('3 hours')).toBeVisible();
      await visible.getByRole('button').first().click();
      await hours(dialog).fill('4');
      const updated = await save(page, dialog, `${entries}/${added.id}`, 'PUT');
      expect(updated.status()).toBe(200);
      expect(updated.request().postDataJSON()).not.toHaveProperty('predictionModelVersion');
      await expect(visible.getByText('4 hours')).toBeVisible();
      page.once('dialog', confirm => confirm.accept());
      const deletion = responseFor(page, `${entries}/${added.id}`, 'DELETE');
      await visible.getByRole('button').last().click();
      expect((await deletion).ok()).toBe(true);
      await expect(visible).toHaveCount(0);
      expect((await list(page, alice)).some((entry: { id: number }) => entry.id === added.id)).toBe(false);
      await openAdd(page, target.name);
    }

    mode('normal');
    const stopped = await enterDescription(page, dialog, 'Synthetic before restart');
    expect(stopped.status()).toBe(503);
    await expectNoSuggestion(dialog);
  } finally {
    mode('normal');
    compose('up', '-d', '--wait', 'ml-serving');
  }
  await expectSuggestion(dialog, await enterDescription(page, dialog, 'Synthetic after restart'));
});

test('QE04: a limited caller cannot rotate forwarding headers and the browser honors Retry-After', async ({ page }) => {
  await page.clock.install({ time: new Date(fixedTime) });
  const [target] = await seedClients(page, 'throttle');
  await login(page, alice);
  mode('low-limit');
  const dialog = await openAdd(page, target.name);
  await expectSuggestion(dialog, await enterDescription(page, dialog, 'Synthetic quota one'));
  await expectSuggestion(dialog, await enterDescription(page, dialog, 'Synthetic quota two'));
  let calls = 0;
  page.on('request', request => { if (new URL(request.url()).pathname === duration) calls++; });
  const denied = await enterDescription(page, dialog, 'Synthetic quota three');
  expect(denied.status()).toBe(429);
  const retry = denied.headers()['retry-after'];
  expect(retry).toMatch(/^[1-9]\d*$/);
  await expectNoSuggestion(dialog);
  const forwarded = await page.request.post(duration, {
    headers: { ...headers(alice), 'x-forwarded-for': '192.0.2.10', forwarded: 'for=198.51.100.11' },
    data: { description: 'Synthetic forwarded quota' },
  });
  expect(forwarded.status()).toBe(429);

  const input = dialog.getByRole('textbox', { name: 'Description' });
  await input.fill('Synthetic quota changed');
  await page.clock.runFor(550);
  await input.fill('Synthetic quota three');
  await page.clock.runFor(550);
  expect(calls).toBe(1);
  await expect(dialog.getByText(chip)).toHaveCount(0);
  // The server's real fixed window must expire too, not just the simulated browser cooldown.
  await new Promise(resolve => setTimeout(resolve, Number(retry) * 1000));
  await page.clock.runFor(Number(retry) * 1000);
  await expectSuggestion(dialog, await enterDescription(page, dialog, 'Synthetic quota recovered'));
  expect(calls).toBe(2);
});

test('AC7: live chip timing after the last keystroke (informative)', async ({ page }) => {
  test.setTimeout(60_000);
  await page.clock.setFixedTime(new Date(fixedTime));
  const [target] = await seedClients(page, 'timing');
  await login(page, alice);
  const dialog = await openAdd(page, target.name);
  const samples: number[] = [];
  for (let i = 0; i < 20; i++) {
    const start = performance.now();
    const suggestion = await enterDescription(page, dialog, `Synthetic timing sample ${i}`);
    await expectSuggestion(dialog, suggestion);
    samples.push(performance.now() - start);
  }
  const p95 = samples.sort((a, b) => a - b)[18];
  test.info().annotations.push({ type: 'timing', description: `n=20 p95=${p95.toFixed(1)}ms target=800ms` });
  expect(p95).toBeLessThanOrEqual(1600);
});
