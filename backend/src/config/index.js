const nodeEnv = process.env.NODE_ENV || 'development';
const isProduction = nodeEnv === 'production';

if (isProduction && !process.env.JWT_SECRET) {
  throw new Error('Missing required environment variable in production: JWT_SECRET');
}

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const config = {
  port: parsePositiveInt(process.env.PORT, 3001),
  nodeEnv,
  frontendUrl: process.env.FRONTEND_URL || (isProduction ? '' : 'http://localhost:5173'),
  databasePath: process.env.DATABASE_PATH || ':memory:',
  jwtSecret: process.env.JWT_SECRET || 'dev-jwt-secret-change-in-production',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '24h',
  rateLimitWindowMs: parsePositiveInt(process.env.RATE_LIMIT_WINDOW_MS, 900000),
  rateLimitMax: parsePositiveInt(process.env.RATE_LIMIT_MAX, 100),
  bodyLimit: process.env.BODY_LIMIT || '10mb',
  logLevel: process.env.LOG_LEVEL || 'info',
};

module.exports = config;
