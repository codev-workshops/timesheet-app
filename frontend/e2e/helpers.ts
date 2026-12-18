import { expect, type APIRequestContext, type Page } from '@playwright/test';

const API_BASE = 'http://localhost:3001';

export function uniqueEmail(prefix: string): string {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  return `${prefix}-${suffix}@example.com`;
}

export async function authenticateViaApi(
  page: Page,
  request: APIRequestContext,
  email: string,
): Promise<void> {
  const response = await request.post(`${API_BASE}/api/auth/login`, {
    data: { email },
  });
  expect(response.ok()).toBeTruthy();

  await page.addInitScript((userEmail: string) => {
    window.localStorage.setItem('userEmail', userEmail);
  }, email);
}

export interface SeededClient {
  id: number;
  name: string;
  description?: string | null;
  department?: string | null;
  email?: string | null;
}

export async function createClientViaApi(
  request: APIRequestContext,
  email: string,
  data: { name: string; description?: string; department?: string; email?: string },
): Promise<SeededClient> {
  const response = await request.post(`${API_BASE}/api/clients`, {
    headers: { 'x-user-email': email },
    data,
  });
  expect(response.status()).toBe(201);
  const body = (await response.json()) as { client: SeededClient };
  return body.client;
}

export async function createWorkEntryViaApi(
  request: APIRequestContext,
  email: string,
  data: { clientId: number; hours: number; description?: string; date: string },
): Promise<{ id: number }> {
  const response = await request.post(`${API_BASE}/api/work-entries`, {
    headers: { 'x-user-email': email },
    data,
  });
  expect(response.status()).toBe(201);
  const body = (await response.json()) as { workEntry: { id: number } };
  return body.workEntry;
}
