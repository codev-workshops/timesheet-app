import { test, expect } from '@playwright/test';
import {
  authenticateViaApi,
  createClientViaApi,
  createWorkEntryViaApi,
  uniqueEmail,
} from './helpers';

test.describe('Reports', () => {
  test('generates a client report with expected totals and work entries', async ({
    page,
    request,
  }) => {
    const email = uniqueEmail('reports');
    await authenticateViaApi(page, request, email);

    const client = await createClientViaApi(request, email, {
      name: 'Initech LLC',
      department: 'Consulting',
    });

    await createWorkEntryViaApi(request, email, {
      clientId: client.id,
      hours: 3.5,
      description: 'Architecture discovery',
      date: '2026-05-10',
    });
    await createWorkEntryViaApi(request, email, {
      clientId: client.id,
      hours: 4.5,
      description: 'Sprint implementation',
      date: '2026-05-11',
    });

    await page.goto('/reports');
    await expect(page.getByRole('heading', { name: 'Reports' })).toBeVisible();

    await page.getByRole('combobox', { name: 'Select Client' }).click();
    await page.getByRole('option', { name: 'Initech LLC' }).click();

    await expect(page.getByTestId('report-total-hours')).toHaveText('8.00');
    await expect(page.getByTestId('report-total-entries')).toHaveText('2');
    await expect(page.getByTestId('report-avg-hours')).toHaveText('4.00');

    await expect(page.getByRole('row', { name: /Architecture discovery/ })).toContainText(
      '3.5 hours',
    );
    await expect(page.getByRole('row', { name: /Sprint implementation/ })).toContainText(
      '4.5 hours',
    );
  });
});
