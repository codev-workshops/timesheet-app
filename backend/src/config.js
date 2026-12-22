const Joi = require('joi');
const path = require('node:path');

function isOrigin(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && url.origin === value;
  } catch {
    return false;
  }
}

function isOidcUrl(value, production, callback = false) {
  const url = new URL(value);
  return !url.username && !url.password && !url.search && !url.hash &&
    (!callback || url.pathname === '/api/auth/oidc/callback') &&
    (url.protocol === 'https:' || (!production && url.protocol === 'http:' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)));
}

const inProduction = { is: 'production', then: Joi.required() };
const inOidcMode = { is: 'oidc', then: Joi.required() };

const schema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'test', 'production').default('development'),
  PORT: Joi.number().port().min(1).default(3001),
  JWT_SECRET: Joi.string().required().custom((value, helpers) =>
    value.trim() ? value : helpers.error('string.empty')
  ),
  DATABASE_URL: Joi.string().uri({ scheme: ['postgres', 'postgresql'] }).when('$unitTest', {
    is: true,
    otherwise: Joi.required()
  }),
  MIGRATE_ON_START: Joi.boolean().default(true),
  TRUST_PROXY: Joi.number().integer().min(0).max(10).default(0),
  REDIS_URL: Joi.string().uri({ scheme: ['redis', 'rediss'] }).when('NODE_ENV', inProduction),
  AUTH_MODE: Joi.string().when('NODE_ENV', {
    is: 'production',
    then: Joi.valid('oidc').default('oidc'),
    otherwise: Joi.valid('oidc', 'dev').default('dev')
  }),
  OIDC_ISSUER_URL: Joi.string().empty('').uri({ scheme: ['http', 'https'] }).when('AUTH_MODE', inOidcMode),
  OIDC_CLIENT_ID: Joi.string().trim().empty('').when('AUTH_MODE', inOidcMode),
  OIDC_CLIENT_SECRET: Joi.string().empty('').when('AUTH_MODE', inOidcMode),
  OIDC_REDIRECT_URI: Joi.string().empty('').uri({ scheme: ['http', 'https'] }).when('AUTH_MODE', inOidcMode),
  LOG_LEVEL: Joi.string().valid('fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent').default('info'),
  SERVE_STATIC: Joi.boolean(),
  STATIC_DIR: Joi.string().trim().min(1).default(path.join(__dirname, '..', 'public')),
  FRONTEND_URL: Joi.string().custom((value, helpers) =>
    isOrigin(value) ? value : helpers.error('any.invalid')
  ),
  CORS_ORIGINS: Joi.string().trim().custom((value, helpers) => {
    if (value === '*') return value;
    const origins = value.split(',').map((origin) => origin.trim());
    return origins.every(isOrigin) ? origins : helpers.error('any.invalid');
  }).when('NODE_ENV', inProduction)
});

function loadConfig(env, { unitTest = false } = {}) {
  const { error, value } = schema.validate(env, { abortEarly: false, allowUnknown: true, context: { unitTest } });
  if (error) {
    throw new Error(`Invalid environment configuration: ${error.details.map(({ message }) => message).join('; ')}`);
  }

  const production = value.NODE_ENV === 'production';
  if (production && (value.CORS_ORIGINS === '*' || value.CORS_ORIGINS.some((origin) => origin.includes('*')))) {
    throw new Error('Invalid environment configuration: CORS_ORIGINS requires explicit origins in production');
  }
  const oidc = value.AUTH_MODE === 'oidc' ? {
    issuerUrl: value.OIDC_ISSUER_URL,
    clientId: value.OIDC_CLIENT_ID,
    clientSecret: value.OIDC_CLIENT_SECRET,
    redirectUri: value.OIDC_REDIRECT_URI
  } : undefined;
  if (oidc && !isOidcUrl(oidc.issuerUrl, production)) {
    throw new Error('Invalid environment configuration: OIDC_ISSUER_URL requires HTTPS (except local development and tests)');
  }
  if (oidc && !isOidcUrl(oidc.redirectUri, production, true)) {
    throw new Error('Invalid environment configuration: OIDC_REDIRECT_URI must use HTTPS and /api/auth/oidc/callback (HTTP allowed on loopback outside production)');
  }
  const origins = value.CORS_ORIGINS ?? [value.FRONTEND_URL ?? 'http://localhost:5173'];
  return {
    nodeEnv: value.NODE_ENV,
    port: value.PORT,
    jwtSecret: value.JWT_SECRET,
    databaseUrl: value.DATABASE_URL,
    migrateOnStart: value.MIGRATE_ON_START,
    trustProxy: value.TRUST_PROXY,
    redisUrl: value.REDIS_URL,
    authMode: value.AUTH_MODE,
    oidc,
    logLevel: value.LOG_LEVEL,
    serveStatic: value.SERVE_STATIC ?? production,
    staticDir: path.resolve(value.STATIC_DIR),
    corsOrigin: origins === '*' ? true : origins
  };
}

const unitTest = process.env.NODE_ENV === 'test' && process.env.JEST_WORKER_ID !== undefined;
module.exports = { config: loadConfig(process.env, { unitTest }), loadConfig };
