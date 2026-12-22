const { defineConfig, devices } = require('@playwright/test');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

const databaseUrl = process.env.E2E_DATABASE_URL;
const deployedUrl = process.env.E2E_BASE_URL;
const oidc = process.env.E2E_AUTH_MODE === 'oidc';
const issuer = 'http://localhost:3010';
const baseUrl = 'http://localhost:5173';
const sso = {
  OIDC_ISSUER_URL: issuer,
  OIDC_CLIENT_ID: 'localplaywright',
  OIDC_CLIENT_SECRET: randomBytes(32).toString('hex'),
  OIDC_REDIRECT_URI: `${baseUrl}/api/auth/oidc/callback`
};
if (!deployedUrl && !databaseUrl) throw new Error('Set E2E_BASE_URL, E2E_DATABASE_URL, or run npm run test:e2e');

module.exports = defineConfig({
  testDir: './tests',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: deployedUrl || baseUrl,
    trace: 'retain-on-failure'
  },
  webServer: deployedUrl ? undefined : [
    ...(oidc ? [{
      command: 'node oidc-provider.cjs',
      url: `${issuer}/.well-known/openid-configuration`
    }] : []),
    {
      command: 'npm start',
      cwd: path.resolve(__dirname, '../backend'),
      env: {
        PORT: '3001',
        NODE_ENV: 'test',
        AUTH_MODE: oidc ? 'oidc' : 'dev',
        ...(oidc && sso),
        DATABASE_URL: databaseUrl,
        MIGRATE_ON_START: 'true',
        SERVE_STATIC: 'false',
        JWT_SECRET: randomBytes(32).toString('hex')
      },
      url: 'http://localhost:3001/readyz'
    },
    {
      command: 'npm run dev -- --port 5173 --strictPort',
      cwd: path.resolve(__dirname, '../frontend'),
      env: { VITE_API_URL: '' },
      url: baseUrl
    }
  ]
});
