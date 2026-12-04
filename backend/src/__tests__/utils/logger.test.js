const { createLogger } = require('../../utils/logger');

describe('createLogger', () => {
  let spies;

  beforeEach(() => {
    spies = {
      error: jest.spyOn(console, 'error').mockImplementation(),
      warn: jest.spyOn(console, 'warn').mockImplementation(),
      log: jest.spyOn(console, 'log').mockImplementation(),
      debug: jest.spyOn(console, 'debug').mockImplementation(),
    };
  });

  afterEach(() => {
    Object.values(spies).forEach((spy) => spy.mockRestore());
  });

  const logAll = (logger) => {
    logger.error('e');
    logger.warn('w');
    logger.info('i');
    logger.debug('d');
  };

  test.each([
    ['silent', { error: 0, warn: 0, log: 0, debug: 0 }],
    ['error', { error: 1, warn: 0, log: 0, debug: 0 }],
    ['warn', { error: 1, warn: 1, log: 0, debug: 0 }],
    ['info', { error: 1, warn: 1, log: 1, debug: 0 }],
    ['debug', { error: 1, warn: 1, log: 1, debug: 1 }],
  ])('level %s writes only messages at or above it', (level, expectedCalls) => {
    logAll(createLogger(level));

    Object.entries(expectedCalls).forEach(([method, count]) => {
      expect(spies[method]).toHaveBeenCalledTimes(count);
    });
  });

  test('isEnabled reflects the level', () => {
    const logger = createLogger('warn');

    expect(logger.isEnabled('error')).toBe(true);
    expect(logger.isEnabled('info')).toBe(false);
    expect(logger.isEnabled('silent')).toBe(false);
  });

  test('passes all arguments through', () => {
    const error = new Error('boom');
    createLogger('info').error('Failed:', error);

    expect(spies.error).toHaveBeenCalledWith('Failed:', error);
  });

  test('defaults to info and rejects unknown levels', () => {
    expect(createLogger().level).toBe('info');
    expect(() => createLogger('verbose')).toThrow(/Unknown log level/);
  });
});
