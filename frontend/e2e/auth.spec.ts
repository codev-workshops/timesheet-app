import { test, expect } from '@playwright/test';
import { uniqueEmail } from './helpers';

test.describe('Authentication', () => {
  test('visiting / redirects to /login, email login lands on /dashboard, and logout returns to /login', async ({
    page,
  }) => {
    const email = uniqueEmail('auth');

    await page.goto('/');
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('heading', { name: 'Time Tracker' })).toBeVisible();

    await page.getByLabel('Email Address').fill(email);
    await page.getByRole('button', { name: 'Log In' }).click();

    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
    await expect(page.getByText(email)).toBeVisible();

    const storedEmail = await page.evaluate(() => window.localStorage.getItem('userEmail'));
    expect(storedEmail).toBe(email);

    await page.getByRole('button', { name: 'Logout' }).click();

    await expect(page).toHaveURL(/\/login$/);
    const clearedEmail = await page.evaluate(() => window.localStorage.getItem('userEmail'));
    expect(clearedEmail).toBeNull();
  });
});
