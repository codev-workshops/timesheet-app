const request = require('supertest');
const express = require('express');
const configRoutes = require('../../routes/config');
const { loadFeatureFlags } = require('../../config/featureFlags');
const { authenticateUser } = require('../../middleware/auth');

jest.mock('../../config/featureFlags');
jest.mock('../../middleware/auth');

const app = express();
app.use('/api/config', configRoutes);
app.use((err, req, res, next) => {
  res.status(500).json({ error: 'Internal server error' });
});

describe('Config Routes', () => {
  beforeEach(() => {
    authenticateUser.mockImplementation((req, res, next) => {
      if (!req.headers['x-user-email']) {
        return res.status(401).json({ error: 'User email required in x-user-email header' });
      }
      req.userEmail = req.headers['x-user-email'];
      next();
    });
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  test('GET /api/config/features returns flags for an authenticated user', async () => {
    loadFeatureFlags.mockReturnValue({ darkMode: true });

    const response = await request(app)
      .get('/api/config/features')
      .set('x-user-email', 'test@example.com');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ features: { darkMode: true } });
  });

  test('GET /api/config/features requires authentication', async () => {
    const response = await request(app).get('/api/config/features');

    expect(response.status).toBe(401);
    expect(loadFeatureFlags).not.toHaveBeenCalled();
  });

  test('GET /api/config/features hides load error details', async () => {
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    loadFeatureFlags.mockImplementation(() => {
      throw new Error('Feature flags file /srv/app/config/flags.json must contain a JSON object');
    });

    const response = await request(app)
      .get('/api/config/features')
      .set('x-user-email', 'test@example.com');

    expect(response.status).toBe(500);
    expect(response.body).toEqual({ error: 'Failed to load feature flags' });
    consoleErrorSpy.mockRestore();
  });
});
