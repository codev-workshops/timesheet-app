import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  workers: 1,
  use: { baseURL: 'http://localhost:5173', timezoneId: 'America/New_York' },
  webServer: [
    {
      command: 'node synthetic-backend.cjs',
      url: 'http://localhost:3001/health',
    },
    {
      command: 'npm --prefix ../frontend run dev -- --port 5173 --strictPort',
      url: 'http://localhost:5173',
    },
  ],
});
