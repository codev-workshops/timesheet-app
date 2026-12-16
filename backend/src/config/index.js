const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');

const VALID_ENVS = ['development', 'staging', 'production'];
const REQUIRED_PROD_VARS = ['JWT_SECRET', 'DATABASE_URL', 'SENDGRID_API_KEY'];

const backendRoot = path.resolve(__dirname, '..', '..');

function loadEnvFile(nodeEnv) {
  const envSpecificPath = path.join(backendRoot, `.env.${nodeEnv}`);
  const fallbackPath = path.join(backendRoot, '.env');

  if (fs.existsSync(envSpecificPath)) {
    dotenv.config({ path: envSpecificPath, quiet: true });
  } else if (fs.existsSync(fallbackPath)) {
    dotenv.config({ path: fallbackPath, quiet: true });
  }
}

function getEnvDefaults(env) {
  if (env === 'staging') {
    return require('./staging');
  }
  if (env === 'production') {
    return require('./production');
  }
  return {
    logLevel: 'debug',
    jwt: {
      expiresIn: '24h',
    },
  };
}

function loadConfig() {
  const initialEnv = process.env.NODE_ENV || 'development';
  loadEnvFile(initialEnv);

  const env = process.env.NODE_ENV || 'development';
  if (!VALID_ENVS.includes(env)) {
    throw new Error(
      `Invalid NODE_ENV "${env}". Must be one of: ${VALID_ENVS.join(', ')}.`
    );
  }

  if (env === 'staging' || env === 'production') {
    const missing = REQUIRED_PROD_VARS.filter(
      (key) => !process.env[key] || process.env[key].trim() === ''
    );
    if (missing.length > 0) {
      throw new Error(
        `Missing required environment variable(s) for ${env}: ${missing.join(', ')}`
      );
    }
  }

  const defaults = getEnvDefaults(env);

  return {
    env,
    port: parseInt(process.env.PORT, 10) || 3001,
    frontendUrl: process.env.FRONTEND_URL || defaults.frontendUrl || 'http://localhost:5173',
    logLevel: process.env.LOG_LEVEL || defaults.logLevel || 'debug',
    jwt: {
      secret: process.env.JWT_SECRET || '',
      expiresIn:
        process.env.JWT_EXPIRES_IN ||
        (defaults.jwt && defaults.jwt.expiresIn) ||
        '24h',
    },
    database: {
      url: process.env.DATABASE_URL || '',
    },
    sendgrid: {
      apiKey: process.env.SENDGRID_API_KEY || '',
    },
  };
}

module.exports = loadConfig();
