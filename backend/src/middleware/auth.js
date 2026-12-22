const jwt = require('jsonwebtoken');
const { config } = require('../config');
const { emailSchema } = require('../validation/schemas');

const oidcIssuer = 'timesheet:oidc';

function issueToken(email, mode = 'dev') {
  return jwt.sign({}, config.jwtSecret, {
    algorithm: 'HS256',
    subject: email,
    expiresIn: '24h',
    ...(mode === 'oidc' && { issuer: oidcIssuer })
  });
}

function authenticateUser(req, res, next) {
  const match = req.headers.authorization?.match(/^Bearer (\S+)$/i);
  if (!match) {
    return res.status(401).json({ error: 'Bearer token required' });
  }

  let payload;
  try {
    payload = jwt.verify(match[1], config.jwtSecret, {
      algorithms: ['HS256'],
      ...(config.authMode === 'oidc' && { issuer: oidcIssuer })
    });
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }

  if (typeof payload !== 'object' || typeof payload.exp !== 'number' ||
      emailSchema.validate({ email: payload.sub }).error) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }

  req.userEmail = payload.sub;
  next();
}

module.exports = { authenticateUser, issueToken };
