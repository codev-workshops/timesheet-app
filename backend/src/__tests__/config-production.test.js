describe('production configuration', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    jest.resetModules();
    process.env = { ...originalEnv };
    process.env.JWT_SECRET = 'test-jwt-secret';
    process.env.DATABASE_URL = 'postgres://localhost/timesheet';
    process.env.SENDGRID_API_KEY = 'test-sendgrid-api-key';
    delete process.env.JWT_EXPIRES_IN;
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  test('reads sensitive configuration from environment variables', () => {
    const config = require('../config/production');

    expect(config.jwt.secret).toBe('test-jwt-secret');
    expect(config.database.url).toBe('postgres://localhost/timesheet');
    expect(config.sendgrid.apiKey).toBe('test-sendgrid-api-key');
  });

  test('fails fast when a required secret is missing', () => {
    delete process.env.SENDGRID_API_KEY;

    expect(() => require('../config/production')).toThrow(
      'Missing required environment variable: SENDGRID_API_KEY'
    );
  });

  test('uses the default JWT expiration when none is configured', () => {
    const config = require('../config/production');

    expect(config.jwt.expiresIn).toBe('24h');
  });

  test('uses JWT_EXPIRES_IN when configured', () => {
    process.env.JWT_EXPIRES_IN = '1h';

    const config = require('../config/production');

    expect(config.jwt.expiresIn).toBe('1h');
  });
});
