const config = require('../config');

const LEVELS = { silent: 0, error: 1, warn: 2, info: 3, debug: 4 };

function createLogger(level = config.logging.level) {
  const threshold = LEVELS[level] ?? LEVELS.info;
  const at = (name, method) => (...args) => {
    if (LEVELS[name] <= threshold) console[method](...args);
  };
  return {
    level,
    error: at('error', 'error'),
    warn: at('warn', 'warn'),
    info: at('info', 'log'),
    debug: at('debug', 'debug'),
  };
}

module.exports = { ...createLogger(), createLogger, LEVELS };
