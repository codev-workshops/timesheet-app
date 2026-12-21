describe('Config module', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.resetModules();
    process.env = { ...originalEnv };
    delete process.env.PORT;
    delete process.env.NODE_ENV;
    delete process.env.FRONTEND_URL;
    delete process.env.DATABASE_PATH;
    delete process.env.JWT_SECRET;
    delete process.env.JWT_EXPIRES_IN;
    delete process.env.RATE_LIMIT_WINDOW_MS;
    delete process.env.RATE_LIMIT_MAX;
    delete process.env.BODY_LIMIT;
    delete process.env.LOG_LEVEL;
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  test('provides sensible development defaults', () => {
    const config = require('../../config');

    expect(config).toEqual({
      port: 3001,
      nodeEnv: 'development',
      frontendUrl: 'http://localhost:5173',
      databasePath: ':memory:',
      jwtSecret: 'dev-jwt-secret-change-in-production',
      jwtExpiresIn: '24h',
      rateLimitWindowMs: 900000,
      rateLimitMax: 100,
      bodyLimit: '10mb',
      logLevel: 'info',
    });
  });

  test('reads overrides from environment variables', () => {
    process.env.PORT = '4000';
    process.env.NODE_ENV = 'production';
    process.env.FRONTEND_URL = 'https://timesheet.example.com';
    process.env.DATABASE_PATH = '/app/data/timesheet.db';
    process.env.JWT_SECRET = 'super-secret-production-key';
    process.env.JWT_EXPIRES_IN = '12h';
    process.env.RATE_LIMIT_WINDOW_MS = '60000';
    process.env.RATE_LIMIT_MAX = '250';
    process.env.BODY_LIMIT = '5mb';
    process.env.LOG_LEVEL = 'debug';

    const config = require('../../config');

    expect(config).toEqual({
      port: 4000,
      nodeEnv: 'production',
      frontendUrl: 'https://timesheet.example.com',
      databasePath: '/app/data/timesheet.db',
      jwtSecret: 'super-secret-production-key',
      jwtExpiresIn: '12h',
      rateLimitWindowMs: 60000,
      rateLimitMax: 250,
      bodyLimit: '5mb',
      logLevel: 'debug',
    });
  });

  test('fails fast when JWT_SECRET is missing in production', () => {
    process.env.NODE_ENV = 'production';

    expect(() => require('../../config')).toThrow(
      'Missing required environment variable in production: JWT_SECRET'
    );
  });

  test('defaults frontendUrl to empty string in production when unset', () => {
    process.env.NODE_ENV = 'production';
    process.env.JWT_SECRET = 'prod-secret';

    const config = require('../../config');

    expect(config.frontendUrl).toBe('');
  });

  test('falls back to defaults for invalid numeric env vars', () => {
    process.env.PORT = 'not-a-number';
    process.env.RATE_LIMIT_WINDOW_MS = '-10';
    process.env.RATE_LIMIT_MAX = '0';

    const config = require('../../config');

    expect(config.port).toBe(3001);
    expect(config.rateLimitWindowMs).toBe(900000);
    expect(config.rateLimitMax).toBe(100);
  });
});
