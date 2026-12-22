import { test, expect, type Page } from '@playwright/test';
import { createClientViaApi, loginViaUi, openWorkEntries, snap, todayIso, uniqueId } from './helpers';

function entryDialog(page: Page) {
  return page.getByRole('dialog');
}

test.describe('Work entries', () => {
  let email: string;
  let clientName: string;

  test.beforeEach(async ({ page, request }) => {
    const id = uniqueId();
    // A fresh user per test keeps tests independent: data is scoped by user email.
    email = `e2e-${id}@example.com`;
    clientName = `E2E Client ${id}`;

    await createClientViaApi(request, email, clientName);
    await loginViaUi(page, email);
    await openWorkEntries(page);
  });

  test('create, verify, edit and delete a work entry', async ({ page }, testInfo) => {
    const description = `E2E entry ${uniqueId()}`;
    const updatedDescription = `${description} (edited)`;

    await expect(page.getByText('No work entries found.')).toBeVisible();

    await test.step('create a work entry', async () => {
      await page.getByRole('button', { name: 'Add Work Entry' }).click();
      const dialog = entryDialog(page);
      await expect(dialog.getByRole('heading', { name: 'Add New Work Entry' })).toBeVisible();

      await dialog.getByRole('combobox', { name: 'Client' }).click();
      await page.getByRole('option', { name: clientName }).click();
      await dialog.getByLabel('Hours').fill('3.5');
      await dialog.getByRole('textbox', { name: 'Description' }).fill(description);
      await dialog.getByRole('button', { name: 'Create' }).click();

      await expect(dialog).toBeHidden();
    });

    await test.step('verify it appears in the list', async () => {
      const row = page.getByRole('row').filter({ hasText: description });
      await expect(row).toHaveCount(1);
      await expect(row.getByRole('cell', { name: clientName })).toBeVisible();
      await expect(row.getByText(todayIso())).toBeVisible();
      await expect(row.getByText('3.5 hours')).toBeVisible();
      await expect(page.getByText('No work entries found.')).toBeHidden();
      await snap(page, testInfo, '01-entry-created');
    });

    await test.step('edit the work entry', async () => {
      const row = page.getByRole('row').filter({ hasText: description });
      await row.getByRole('button', { name: 'Edit work entry' }).click();

      const dialog = entryDialog(page);
      await expect(dialog.getByRole('heading', { name: 'Edit Work Entry' })).toBeVisible();
      // The form is pre-filled with the existing values.
      await expect(dialog.getByRole('combobox', { name: 'Client' })).toHaveText(clientName);
      await expect(dialog.getByLabel('Hours')).toHaveValue('3.5');
      await expect(dialog.getByRole('textbox', { name: 'Description' })).toHaveValue(description);

      await dialog.getByLabel('Hours').fill('6');
      await dialog.getByRole('textbox', { name: 'Description' }).fill(updatedDescription);
      await dialog.getByRole('button', { name: 'Update' }).click();
      await expect(dialog).toBeHidden();

      const updatedRow = page.getByRole('row').filter({ hasText: updatedDescription });
      await expect(updatedRow).toHaveCount(1);
      await expect(updatedRow.getByText('6 hours')).toBeVisible();
      await expect(updatedRow.getByText(todayIso())).toBeVisible();
      await expect(page.getByText('3.5 hours')).toBeHidden();
      await snap(page, testInfo, '02-entry-edited');
    });

    await test.step('delete the work entry', async () => {
      const row = page.getByRole('row').filter({ hasText: updatedDescription });

      await row.getByRole('button', { name: 'Delete work entry' }).click();
      const confirmDialog = page.getByRole('dialog');
      await expect(confirmDialog).toContainText(`6 hour entry for ${clientName}`);
      await confirmDialog.getByRole('button', { name: 'Delete' }).click();
      await expect(confirmDialog).toBeHidden();

      await expect(row).toHaveCount(0);
      await expect(page.getByText('No work entries found.')).toBeVisible();
      await snap(page, testInfo, '03-entry-deleted');
    });

    await test.step('deletion persists after reload', async () => {
      const entriesResponse = page.waitForResponse(
        (response) => new URL(response.url()).pathname === '/api/work-entries' && response.request().method() === 'GET',
      );
      await page.reload();
      expect((await entriesResponse).ok()).toBe(true);
      await expect(page.getByRole('heading', { name: 'Work Entries', level: 2 })).toBeVisible();
      await expect(page.getByText('No work entries found.')).toBeVisible();
      await expect(page.getByText(updatedDescription)).toBeHidden();
    });
  });

  test('submitting an empty form is blocked by required-field validation', async ({ page }, testInfo) => {
    await page.getByRole('button', { name: 'Add Work Entry' }).click();
    const dialog = entryDialog(page);
    await expect(dialog.getByRole('heading', { name: 'Add New Work Entry' })).toBeVisible();

    await dialog.getByRole('button', { name: 'Create' }).click();

    // Native constraint validation keeps the dialog open and flags the required Hours field.
    const hours = dialog.getByLabel('Hours');
    await expect(dialog).toBeVisible();
    expect(await hours.evaluate((el: HTMLInputElement) => el.validity.valueMissing)).toBe(true);
    expect(await hours.evaluate((el: HTMLInputElement) => el.validationMessage)).not.toBe('');
    await expect(hours).toBeFocused();
    await snap(page, testInfo, 'empty-form-blocked');

    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('No work entries found.')).toBeVisible();
  });

  test('submitting without selecting a client shows a validation error', async ({ page }, testInfo) => {
    const description = `E2E no-client ${uniqueId()}`;

    await page.getByRole('button', { name: 'Add Work Entry' }).click();
    const dialog = entryDialog(page);
    await dialog.getByLabel('Hours').fill('2');
    await dialog.getByRole('textbox', { name: 'Description' }).fill(description);
    await dialog.getByRole('button', { name: 'Create' }).click();

    // The error is shown inside the dialog, where the user can actually see it.
    await expect(dialog.getByRole('alert')).toHaveText('Please select a client');
    // Nothing was saved: the dialog stays open with the user's input intact.
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel('Hours')).toHaveValue('2');
    await snap(page, testInfo, 'missing-client-error');

    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('No work entries found.')).toBeVisible();
    await expect(page.getByText(description)).toBeHidden();
  });
});
