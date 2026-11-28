import { expect, type APIRequestContext, type Page, type TestInfo } from '@playwright/test';

/** Unique suffix so every test run creates its own, non-colliding data. */
export function uniqueId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Today's date as rendered in the work entries table (yyyy-MM-dd, local time). */
export function todayIso(): string {
  const now = new Date();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${mm}-${dd}`;
}

/**
 * Seed a client for the given user straight through the API.
 * Work entries require a client, but creating one is not part of the flow under test.
 * Goes through the frontend's `/api` proxy (the `baseURL`) so it hits the same backend as the browser.
 */
export async function createClientViaApi(
  request: APIRequestContext,
  email: string,
  name: string,
): Promise<void> {
  const response = await request.post('/api/clients', {
    headers: { 'x-user-email': email },
    data: { name },
  });
  expect(response.status(), await response.text()).toBe(201);
}

/** Log in through the UI (the app only asks for an email address). */
export async function loginViaUi(page: Page, email: string): Promise<void> {
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Time Tracker' })).toBeVisible();
  await page.getByLabel('Email Address').fill(email);
  await page.getByRole('button', { name: 'Log In' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole('banner').getByText(email)).toBeVisible();
}

/** Navigate to the Work Entries page via the side navigation. */
export async function openWorkEntries(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Work Entries' }).click();
  await expect(page).toHaveURL(/\/work-entries$/);
  await expect(page.getByRole('heading', { name: 'Work Entries', level: 4 })).toBeVisible();
}

/** Attach a full-page screenshot to the test report (evidence for key moments). */
export async function snap(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  const path = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ path, fullPage: true });
  await testInfo.attach(name, { path, contentType: 'image/png' });
}
