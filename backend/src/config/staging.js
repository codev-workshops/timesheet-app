// Non-secret staging defaults. All secrets must be supplied via process.env.

module.exports = {
  logLevel: 'info',
  jwt: {
    expiresIn: '24h',
  },
};
