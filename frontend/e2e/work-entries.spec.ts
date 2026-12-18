import { test, expect } from '@playwright/test';
import { authenticateViaApi, createClientViaApi, uniqueEmail } from './helpers';

test.describe('Work entries management', () => {
  test('create, edit, and delete a work entry for a client', async ({ page, request }) => {
    const email = uniqueEmail('entries');
    await authenticateViaApi(page, request, email);
    await createClientViaApi(request, email, {
      name: 'Globex Industries',
      department: 'Product',
    });

    await page.goto('/work-entries');
    await expect(page.getByRole('heading', { name: 'Work Entries' })).toBeVisible();

    // Create work entry
    await page.getByRole('button', { name: 'Add Work Entry' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    await dialog.getByRole('combobox', { name: 'Client' }).click();
    await page.getByRole('option', { name: 'Globex Industries' }).click();

    await dialog.getByLabel('Hours').fill('4.5');

    // Set explicit date via MUI X DatePicker accessible sections
    await dialog.getByRole('spinbutton', { name: 'Month' }).fill('06');
    await dialog.getByRole('spinbutton', { name: 'Day' }).fill('15');
    await dialog.getByRole('spinbutton', { name: 'Year' }).fill('2026');

    await dialog.getByLabel('Description').fill('Implemented API endpoints');
    await dialog.getByRole('button', { name: 'Create' }).click();

    await expect(dialog).toBeHidden();

    const entryRow = page.getByRole('row', { name: /Globex Industries/ });
    await expect(entryRow).toBeVisible();
    await expect(entryRow).toContainText('4.5 hours');
    await expect(entryRow).toContainText('Implemented API endpoints');

    // Edit work entry
    await entryRow.getByRole('button', { name: 'Edit work entry' }).click();
    await expect(dialog).toBeVisible();

    await dialog.getByLabel('Hours').fill('6');
    await dialog.getByLabel('Description').fill('Implemented API endpoints and tests');
    await dialog.getByRole('button', { name: 'Update' }).click();

    await expect(dialog).toBeHidden();

    const updatedRow = page.getByRole('row', { name: /Globex Industries/ });
    await expect(updatedRow).toContainText('6 hours');
    await expect(updatedRow).toContainText('Implemented API endpoints and tests');

    // Delete work entry
    page.once('dialog', (confirmDialog) => confirmDialog.accept());
    await updatedRow.getByRole('button', { name: 'Delete work entry' }).click();

    await expect(updatedRow).toBeHidden();
    await expect(
      page.getByText('No work entries found. Add your first work entry to get started.'),
    ).toBeVisible();
  });
});
