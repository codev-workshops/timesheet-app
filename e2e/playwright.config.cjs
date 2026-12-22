const { defineConfig, devices } = require('@playwright/test');
const path = require('node:path');

module.exports = defineConfig({
  testDir: './tests',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'http://localhost:5173',
    trace: 'retain-on-failure'
  },
  webServer: [
    {
      command: 'npm start',
      cwd: path.resolve(__dirname, '../backend'),
      env: { PORT: '3001' },
      url: 'http://localhost:3001/health'
    },
    {
      command: 'npm run dev -- --port 5173 --strictPort',
      cwd: path.resolve(__dirname, '../frontend'),
      url: 'http://localhost:5173'
    }
  ]
});
