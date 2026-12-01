import { defineConfig } from '@playwright/test';

const live = process.env.COD20_LIVE === '1';
if (live) process.env.PLAYWRIGHT_NO_COPY_PROMPT = '1';
const stubPort = live ? 3002 : 3001;
const stubUi = live ? 5174 : 5173;

export default defineConfig({
  testDir: './tests',
  workers: 1,
  timeout: live ? 60_000 : 30_000,
  retries: 0,
  reporter: live ? [['list'], ['html', { open: 'never' }]] : 'list',
  projects: [
    {
      name: 'stubbed',
      testIgnore: '**/live-*.spec.ts',
      use: { baseURL: `http://localhost:${stubUi}`, timezoneId: 'America/New_York' },
    },
    ...(live ? [{
      name: 'live',
      testMatch: '**/live-*.spec.ts',
      use: { baseURL: 'http://localhost:5173', timezoneId: 'America/New_York', trace: 'off' as const, video: 'off' as const, screenshot: 'off' as const },
    }] : []),
  ],
  webServer: [
    {
      command: 'node synthetic-backend.cjs',
      env: { PORT: String(stubPort) },
      url: `http://localhost:${stubPort}/health`,
    },
    {
      command: live
        ? `node frontend.cjs ${stubUi} http://localhost:${stubPort}`
        : 'npm --prefix ../frontend run dev -- --port 5173 --strictPort',
      url: `http://localhost:${stubUi}`,
    },
    ...(live ? [{
      command: 'node frontend.cjs 5173 http://127.0.0.1:3001',
      url: 'http://localhost:5173',
    }] : []),
  ],
});
