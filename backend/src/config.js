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

const schema = Joi.object({
  NODE_ENV: Joi.string().valid('development', 'test', 'production').default('development'),
  PORT: Joi.number().port().min(1).default(3001),
  JWT_SECRET: Joi.string().required().custom((value, helpers) =>
    value.trim() ? value : helpers.error('string.empty')
  ),
  DATABASE_PATH: Joi.string().trim().min(1).default(':memory:'),
  SERVE_STATIC: Joi.boolean(),
  STATIC_DIR: Joi.string().trim().min(1).default(path.join(__dirname, '..', 'public')),
  FRONTEND_URL: Joi.string().custom((value, helpers) =>
    isOrigin(value) ? value : helpers.error('any.invalid')
  ),
  CORS_ORIGINS: Joi.string().trim().custom((value, helpers) => {
    if (value === '*') return value;
    const origins = value.split(',').map((origin) => origin.trim());
    return origins.every(isOrigin) ? origins : helpers.error('any.invalid');
  })
});

function loadConfig(env) {
  const { error, value } = schema.validate(env, { abortEarly: false, allowUnknown: true });
  if (error) {
    throw new Error(`Invalid environment configuration: ${error.details.map(({ message }) => message).join('; ')}`);
  }

  const production = value.NODE_ENV === 'production';
  const origins = value.CORS_ORIGINS ?? (production ? '*' : [value.FRONTEND_URL ?? 'http://localhost:5173']);
  return {
    nodeEnv: value.NODE_ENV,
    port: value.PORT,
    jwtSecret: value.JWT_SECRET,
    databasePath: value.DATABASE_PATH,
    serveStatic: value.SERVE_STATIC ?? production,
    staticDir: path.resolve(value.STATIC_DIR),
    corsOrigin: origins === '*' ? true : origins
  };
}

module.exports = { config: loadConfig(process.env), loadConfig };
