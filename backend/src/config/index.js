const path = require('path');
const Joi = require('joi');

const BACKEND_ROOT = path.resolve(__dirname, '../..');

// Values already set in the process environment win over backend/.env.
// A missing .env is fine; one that exists but cannot be read (EACCES, EISDIR, ...) is not.
const dotenvResult = require('dotenv').config({
  path: process.env.DOTENV_PATH || path.join(BACKEND_ROOT, '.env'),
});
const dotenvErrorCode = dotenvResult.error && dotenvResult.error.code;
if (dotenvErrorCode && dotenvErrorCode !== 'ENOENT') {
  throw new Error(`Cannot read .env file: ${dotenvResult.error.message}`);
}

const LOG_LEVELS = ['silent', 'error', 'warn', 'info', 'debug'];

const envSchema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'test', 'production').default('development'),
  PORT: Joi.number().port().default(3001),
  DB_URL: Joi.string().default(':memory:'),
  LOG_LEVEL: Joi.string().lowercase().valid(...LOG_LEVELS).default('info'),
  HTTP_LOG_FORMAT: Joi.string().default('combined'),
  FRONTEND_URL: Joi.string().uri().default('http://localhost:5173'),
  RATE_LIMIT_WINDOW_MS: Joi.number().integer().min(1).default(15 * 60 * 1000),
  RATE_LIMIT_MAX: Joi.number().integer().min(1).default(100),
  JSON_BODY_LIMIT: Joi.string().default('10mb'),
  FEATURE_FLAGS_FILE: Joi.string().default('config/feature-flags.json'),
}).unknown(true);

function loadConfig(env = process.env) {
  const { error, value } = envSchema.validate(env, { abortEarly: false, convert: true });
  if (error) {
    throw new Error(`Invalid configuration: ${error.details.map((d) => d.message).join('; ')}`);
  }

  return Object.freeze({
    env: value.NODE_ENV,
    port: value.PORT,
    database: Object.freeze({ url: value.DB_URL }),
    logging: Object.freeze({ level: value.LOG_LEVEL, httpFormat: value.HTTP_LOG_FORMAT }),
    cors: Object.freeze({ origin: value.FRONTEND_URL }),
    rateLimit: Object.freeze({ windowMs: value.RATE_LIMIT_WINDOW_MS, max: value.RATE_LIMIT_MAX }),
    jsonBodyLimit: value.JSON_BODY_LIMIT,
    featureFlagsFile: path.resolve(BACKEND_ROOT, value.FEATURE_FLAGS_FILE),
  });
}

module.exports = { ...loadConfig(), loadConfig, LOG_LEVELS };
