const rateLimit = require('express-rate-limit');
const { RedisStore } = require('rate-limit-redis');
const Redis = require('ioredis');
const { config } = require('../config');
const { logger } = require('../logger');

const redis = config.redisUrl ? new Redis(config.redisUrl, {
  lazyConnect: true,
  maxRetriesPerRequest: 1,
  connectTimeout: 1000,
  commandTimeout: 1000
}) : undefined;
redis?.on('error', (err) => logger.error({ err }, 'Rate-limit Redis unavailable'));

const store = redis && new RedisStore({
  prefix: 'timesheet:rate-limit:',
  sendCommand: (...args) => redis.call(...args)
});
if (store) {
  // The store eagerly loads scripts before any request can handle a rejection.
  for (const script of [store.incrementScriptSha, store.getScriptSha]) {
    script.catch((err) => logger.error({ err }, 'Could not initialize rate-limit Redis scripts'));
  }
}

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  ...(store && { store })
});

async function isRateLimitReady() {
  return !redis || await redis.ping().then(() => true, () => false);
}

function closeRateLimit() {
  redis?.disconnect();
}

module.exports = { limiter, isRateLimitReady, closeRateLimit };
