import { test, expect } from '@playwright/test';
import { authenticateViaApi, uniqueEmail } from './helpers';

test.describe('Clients management', () => {
  test('create, edit, and delete a client', async ({ page, request }) => {
    const email = uniqueEmail('clients');
    await authenticateViaApi(page, request, email);

    await page.goto('/clients');
    await expect(page.getByRole('heading', { name: 'Clients' })).toBeVisible();

    // Create client
    await page.getByRole('button', { name: 'Add Client' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    await dialog.getByLabel('Client Name').fill('Acme Corp');
    await dialog.getByLabel('Department').fill('Engineering');
    await dialog.getByLabel('Email').fill('billing@acme.example.com');
    await dialog.getByLabel('Description').fill('Primary enterprise client');
    await dialog.getByRole('button', { name: 'Create' }).click();

    await expect(dialog).toBeHidden();

    const createdRow = page.getByRole('row', { name: /Acme Corp/ });
    await expect(createdRow).toBeVisible();
    await expect(createdRow).toContainText('Engineering');
    await expect(createdRow).toContainText('billing@acme.example.com');
    await expect(createdRow).toContainText('Primary enterprise client');

    // Edit client
    await createdRow.getByRole('button', { name: 'Edit Acme Corp' }).click();
    await expect(dialog).toBeVisible();

    await dialog.getByLabel('Client Name').fill('Acme Global');
    await dialog.getByLabel('Department').fill('Platform');
    await dialog.getByLabel('Email').fill('ops@acme.example.com');
    await dialog.getByLabel('Description').fill('Updated enterprise description');
    await dialog.getByRole('button', { name: 'Update' }).click();

    await expect(dialog).toBeHidden();

    const updatedRow = page.getByRole('row', { name: /Acme Global/ });
    await expect(updatedRow).toBeVisible();
    await expect(updatedRow).toContainText('Platform');
    await expect(updatedRow).toContainText('ops@acme.example.com');
    await expect(updatedRow).toContainText('Updated enterprise description');

    // Delete client
    page.once('dialog', (confirmDialog) => confirmDialog.accept());
    await updatedRow.getByRole('button', { name: 'Delete Acme Global' }).click();

    await expect(updatedRow).toBeHidden();
    await expect(
      page.getByText('No clients found. Create your first client to get started.'),
    ).toBeVisible();
  });
});
