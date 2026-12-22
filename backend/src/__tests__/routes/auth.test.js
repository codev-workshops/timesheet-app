const request = require('supertest');
const express = require('express');
const jwt = require('jsonwebtoken');
const { config } = require('../../config');
const { issueToken } = require('../../middleware/auth');
const authRoutes = require('../../routes/auth');
const { getDatabase } = require('../../database/init');

jest.mock('../../database/init');

const app = express();
app.use(express.json());
app.use('/api/auth', authRoutes);
// Add error handler for Joi validation
app.use((err, req, res, next) => {
  if (err.isJoi) {
    return res.status(400).json({ error: 'Validation error' });
  }
  res.status(500).json({ error: 'Internal server error' });
});

describe('Auth Routes', () => {
  let mockDb;

  beforeEach(() => {
    mockDb = {
      queryOne: jest.fn(),
      query: jest.fn()
    };
    getDatabase.mockReturnValue(mockDb);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('POST /api/auth/login', () => {
    test('refuses email login in OIDC mode before querying users', async () => {
      const mode = jest.replaceProperty(config, 'authMode', 'oidc');
      try {
        await request(app).post('/api/auth/login').send({ email: 'user@example.com' }).expect(404);
        expect(getDatabase).not.toHaveBeenCalled();
        await request(app).get('/api/auth/mode').expect(200, { mode: 'oidc' });
      } finally {
        mode.restore();
      }
    });

    test('should login existing user', async () => {
      const existingUser = {
        email: 'existing@example.com',
        created_at: '2024-01-01T00:00:00.000Z'
      };

      mockDb.queryOne.mockImplementation((query, params, callback) => {
        callback(null, existingUser);
      });

      const response = await request(app)
        .post('/api/auth/login')
        .send({ email: 'existing@example.com' });

      expect(response.status).toBe(200);
      expect(response.body.message).toBe('Login successful');
      expect(response.body.user.email).toBe('existing@example.com');
      expect(jwt.verify(response.body.token, config.jwtSecret)).toMatchObject({ sub: 'existing@example.com' });
    });

    test('should create new user on first login', async () => {
      mockDb.queryOne.mockImplementation((query, params, callback) => {
        callback(null, null); // User doesn't exist
      });

      mockDb.query.mockImplementation((query, params, callback) => {
        callback(null, { rows: [{ created_at: '2024-01-01T00:00:00.000Z' }], rowCount: 1 });
      });

      const response = await request(app)
        .post('/api/auth/login')
        .send({ email: 'newuser@example.com' });

      expect(response.status).toBe(201);
      expect(response.body.message).toBe('User created and logged in successfully');
      expect(response.body.user.email).toBe('newuser@example.com');
      const token = jwt.verify(response.body.token, config.jwtSecret);
      expect(token.sub).toBe('newuser@example.com');
      expect(token.exp - token.iat).toBe(24 * 60 * 60);
      expect(mockDb.query).toHaveBeenCalledWith(
        'INSERT INTO users (email) VALUES ($1) ON CONFLICT (email) DO NOTHING RETURNING created_at',
        ['newuser@example.com'],
        expect.any(Function)
      );
    });

    test('should return 400 for invalid email', async () => {
      const response = await request(app)
        .post('/api/auth/login')
        .send({ email: 'invalid-email' });

      expect(response.status).toBe(400);
      expect(response.body.error).toBe('Validation error');
    });

    test('should return 400 for missing email', async () => {
      const response = await request(app)
        .post('/api/auth/login')
        .send({});

      expect(response.status).toBe(400);
      expect(response.body.error).toBe('Validation error');
    });

    test('should handle database error when checking user', async () => {
      mockDb.queryOne.mockImplementation((query, params, callback) => {
        callback(new Error('Database error'), null);
      });

      const response = await request(app)
        .post('/api/auth/login')
        .send({ email: 'test@example.com' });

      expect(response.status).toBe(500);
      expect(response.body).toEqual({ error: 'Internal server error' });
    });

    test('should handle database error when creating user', async () => {
      mockDb.queryOne.mockImplementation((query, params, callback) => {
        callback(null, null);
      });

      mockDb.query.mockImplementation((query, params, callback) => {
        callback(new Error('Insert failed'));
      });

      const response = await request(app)
        .post('/api/auth/login')
        .send({ email: 'newuser@example.com' });

      expect(response.status).toBe(500);
      expect(response.body).toEqual({ error: 'Failed to create user' });
    });

    test('should handle unexpected errors in try-catch block', async () => {
      getDatabase.mockImplementation(() => {
        throw new Error('Unexpected error');
      });

      const response = await request(app)
        .post('/api/auth/login')
        .send({ email: 'test@example.com' });

      expect(response.status).toBe(500);
      expect(response.body).toEqual({ error: 'Internal server error' });
    });
  });

  describe('GET /api/auth/me', () => {
    test('should return current user info', async () => {
      const user = {
        email: 'test@example.com',
        created_at: '2024-01-01T00:00:00.000Z'
      };

      mockDb.queryOne.mockImplementation((query, params, callback) => {
        callback(null, user);
      });

      const response = await request(app)
        .get('/api/auth/me')
        .auth(issueToken('test@example.com'), { type: 'bearer' });

      expect(response.status).toBe(200);
      expect(response.body.user.email).toBe('test@example.com');
      expect(response.body.user.createdAt).toBe('2024-01-01T00:00:00.000Z');
    });

    test('should return 401 if only an email header is provided', async () => {
      const response = await request(app).get('/api/auth/me').set('x-user-email', 'test@example.com');

      expect(response.status).toBe(401);
      expect(response.body).toEqual({ error: 'Bearer token required' });
    });

    test('should return 404 if user not found', async () => {
      mockDb.queryOne.mockImplementation((query, params, callback) => {
        callback(null, null);
      });

      const response = await request(app)
        .get('/api/auth/me')
        .auth(issueToken('test@example.com'), { type: 'bearer' });

      expect(response.status).toBe(404);
      expect(response.body).toEqual({ error: 'User not found' });
    });

    test('should handle database error', async () => {
      mockDb.queryOne.mockImplementation((query, params, callback) => {
        callback(new Error('Database error'), null);
      });

      const response = await request(app)
        .get('/api/auth/me')
        .auth(issueToken('test@example.com'), { type: 'bearer' });

      expect(response.status).toBe(500);
      expect(response.body).toEqual({ error: 'Internal server error' });
    });
  });
});
