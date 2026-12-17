const jwt = require('jsonwebtoken');
const { getDatabase } = require('../database/init');

// Development fallback secret; set JWT_SECRET env var in production
const DEV_JWT_SECRET = 'dev-fallback-jwt-secret-change-in-production';
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '24h';

function getJwtSecret() {
  return process.env.JWT_SECRET || DEV_JWT_SECRET;
}

function signToken(email) {
  return jwt.sign({ email }, getJwtSecret(), { expiresIn: JWT_EXPIRES_IN });
}

// JWT Bearer token authentication middleware
function authenticateUser(req, res, next) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authorization token required' });
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return res.status(401).json({ error: 'Authorization token required' });
  }

  let decoded;
  try {
    decoded = jwt.verify(token, getJwtSecret());
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }

  const userEmail = decoded && decoded.email;
  if (!userEmail || typeof userEmail !== 'string') {
    return res.status(401).json({ error: 'Invalid token payload' });
  }

  // Validate email format
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(userEmail)) {
    return res.status(400).json({ error: 'Invalid email format' });
  }

  const db = getDatabase();

  db.get('SELECT email FROM users WHERE email = ?', [userEmail], (err, row) => {
    if (err) {
      console.error('Database error:', err);
      return res.status(500).json({ error: 'Internal server error' });
    }

    if (!row) {
      return res.status(401).json({ error: 'User not found' });
    }

    req.userEmail = row.email;
    next();
  });
}

module.exports = {
  authenticateUser,
  getJwtSecret,
  signToken,
  DEV_JWT_SECRET
};
