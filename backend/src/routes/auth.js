const express = require('express');
const bcrypt = require('bcryptjs');
const { getDatabase } = require('../database/init');
const { registerSchema, loginSchema } = require('../validation/schemas');
const { authenticateUser, signToken } = require('../middleware/auth');

const router = express.Router();
const BCRYPT_SALT_ROUNDS = 10;

// Register endpoint - creates a new user with hashed password and returns a JWT
router.post('/register', async (req, res, next) => {
  try {
    const { error, value } = registerSchema.validate(req.body);
    if (error) {
      return next(error);
    }

    const { email, password } = value;
    const db = getDatabase();

    db.get('SELECT email FROM users WHERE email = ?', [email], async (err, row) => {
      if (err) {
        console.error('Database error:', err);
        return res.status(500).json({ error: 'Internal server error' });
      }

      if (row) {
        return res.status(409).json({ error: 'An account with this email already exists' });
      }

      try {
        const passwordHash = await bcrypt.hash(password, BCRYPT_SALT_ROUNDS);
        const createdAt = new Date().toISOString();

        db.run(
          'INSERT INTO users (email, password_hash) VALUES (?, ?)',
          [email, passwordHash],
          function(insertErr) {
            if (insertErr) {
              if (insertErr.code === 'SQLITE_CONSTRAINT' || (insertErr.message && insertErr.message.includes('UNIQUE'))) {
                return res.status(409).json({ error: 'An account with this email already exists' });
              }
              console.error('Error creating user:', insertErr);
              return res.status(500).json({ error: 'Failed to create user' });
            }

            const token = signToken(email);
            res.status(201).json({
              message: 'User registered successfully',
              token,
              user: {
                email,
                createdAt
              }
            });
          }
        );
      } catch (hashError) {
        console.error('Password hashing error:', hashError);
        return res.status(500).json({ error: 'Internal server error' });
      }
    });
  } catch (error) {
    next(error);
  }
});

// Login endpoint - verifies email and password and returns a JWT
router.post('/login', async (req, res, next) => {
  try {
    const { error, value } = loginSchema.validate(req.body);
    if (error) {
      return next(error);
    }

    const { email, password } = value;
    const db = getDatabase();

    db.get(
      'SELECT email, password_hash, created_at FROM users WHERE email = ?',
      [email],
      async (err, row) => {
        if (err) {
          console.error('Database error:', err);
          return res.status(500).json({ error: 'Internal server error' });
        }

        if (!row || !row.password_hash) {
          return res.status(401).json({ error: 'Invalid email or password' });
        }

        try {
          const isValidPassword = await bcrypt.compare(password, row.password_hash);
          if (!isValidPassword) {
            return res.status(401).json({ error: 'Invalid email or password' });
          }

          const token = signToken(row.email);
          return res.json({
            message: 'Login successful',
            token,
            user: {
              email: row.email,
              createdAt: row.created_at
            }
          });
        } catch (compareError) {
          console.error('Password verification error:', compareError);
          return res.status(500).json({ error: 'Internal server error' });
        }
      }
    );
  } catch (error) {
    next(error);
  }
});

// Get current user info
router.get('/me', authenticateUser, (req, res) => {
  const db = getDatabase();

  db.get('SELECT email, created_at FROM users WHERE email = ?', [req.userEmail], (err, row) => {
    if (err) {
      console.error('Database error:', err);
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
