const { createLogger } = require('../../utils/logger');

describe('logger', () => {
  let spies;

  beforeEach(() => {
    spies = ['error', 'warn', 'log', 'debug'].map((m) => jest.spyOn(console, m).mockImplementation(() => {}));
  });

  afterEach(() => {
    spies.forEach((s) => s.mockRestore());
  });

  test('writes messages at or above the configured level only', () => {
    const logger = createLogger('warn');
    logger.error('e');
    logger.warn('w');
    logger.info('i');
    logger.debug('d');

    expect(console.error).toHaveBeenCalledWith('e');
    expect(console.warn).toHaveBeenCalledWith('w');
    expect(console.log).not.toHaveBeenCalled();
    expect(console.debug).not.toHaveBeenCalled();
  });

  test('silent writes nothing', () => {
    const logger = createLogger('silent');
    logger.error('e');
    expect(console.error).not.toHaveBeenCalled();
  });

  test('debug writes everything', () => {
    const logger = createLogger('debug');
    logger.info('i');
    logger.debug('d');
    expect(console.log).toHaveBeenCalledWith('i');
    expect(console.debug).toHaveBeenCalledWith('d');
  });
});
