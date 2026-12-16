const fs = require('fs');
const path = require('path');

const backendRoot = path.resolve(__dirname, '..', '..', '..');

describe('Config Loader (src/config/index.js)', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    jest.resetModules();
    process.env = { ...originalEnv };
    delete process.env.NODE_ENV;
    delete process.env.PORT;
    delete process.env.FRONTEND_URL;
    delete process.env.LOG_LEVEL;
    delete process.env.JWT_SECRET;
    delete process.env.JWT_EXPIRES_IN;
    delete process.env.DATABASE_URL;
    delete process.env.SENDGRID_API_KEY;
  });

  afterEach(() => {
    jest.restoreAllMocks();
    process.env = originalEnv;
  });

  function loadFreshConfig() {
    let config;
    jest.isolateModules(() => {
      config = require('../../config');
    });
    return config;
  }

  test('defaults to development when NODE_ENV is unset and does not require secrets', () => {
    jest.spyOn(fs, 'existsSync').mockReturnValue(false);

    const config = loadFreshConfig();

    expect(config).toEqual({
      env: 'development',
      port: 3001,
      frontendUrl: 'http://localhost:5173',
      logLevel: 'debug',
      jwt: {
        secret: '',
        expiresIn: '24h',
      },
      database: {
        url: '',
      },
      sendgrid: {
        apiKey: '',
      },
    });
  });

  test('throws on invalid NODE_ENV', () => {
    jest.spyOn(fs, 'existsSync').mockReturnValue(false);
    process.env.NODE_ENV = 'invalid-env';

    expect(() => loadFreshConfig()).toThrow(
      'Invalid NODE_ENV "invalid-env". Must be one of: development, staging, production.'
    );
  });

  test.each(['staging', 'production'])(
    'throws on startup in %s when required variables are missing',
    (env) => {
      jest.spyOn(fs, 'existsSync').mockReturnValue(false);
      process.env.NODE_ENV = env;

      expect(() => loadFreshConfig()).toThrow(
        `Missing required environment variable(s) for ${env}: JWT_SECRET, DATABASE_URL, SENDGRID_API_KEY`
      );
    }
  );

  test('lists only the missing required variables in staging', () => {
    jest.spyOn(fs, 'existsSync').mockReturnValue(false);
    process.env.NODE_ENV = 'staging';
    process.env.JWT_SECRET = 'staging-secret';

    expect(() => loadFreshConfig()).toThrow(
      'Missing required environment variable(s) for staging: DATABASE_URL, SENDGRID_API_KEY'
    );
  });

  test('loads staging config from process.env with staging non-secret defaults', () => {
    jest.spyOn(fs, 'existsSync').mockReturnValue(false);
    process.env.NODE_ENV = 'staging';
    process.env.PORT = '4001';
    process.env.FRONTEND_URL = 'https://staging.timesheet.example.com';
    process.env.JWT_SECRET = 'test-staging-jwt-secret';
    process.env.DATABASE_URL = 'postgres://user:pass@staging-db:5432/timesheet';
    process.env.SENDGRID_API_KEY = 'SG.test-staging-key';

    const config = loadFreshConfig();

    expect(config).toEqual({
      env: 'staging',
      port: 4001,
      frontendUrl: 'https://staging.timesheet.example.com',
      logLevel: 'info',
      jwt: {
        secret: 'test-staging-jwt-secret',
        expiresIn: '24h',
      },
      database: {
        url: 'postgres://user:pass@staging-db:5432/timesheet',
      },
      sendgrid: {
        apiKey: 'SG.test-staging-key',
      },
    });
  });

  test('loads production config from process.env with production non-secret defaults', () => {
    jest.spyOn(fs, 'existsSync').mockReturnValue(false);
    process.env.NODE_ENV = 'production';
    process.env.JWT_SECRET = 'test-prod-jwt-secret';
    process.env.DATABASE_URL = 'postgres://user:pass@prod-db:5432/timesheet';
    process.env.SENDGRID_API_KEY = 'SG.test-prod-key';

    const config = loadFreshConfig();

    expect(config.env).toBe('production');
    expect(config.logLevel).toBe('warn');
    expect(config.jwt.secret).toBe('test-prod-jwt-secret');
    expect(config.jwt.expiresIn).toBe('24h');
    expect(config.database.url).toBe('postgres://user:pass@prod-db:5432/timesheet');
    expect(config.sendgrid.apiKey).toBe('SG.test-prod-key');
  });

  test('loads backend/.env.<NODE_ENV> first when it exists', () => {
    const envStagingPath = path.join(backendRoot, '.env.staging');
    jest.spyOn(fs, 'existsSync').mockImplementation((p) => p === envStagingPath);

    process.env.NODE_ENV = 'staging';
    let config;
    let dotenvSpy;
    jest.isolateModules(() => {
      const isolatedDotenv = require('dotenv');
      dotenvSpy = jest.spyOn(isolatedDotenv, 'config').mockImplementation(() => {
        process.env.JWT_SECRET = 'from-env-staging';
        process.env.DATABASE_URL = 'postgres://staging';
        process.env.SENDGRID_API_KEY = 'SG.staging';
        return { parsed: {} };
      });
      config = require('../../config');
    });

    expect(dotenvSpy).toHaveBeenCalledWith({ path: envStagingPath, quiet: true });
    expect(config.jwt.secret).toBe('from-env-staging');
  });

  test('falls back to backend/.env when backend/.env.<NODE_ENV> does not exist', () => {
    const fallbackPath = path.join(backendRoot, '.env');
    jest.spyOn(fs, 'existsSync').mockImplementation((p) => p === fallbackPath);

    let dotenvSpy;
    jest.isolateModules(() => {
      const isolatedDotenv = require('dotenv');
      dotenvSpy = jest.spyOn(isolatedDotenv, 'config').mockReturnValue({ parsed: {} });
      require('../../config');
    });

    expect(dotenvSpy).toHaveBeenCalledWith({ path: fallbackPath, quiet: true });
  });
});
