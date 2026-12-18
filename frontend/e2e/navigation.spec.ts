import { test, expect } from '@playwright/test';
import { authenticateViaApi, uniqueEmail } from './helpers';

test.describe('Navigation and route protection', () => {
  for (const protectedPath of ['/dashboard', '/clients', '/work-entries', '/reports']) {
    test(`unauthenticated visit to ${protectedPath} redirects to /login`, async ({ page }) => {
      await page.goto(protectedPath);
      await expect(page).toHaveURL(/\/login$/);
      await expect(page.getByRole('button', { name: 'Log In' })).toBeVisible();
    });
  }

  test('authenticated user can navigate between pages via sidebar', async ({ page, request }) => {
    const email = uniqueEmail('nav');
    await authenticateViaApi(page, request, email);

    await page.goto('/dashboard');
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();

    await page.getByRole('button', { name: 'Clients' }).click();
    await expect(page).toHaveURL(/\/clients$/);
    await expect(page.getByRole('heading', { name: 'Clients' })).toBeVisible();

    await page.getByRole('button', { name: 'Work Entries' }).click();
    await expect(page).toHaveURL(/\/work-entries$/);
    await expect(page.getByRole('heading', { name: 'Work Entries' })).toBeVisible();

    await page.getByRole('button', { name: 'Reports' }).click();
    await expect(page).toHaveURL(/\/reports$/);
    await expect(page.getByRole('heading', { name: 'Reports' })).toBeVisible();
  });
});
