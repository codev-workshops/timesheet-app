const request = require('supertest');
const express = require('express');
const { getFeatureFlags } = require('../../config/featureFlags');
const configRoutes = require('../../routes/config');

jest.mock('../../config/featureFlags');

const app = express();
app.use('/api/config', configRoutes);

describe('Config Routes', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('GET /api/config/features', () => {
    test.each([true, false])('returns darkMode=%s without authentication', async (darkMode) => {
      getFeatureFlags.mockReturnValue({ darkMode });

      const response = await request(app).get('/api/config/features');

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ features: { darkMode } });
    });
  });
});
