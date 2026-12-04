const path = require('path');
const Joi = require('joi');

const BACKEND_ROOT = path.resolve(__dirname, '..', '..');
const DEFAULT_FEATURE_FLAGS_FILE = path.join(__dirname, 'featureFlags.json');
const LOG_LEVELS = ['silent', 'error', 'warn', 'info', 'debug'];
const MEMORY_DB = ':memory:';

const envSchema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'production', 'test').default('development'),
  PORT: Joi.number().port().default(3001),
  FRONTEND_URL: Joi.string().uri().default('http://localhost:5173'),
  DB_URL: Joi.string(),
  DATABASE_PATH: Joi.string(),
  LOG_LEVEL: Joi.string().lowercase().valid(...LOG_LEVELS).default('info'),
  RATE_LIMIT_WINDOW_MS: Joi.number().integer().positive().default(15 * 60 * 1000),
  RATE_LIMIT_MAX: Joi.number().integer().positive().default(100),
  BODY_LIMIT: Joi.string().default('10mb'),
  FEATURE_FLAGS_FILE: Joi.string().default(DEFAULT_FEATURE_FLAGS_FILE),
}).unknown(true);

function loadDotenv() {
  // Tests must not depend on a developer's local .env file.
  if (process.env.NODE_ENV === 'test') {
    return;
  }
  require('dotenv').config({ path: path.join(BACKEND_ROOT, '.env') });
}

function withoutEmptyValues(env) {
  return Object.fromEntries(Object.entries(env).filter(([, value]) => value !== ''));
}

// Accepts a bare SQLite path, ':memory:', or a 'sqlite:' / 'sqlite://' prefixed URL.
function resolveDatabaseUrl(rawUrl) {
  const url = rawUrl.replace(/^sqlite:(\/\/)?/, '');
  if (url === MEMORY_DB) {
    return MEMORY_DB;
  }
  return path.resolve(BACKEND_ROOT, url);
}

function deepFreeze(object) {
  Object.values(object).forEach((value) => {
    if (value && typeof value === 'object') {
      deepFreeze(value);
    }
  });
  return Object.freeze(object);
}

function loadConfig(env = process.env) {
  const { value, error } = envSchema.validate(withoutEmptyValues(env), {
    abortEarly: false,
    convert: true,
  });
  if (error) {
    const details = error.details.map((detail) => detail.message).join('; ');
    throw new Error(`Invalid configuration: ${details}`);
  }

  return deepFreeze({
    env: value.NODE_ENV,
    isProduction: value.NODE_ENV === 'production',
    port: value.PORT,
    frontendUrl: value.FRONTEND_URL,
    db: {
      url: resolveDatabaseUrl(value.DB_URL || value.DATABASE_PATH || MEMORY_DB),
    },
    logLevel: value.LOG_LEVEL,
    rateLimit: {
      windowMs: value.RATE_LIMIT_WINDOW_MS,
      max: value.RATE_LIMIT_MAX,
    },
    bodyLimit: value.BODY_LIMIT,
    featureFlagsFile: path.resolve(BACKEND_ROOT, value.FEATURE_FLAGS_FILE),
  });
}

loadDotenv();
const config = loadConfig();

module.exports = {
  config,
  loadConfig,
  LOG_LEVELS,
  MEMORY_DB,
};
