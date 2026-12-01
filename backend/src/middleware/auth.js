const { getDatabase } = require('../database/init');

function readLegacyUserEmail(req, res) {
  const userEmail = req.headers['x-user-email'];
  
  if (!userEmail) {
    res.status(401).json({ error: 'User email required in x-user-email header' });
    return null;
  }

  // Validate email format
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(userEmail)) {
    res.status(400).json({ error: 'Invalid email format' });
    return null;
  }
  return userEmail;
}

// Simple email-based authentication middleware
function authenticateUser(req, res, next) {
  const userEmail = readLegacyUserEmail(req, res);
  if (!userEmail) return;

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

function requireVerifiedUser(req, res, next) {
  if (typeof req.userEmail !== 'string' || !req.userEmail) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  next();
}

function rejectUnverifiedPrediction(req, res) {
  if (readLegacyUserEmail(req, res)) {
    res.status(503).json({ error: 'Verified prediction identity unavailable' });
  }
}

module.exports = {
  authenticateUser,
  requireVerifiedUser,
  rejectUnverifiedPrediction
};
