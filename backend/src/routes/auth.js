const express = require('express');
const { logger } = require('../logger');
const { getDatabase } = require('../database/init');
const { emailSchema } = require('../validation/schemas');
const { authenticateUser, issueToken } = require('../middleware/auth');
const { oidcRouter } = require('./oidc');
const { config } = require('../config');

const router = express.Router();

router.get('/mode', (req, res) => res.json({ mode: config.authMode }));
router.use('/oidc', oidcRouter);

// Login endpoint - creates user if doesn't exist
router.post('/login', async (req, res, next) => {
  if (config.authMode !== 'dev') return res.status(404).json({ error: 'Route not found' });
  try {
    const { error, value } = emailSchema.validate(req.body);
    if (error) {
      return next(error);
    }

    const { email } = value;
    const db = getDatabase();

    // Check if user exists
    db.queryOne('SELECT email, created_at FROM users WHERE email = $1', [email], (err, row) => {
      if (err) {
        (req.log ?? logger).error({ err }, 'Database error');
        return res.status(500).json({ error: 'Internal server error' });
      }

      if (row) {
        // User exists
        return res.json({
          message: 'Login successful',
          token: issueToken(row.email),
          user: {
            email: row.email,
            createdAt: row.created_at
          }
        });
      } else {
        // Create new user
        db.query('INSERT INTO users (email) VALUES ($1) ON CONFLICT (email) DO NOTHING RETURNING created_at',
          [email], (err, result) => {
            if (err) {
              (req.log ?? logger).error({ err }, 'Error creating user');
              return res.status(500).json({ error: 'Failed to create user' });
            }

            if (!result.rowCount) {
              return db.queryOne('SELECT email, created_at FROM users WHERE email = $1', [email],
                (lookupError, user) => {
                  if (lookupError || !user) {
                    (req.log ?? logger).error({ err: lookupError }, 'Database error');
                    return res.status(500).json({ error: 'Internal server error' });
                  }
                  res.json({
                    message: 'Login successful',
                    token: issueToken(user.email),
                    user: { email: user.email, createdAt: user.created_at }
                  });
                });
            }

            res.status(201).json({
              message: 'User created and logged in successfully',
              token: issueToken(email),
              user: { email, createdAt: result.rows[0].created_at }
            });
          });
      }
    });
  } catch (error) {
    next(error);
  }
});

// Get current user info
router.get('/me', authenticateUser, (req, res) => {
  const db = getDatabase();
  
  db.queryOne('SELECT email, created_at FROM users WHERE email = $1', [req.userEmail], (err, row) => {
    if (err) {
      (req.log ?? logger).error({ err }, 'Database error');
      return res.status(500).json({ error: 'Internal server error' });
    }

    if (!row) {
      return res.status(404).json({ error: 'User not found' });
    }

    res.json({
      user: {
        email: row.email,
        createdAt: row.created_at
      }
    });
  });
});

module.exports = router;
