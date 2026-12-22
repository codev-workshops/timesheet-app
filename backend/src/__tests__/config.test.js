const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { loadConfig, config } = require('../config');

const databaseUrl = 'postgres://localhost/timesheet_test';
const productionEnv = {
  NODE_ENV: 'production',
  JWT_SECRET: config.jwtSecret,
  DATABASE_URL: databaseUrl,
  REDIS_URL: 'redis://localhost:6379',
  CORS_ORIGINS: 'https://timesheet.example.com',
  OIDC_ISSUER_URL: 'https://issuer.example.com',
  OIDC_CLIENT_ID: 'timesheet',
  OIDC_CLIENT_SECRET: 'unit-fixture',
  OIDC_REDIRECT_URI: 'https://timesheet.example.com/api/auth/oidc/callback'
};

test('defaults to automatic migrations and the Vite dev origin', () => {
  expect(loadConfig({ JWT_SECRET: config.jwtSecret, DATABASE_URL: databaseUrl })).toMatchObject({
    nodeEnv: 'development',
    authMode: 'dev',
    port: 3001,
    databaseUrl,
    migrateOnStart: true,
    logLevel: 'info',
    serveStatic: false,
    corsOrigin: ['http://localhost:5173']
  });
});

test('enables static serving and OIDC with an explicit allowlist in production', () => {
  expect(loadConfig(productionEnv)).toMatchObject({
    serveStatic: true,
    corsOrigin: ['https://timesheet.example.com'],
    authMode: 'oidc',
    redisUrl: productionEnv.REDIS_URL
  });
});

test.each([
  ['CORS_ORIGINS', undefined],
  ['CORS_ORIGINS', ' '],
  ['CORS_ORIGINS', '*'],
  ['CORS_ORIGINS', 'https://one.example.com,*'],
  ['CORS_ORIGINS', 'https://*.example.com'],
  ['REDIS_URL', undefined],
  ['AUTH_MODE', 'dev'],
  ['OIDC_ISSUER_URL', 'http://localhost:3010'],
  ['OIDC_REDIRECT_URI', 'https://timesheet.example.com/wrong-path'],
  ['OIDC_CLIENT_SECRET', undefined]
])('rejects invalid production %s %s', (name, value) => {
  expect(() => loadConfig({ ...productionEnv, [name]: value })).toThrow(name);
});

test('supports explicit database, static and CORS configuration', () => {
  const env = {
    ...productionEnv,
    PORT: '4000',
    DATABASE_URL: databaseUrl,
    MIGRATE_ON_START: 'false',
    LOG_LEVEL: 'warn',
    SERVE_STATIC: 'false',
    TRUST_PROXY: '1',
    STATIC_DIR: './ui',
    CORS_ORIGINS: 'https://one.example.com, https://two.example.com'
  };
  expect(loadConfig(env)).toMatchObject({
    port: 4000,
    databaseUrl,
    migrateOnStart: false,
    logLevel: 'warn',
    serveStatic: false,
    trustProxy: 1,
    staticDir: path.resolve('./ui'),
    corsOrigin: ['https://one.example.com', 'https://two.example.com']
  });
});

test('supports the legacy frontend URL and explicit origin reflection', () => {
  const env = { JWT_SECRET: config.jwtSecret, DATABASE_URL: databaseUrl, FRONTEND_URL: 'http://localhost:9000' };
  expect(loadConfig(env).corsOrigin).toEqual(['http://localhost:9000']);
  expect(loadConfig({ ...env, CORS_ORIGINS: '*' }).corsOrigin).toBe(true);
});

test.each([
  ['JWT_SECRET', '   '],
  ['PORT', '0'],
  ['NODE_ENV', 'staging'],
  ['SERVE_STATIC', 'yes'],
  ['DATABASE_URL', 'sqlite:///timesheet.db'],
  ['MIGRATE_ON_START', 'no'],
  ['LOG_LEVEL', 'verbose'],
  ['STATIC_DIR', ''],
  ['FRONTEND_URL', 'invalid'],
  ['CORS_ORIGINS', 'https://frontend.example.com/path'],
  ['CORS_ORIGINS', 'https://frontend.example.com, *']
])('rejects invalid %s', (name, value) => {
  expect(() => loadConfig({ JWT_SECRET: config.jwtSecret, DATABASE_URL: databaseUrl, [name]: value })).toThrow(name);
});

test('requires a database URL unless running mocked unit tests', () => {
  const env = { NODE_ENV: 'test', JWT_SECRET: config.jwtSecret };
  expect(() => loadConfig(env)).toThrow('"DATABASE_URL" is required');
  expect(loadConfig(env, { unitTest: true }).databaseUrl).toBeUndefined();
});

test('server exits before listening without JWT_SECRET', () => {
  const env = { ...process.env };
  delete env.JWT_SECRET;
  const result = spawnSync(process.execPath, [path.resolve(__dirname, '../server.js')], { env });

  expect(result.status).toBe(1);
  expect(result.stderr.toString()).toContain('"JWT_SECRET" is required');
  expect(result.stdout.toString()).not.toContain('Server running');
});
