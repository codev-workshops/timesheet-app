const { defineConfig, devices } = require('@playwright/test');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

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
      env: {
        PORT: '3001',
        NODE_ENV: 'test',
        DATABASE_PATH: ':memory:',
        SERVE_STATIC: 'false',
        JWT_SECRET: randomBytes(32).toString('hex')
      },
      url: 'http://localhost:3001/health'
    },
    {
      command: 'npm run dev -- --port 5173 --strictPort',
      cwd: path.resolve(__dirname, '../frontend'),
      env: { VITE_API_URL: '' },
      url: 'http://localhost:5173'
    }
  ]
});
