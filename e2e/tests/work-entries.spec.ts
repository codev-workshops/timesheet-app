import { test, expect } from '@playwright/test';

test.describe('Work Entries E2E workflow', () => {
  test('login, create client, and create/edit/delete a work entry', async ({ page }) => {
    const uniqueEmail = `e2e-work-entries-${Date.now()}@example.com`;
    const clientName = 'Acme Corp';
    const initialHours = '4.5';
    const initialDescription = 'Initial sprint implementation';
    const updatedHours = '6.25';
    const updatedDescription = 'Updated sprint implementation and code review';

    // 1. Login with email-only auth -> lands on /dashboard
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'Time Tracker' })).toBeVisible();
    await page.getByLabel(/Email Address/i).fill(uniqueEmail);
    await page.getByRole('button', { name: 'Log In' }).click();
    await expect(page).toHaveURL(/\/dashboard/);

    // 2. Prerequisite: create a client via the Clients page UI
    await page.locator('.MuiDrawer-docked').getByText('Clients').click();
    await expect(page).toHaveURL(/\/clients/);
    await expect(page.getByRole('heading', { name: 'Clients' })).toBeVisible();

    await page.getByRole('button', { name: 'Add Client' }).click();
    const clientDialog = page.getByRole('dialog');
    await expect(clientDialog.getByText('Add New Client')).toBeVisible();
    await clientDialog.getByLabel(/Client Name/i).fill(clientName);
    await clientDialog.getByLabel(/Department/i).fill('Engineering');
    await clientDialog.getByLabel(/Description/i).fill('E2E test client');
    await clientDialog.getByRole('button', { name: 'Create' }).click();

    await expect(clientDialog).toBeHidden();
    await expect(page.locator('tbody tr', { hasText: clientName })).toBeVisible();

    // 3. Navigate to Work Entries and create a work entry
    await page.locator('.MuiDrawer-docked').getByText('Work Entries').click();
    await expect(page).toHaveURL(/\/work-entries/);
    await expect(page.getByRole('heading', { name: 'Work Entries' })).toBeVisible();

    await page.getByRole('button', { name: 'Add Work Entry' }).click();
    const entryDialog = page.getByRole('dialog');
    await expect(entryDialog.getByText('Add New Work Entry')).toBeVisible();

    // Select client from MUI Select
    await entryDialog.getByRole('combobox').click();
    await page.getByRole('option', { name: clientName }).click();

    // Enter hours
    await entryDialog.getByLabel(/Hours/i).fill(initialHours);

    // Pick a date via the MUI DatePicker calendar popover
    await entryDialog.getByRole('button', { name: /Choose date/i }).click();
    const calendarGrid = page.getByRole('grid');
    await expect(calendarGrid).toBeVisible();
    await calendarGrid.getByRole('gridcell', { name: '15', exact: true }).click();

    // Enter description and submit
    await entryDialog.getByLabel(/Description/i).fill(initialDescription);
    await entryDialog.getByRole('button', { name: 'Create' }).click();

    await expect(entryDialog).toBeHidden();

    // Verify new entry appears in the table
    const createdRow = page.locator('tbody tr', { hasText: initialDescription });
    await expect(createdRow).toBeVisible();
    await expect(createdRow).toContainText(clientName);
    await expect(createdRow).toContainText(`${initialHours} hours`);

    // 4. Edit the work entry and verify updated values
    await createdRow.locator('button', { has: page.getByTestId('EditIcon') }).click();
    await expect(entryDialog).toBeVisible();
    await expect(entryDialog.getByText('Edit Work Entry')).toBeVisible();
    await expect(entryDialog.getByLabel(/Hours/i)).toHaveValue(initialHours);
    await expect(entryDialog.getByLabel(/Description/i)).toHaveValue(initialDescription);

    await entryDialog.getByLabel(/Hours/i).fill(updatedHours);
    await entryDialog.getByLabel(/Description/i).fill(updatedDescription);
    await entryDialog.getByRole('button', { name: 'Update' }).click();

    await expect(entryDialog).toBeHidden();

    const updatedRow = page.locator('tbody tr', { hasText: updatedDescription });
    await expect(updatedRow).toBeVisible();
    await expect(updatedRow).toContainText(clientName);
    await expect(updatedRow).toContainText(`${updatedHours} hours`);
    await expect(page.locator('tbody tr', { hasText: initialDescription })).toHaveCount(0);

    // 5. Delete the work entry, accepting window.confirm, and verify removal
    let confirmMessage = '';
    page.once('dialog', async (dialog) => {
      expect(dialog.type()).toBe('confirm');
      confirmMessage = dialog.message();
      await dialog.accept();
    });

    await updatedRow.locator('button', { has: page.getByTestId('DeleteIcon') }).click();

    await expect(page.locator('tbody tr', { hasText: updatedDescription })).toHaveCount(0);
    expect(confirmMessage).toContain(clientName);
    expect(confirmMessage).toContain(updatedHours);
    await expect(
      page.getByText('No work entries found. Add your first work entry to get started.')
    ).toBeVisible();
  });
});
