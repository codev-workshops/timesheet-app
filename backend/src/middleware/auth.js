const { getDatabase } = require('../database/init');

// Cache known user emails per database instance to avoid per-request SELECT
const knownUsersByDb = new WeakMap();

function getKnownUsers(db) {
  let set = knownUsersByDb.get(db);
  if (!set) {
    set = new Set();
    knownUsersByDb.set(db, set);
  }
  return set;
}

// Simple email-based authentication middleware
function authenticateUser(req, res, next) {
  const userEmail = req.headers['x-user-email'];
  
  if (!userEmail) {
    return res.status(401).json({ error: 'User email required in x-user-email header' });
  }

  // Validate email format
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(userEmail)) {
    return res.status(400).json({ error: 'Invalid email format' });
  }

  const db = getDatabase();
  const knownUsers = getKnownUsers(db);

  if (knownUsers.has(userEmail)) {
    req.userEmail = userEmail;
    return next();
  }
  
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
        
        knownUsers.add(userEmail);
        req.userEmail = userEmail;
        next();
      });
    } else {
      knownUsers.add(userEmail);
      req.userEmail = userEmail;
      next();
    }
  });
}

module.exports = {
  authenticateUser
};
