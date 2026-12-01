import { expect, test } from '@playwright/test';

const USER_EMAIL = process.env.E2E_USER_EMAIL || 'demo@example.com';

test('predicts, applies and submits a work entry duration', async ({ page }) => {
  const description = `Implement CSV export feature for billing portal (e2e ${Date.now()})`;

  await page.goto('/login');
  await page.getByLabel('Email Address').fill(USER_EMAIL);
  await page.getByRole('button', { name: 'Log In' }).click();
  await expect(page).toHaveURL(/\/dashboard/);

  await page.goto('/work-entries');
  await page.getByRole('button', { name: 'Add Work Entry' }).click();
  const dialog = page.getByRole('dialog');

  const predictButton = dialog.getByRole('button', { name: 'Predict' });
  await expect(predictButton).toBeDisabled();

  await dialog.getByRole('combobox', { name: 'Client' }).click();
  await page.getByRole('option', { name: 'Acme Corp' }).click();
  await dialog.getByLabel('Description').fill(description);
  await expect(predictButton).toBeEnabled();

  const predictResponse = page.waitForResponse('**/api/work-entries/predict-duration');
  await predictButton.click();
  const body = await (await predictResponse).json();
  expect(body.source).toBe('model');
  expect(body.predictedHours).toBeGreaterThan(0);
  expect(body.predictedHours).toBeLessThanOrEqual(24);

  const prediction = dialog.getByTestId('predicted-hours');
  await expect(prediction).toContainText(`Predicted: ${body.predictedHours} hours`);
  await prediction.getByRole('button', { name: 'Apply' }).click();
  await expect(dialog.getByLabel('Hours')).toHaveValue(String(body.predictedHours));

  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(dialog).toBeHidden();

  const row = page.getByRole('row').filter({ hasText: description });
  await expect(row).toBeVisible();
  await expect(row).toContainText(`${body.predictedHours} hours`);
});
