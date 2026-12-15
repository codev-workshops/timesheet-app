require('./env');

function requiredEnv(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

module.exports = {
  jwt: {
    secret: requiredEnv('JWT_SECRET'),
    expiresIn: process.env.JWT_EXPIRES_IN || '24h',
  },
  database: {
    url: requiredEnv('DATABASE_URL'),
  },
  sendgrid: {
    apiKey: requiredEnv('SENDGRID_API_KEY'),
  },
};
