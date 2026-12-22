const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { loadConfig, config } = require('../config');

const databaseUrl = 'postgres://localhost/timesheet_test';

test('defaults to automatic migrations and the Vite dev origin', () => {
  expect(loadConfig({ JWT_SECRET: config.jwtSecret, DATABASE_URL: databaseUrl })).toMatchObject({
    nodeEnv: 'development',
    port: 3001,
    databaseUrl,
    migrateOnStart: true,
    logLevel: 'info',
    serveStatic: false,
    corsOrigin: ['http://localhost:5173']
  });
});

test('enables static serving and reflects request origins by default in production', () => {
  expect(loadConfig({ NODE_ENV: 'production', JWT_SECRET: config.jwtSecret, DATABASE_URL: databaseUrl })).toMatchObject({
    serveStatic: true,
    corsOrigin: true
  });
});

test('supports explicit database, static and CORS configuration', () => {
  const env = {
    JWT_SECRET: config.jwtSecret,
    NODE_ENV: 'production',
    PORT: '4000',
    DATABASE_URL: databaseUrl,
    MIGRATE_ON_START: 'false',
    LOG_LEVEL: 'warn',
    SERVE_STATIC: 'false',
    STATIC_DIR: './ui',
    CORS_ORIGINS: 'https://one.example.com, https://two.example.com'
  };
  expect(loadConfig(env)).toMatchObject({
    port: 4000,
    databaseUrl,
    migrateOnStart: false,
    logLevel: 'warn',
    serveStatic: false,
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
