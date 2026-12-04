const { config, LOG_LEVELS } = require('../config');

const CONSOLE_METHODS = {
  error: 'error',
  warn: 'warn',
  info: 'log',
  debug: 'debug',
};

function createLogger(level = 'info') {
  const threshold = LOG_LEVELS.indexOf(level);
  if (threshold === -1) {
    throw new Error(`Unknown log level "${level}"`);
  }

  const isEnabled = (messageLevel) =>
    messageLevel !== 'silent' && LOG_LEVELS.indexOf(messageLevel) <= threshold;

  const logger = { level, isEnabled };
  Object.entries(CONSOLE_METHODS).forEach(([messageLevel, method]) => {
    logger[messageLevel] = (...args) => {
      if (isEnabled(messageLevel)) {
        console[method](...args);
      }
    };
  });
  return logger;
}

const logger = createLogger(config.logLevel);

module.exports = {
  logger,
  createLogger,
};
