const { getDatabase } = require('../database/init');

const MAX_EMAIL_LENGTH = 254;

// Linear-time equivalent of /^[^\s@]+@[^\s@]+\.[^\s@]+$/ (avoids regex backtracking on long headers).
function isValidEmail(value) {
  if (typeof value !== 'string' || value.length > MAX_EMAIL_LENGTH || /\s/.test(value)) {
    return false;
  }
  const at = value.indexOf('@');
  if (at < 1 || at !== value.lastIndexOf('@')) {
    return false;
  }
  const domain = value.slice(at + 1);
  return domain.slice(1, -1).includes('.');
}

// Simple email-based authentication middleware.
// SECURITY: the x-user-email header is self-asserted and never verified, and unknown
// emails are auto-created, so any caller can act as any user. See SECURITY.md.
// TODO: replace with real authentication (credential check + signed session/JWT).
function authenticateUser(req, res, next) {
  const userEmail = req.headers['x-user-email'];
  
  if (!userEmail) {
    return res.status(401).json({ error: 'User email required in x-user-email header' });
  }

  if (!isValidEmail(userEmail)) {
    return res.status(400).json({ error: 'Invalid email format' });
  }

  const db = getDatabase();
  
  // Check if user exists, create if not
  db.get('SELECT email FROM users WHERE email = ?', [userEmail], (err, row) => {
    if (err) {
      console.error('Database error:', err);
      return res.status(500).json({ error: 'Internal server error' });
    }
    
    if (!row) {
      // Create new user
      db.run('INSERT INTO users (email) VALUES (?)', [userEmail], (err) => {
        if (err) {
          console.error('Error creating user:', err);
          return res.status(500).json({ error: 'Failed to create user' });
        }
        
        req.userEmail = userEmail;
        next();
      });
    } else {
      req.userEmail = userEmail;
      next();
    }
  });
}

module.exports = {
  authenticateUser,
  isValidEmail
};
