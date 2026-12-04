const path = require('path');
const { loadConfig, MEMORY_DB } = require('../../config');

const BACKEND_ROOT = path.resolve(__dirname, '..', '..', '..');

describe('loadConfig', () => {
  test('applies defaults when no variables are set', () => {
    const config = loadConfig({});

    expect(config).toEqual({
      env: 'development',
      isProduction: false,
      port: 3001,
      frontendUrl: 'http://localhost:5173',
      db: { url: MEMORY_DB },
      logLevel: 'info',
      rateLimit: { windowMs: 900000, max: 100 },
      bodyLimit: '10mb',
      featureFlagsFile: path.join(BACKEND_ROOT, 'src', 'config', 'featureFlags.json'),
    });
  });

  test('reads and converts values from the environment', () => {
    const config = loadConfig({
      NODE_ENV: 'production',
      PORT: '8080',
      FRONTEND_URL: 'https://timesheet.example.com',
      LOG_LEVEL: 'DEBUG',
      RATE_LIMIT_WINDOW_MS: '60000',
      RATE_LIMIT_MAX: '500',
      BODY_LIMIT: '1mb',
      FEATURE_FLAGS_FILE: '/etc/timesheet/flags.json',
    });

    expect(config.env).toBe('production');
    expect(config.isProduction).toBe(true);
    expect(config.port).toBe(8080);
    expect(config.frontendUrl).toBe('https://timesheet.example.com');
    expect(config.logLevel).toBe('debug');
    expect(config.rateLimit).toEqual({ windowMs: 60000, max: 500 });
    expect(config.bodyLimit).toBe('1mb');
    expect(config.featureFlagsFile).toBe('/etc/timesheet/flags.json');
  });

  test('treats empty values as unset', () => {
    const config = loadConfig({ PORT: '', LOG_LEVEL: '', DB_URL: '' });

    expect(config.port).toBe(3001);
    expect(config.logLevel).toBe('info');
    expect(config.db.url).toBe(MEMORY_DB);
  });

  test.each([
    ['/var/data/timesheet.db', '/var/data/timesheet.db'],
    ['sqlite:///var/data/timesheet.db', '/var/data/timesheet.db'],
    ['sqlite::memory:', MEMORY_DB],
    ['./data/timesheet.db', path.join(BACKEND_ROOT, 'data', 'timesheet.db')],
  ])('resolves DB_URL %s', (dbUrl, expected) => {
    expect(loadConfig({ DB_URL: dbUrl }).db.url).toBe(expected);
  });

  test('falls back to DATABASE_PATH and prefers DB_URL when both are set', () => {
    expect(loadConfig({ DATABASE_PATH: '/legacy.db' }).db.url).toBe('/legacy.db');
    expect(loadConfig({ DATABASE_PATH: '/legacy.db', DB_URL: '/new.db' }).db.url).toBe('/new.db');
  });

  test('resolves a relative FEATURE_FLAGS_FILE from the backend directory', () => {
    const config = loadConfig({ FEATURE_FLAGS_FILE: 'flags.json' });

    expect(config.featureFlagsFile).toBe(path.join(BACKEND_ROOT, 'flags.json'));
  });

  test('reports every invalid value in one error', () => {
    expect(() => loadConfig({ PORT: 'abc', LOG_LEVEL: 'verbose', RATE_LIMIT_MAX: '-1' }))
      .toThrow(/Invalid configuration: .*"PORT".*"LOG_LEVEL".*"RATE_LIMIT_MAX"/);
  });

  test.each([
    [{ NODE_ENV: 'staging' }],
    [{ PORT: '70000' }],
    [{ FRONTEND_URL: 'not a url' }],
  ])('rejects %p', (env) => {
    expect(() => loadConfig(env)).toThrow(/Invalid configuration/);
  });

  test('returns a frozen object', () => {
    const config = loadConfig({});

    expect(Object.isFrozen(config)).toBe(true);
    expect(Object.isFrozen(config.rateLimit)).toBe(true);
  });
});
