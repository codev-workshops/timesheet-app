const pino = require('pino');
const { config } = require('./config');

function createLogger({ logLevel, nodeEnv }, destination) {
  return pino({
    level: logLevel,
    redact: [
      'req.headers.authorization',
      'req.headers.cookie',
      'req.headers.referer',
      'res.headers["set-cookie"]',
      'res.headers.location',
      'err.body',
      'err._original',
      'err.detail'
    ],
    ...(nodeEnv === 'development' && { transport: { target: 'pino-pretty' } })
  }, destination);
}

module.exports = { logger: createLogger(config), createLogger };
