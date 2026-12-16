// Non-secret production defaults. All secrets must be supplied via process.env.

module.exports = {
  logLevel: 'warn',
  jwt: {
    expiresIn: '24h',
  },
};
