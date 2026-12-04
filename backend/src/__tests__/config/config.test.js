const path = require('path');
const { loadConfig } = require('../../config');

describe('loadConfig', () => {
  test('applies defaults when variables are unset', () => {
    const config = loadConfig({});

    expect(config.env).toBe('development');
    expect(config.port).toBe(3001);
    expect(config.database.url).toBe(':memory:');
    expect(config.logging).toEqual({ level: 'info', httpFormat: 'combined' });
    expect(config.cors.origin).toBe('http://localhost:5173');
    expect(config.rateLimit).toEqual({ windowMs: 900000, max: 100 });
    expect(config.jsonBodyLimit).toBe('10mb');
    expect(config.featureFlagsFile).toBe(
      path.resolve(__dirname, '../../../config/feature-flags.json')
    );
  });

  test('reads and converts values from the environment', () => {
    const config = loadConfig({
      NODE_ENV: 'production',
      PORT: '8080',
      DB_URL: 'sqlite:./data/app.db',
      LOG_LEVEL: 'DEBUG',
      FRONTEND_URL: 'https://timesheet.example.com',
      RATE_LIMIT_WINDOW_MS: '60000',
      RATE_LIMIT_MAX: '20',
      FEATURE_FLAGS_FILE: '/etc/timesheet/flags.json',
    });

    expect(config.env).toBe('production');
    expect(config.port).toBe(8080);
    expect(config.database.url).toBe('sqlite:./data/app.db');
    expect(config.logging.level).toBe('debug');
    expect(config.cors.origin).toBe('https://timesheet.example.com');
    expect(config.rateLimit).toEqual({ windowMs: 60000, max: 20 });
    expect(config.featureFlagsFile).toBe('/etc/timesheet/flags.json');
  });

  test('rejects invalid values with every problem listed', () => {
    expect(() => loadConfig({ PORT: 'abc', LOG_LEVEL: 'verbose' })).toThrow(
      /Invalid configuration: .*PORT.*LOG_LEVEL/
    );
  });

  test('returns a frozen object', () => {
    const config = loadConfig({});
    expect(Object.isFrozen(config)).toBe(true);
    expect(Object.isFrozen(config.database)).toBe(true);
  });
});

describe('.env loading', () => {
  afterEach(() => {
    jest.resetModules();
    jest.dontMock('dotenv');
  });

  test('ignores a missing .env file', () => {
    jest.doMock('dotenv', () => ({ config: () => ({ error: Object.assign(new Error('nope'), { code: 'ENOENT' }) }) }));
    expect(() => require('../../config')).not.toThrow();
  });

  test('fails when .env exists but cannot be read', () => {
    jest.doMock('dotenv', () => ({ config: () => ({ error: Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }) }) }));
    expect(() => require('../../config')).toThrow(/Cannot read .env file: EACCES/);
  });
});
