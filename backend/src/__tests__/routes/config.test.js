const request = require('supertest');
const express = require('express');
const configRoutes = require('../../routes/config');
const { loadFeatureFlags } = require('../../config/featureFlags');

jest.mock('../../config/featureFlags');

const app = express();
app.use('/api/config', configRoutes);
app.use((err, req, res, next) => {
  res.status(500).json({ error: 'Internal server error' });
});

describe('Config Routes', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  test('GET /api/config/features returns flags without authentication', async () => {
    loadFeatureFlags.mockReturnValue({ darkMode: true });

    const response = await request(app).get('/api/config/features');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ features: { darkMode: true } });
  });

  test('GET /api/config/features returns 500 when flags cannot be loaded', async () => {
    loadFeatureFlags.mockImplementation(() => {
      throw new Error('bad file');
    });

    const response = await request(app).get('/api/config/features');

    expect(response.status).toBe(500);
    expect(response.body).toEqual({ error: 'Internal server error' });
  });
});
