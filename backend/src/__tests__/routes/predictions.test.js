const request = require('supertest');
const express = require('express');
const predictionRoutes = require('../../routes/predictions');
const { getDatabase } = require('../../database/init');
const { errorHandler } = require('../../middleware/errorHandler');

jest.mock('../../database/init');
jest.mock('../../middleware/auth', () => ({
  authenticateUser: (req, res, next) => {
    req.userEmail = 'test@example.com';
    next();
  }
}));

const app = express();
app.use(express.json());
app.use('/api/predictions', predictionRoutes);
app.use(errorHandler);

describe('Prediction Routes', () => {
  let mockDb;
  let errorSpy;

  beforeEach(() => {
    mockDb = { get: jest.fn() };
    getDatabase.mockReturnValue(mockDb);
    errorSpy = jest.spyOn(console, 'error').mockImplementation();
  });

  afterEach(() => {
    errorSpy.mockRestore();
    jest.clearAllMocks();
  });

  describe('GET /api/predictions/accuracy', () => {
    test('should return aggregated accuracy scoped to the user', async () => {
      mockDb.get.mockImplementation((query, params, callback) => {
        callback(null, { count: 3, mae: 0.41666666, within_count: 2 });
      });

      const response = await request(app).get('/api/predictions/accuracy');

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        count: 3,
        mae: 0.4167,
        withinHalfHourRate: 0.6667,
        toleranceHours: 0.5,
        modelVersion: null
      });
      const [query, params] = mockDb.get.mock.calls[0];
      expect(query).toContain('user_email = ?');
      expect(query).toContain('predicted_hours IS NOT NULL');
      expect(params).toEqual([50, 'test@example.com']);
    });

    test('should filter by modelVersion with a parameterized clause', async () => {
      mockDb.get.mockImplementation((query, params, callback) => {
        callback(null, { count: 1, mae: 0, within_count: 1 });
      });

      const response = await request(app).get('/api/predictions/accuracy?modelVersion=v2');

      expect(response.status).toBe(200);
      expect(response.body.modelVersion).toBe('v2');
      const [query, params] = mockDb.get.mock.calls[0];
      expect(query).toContain('AND prediction_model_version = ?');
      expect(params).toEqual([50, 'test@example.com', 'v2']);
    });

    test('should return null metrics when there are no predictions', async () => {
      mockDb.get.mockImplementation((query, params, callback) => {
        callback(null, { count: 0, mae: null, within_count: null });
      });

      const response = await request(app).get('/api/predictions/accuracy');

      expect(response.body).toMatchObject({ count: 0, mae: null, withinHalfHourRate: null });
    });

    test('should return 400 for unknown query parameters', async () => {
      const response = await request(app).get('/api/predictions/accuracy?userEmail=x@y.com');

      expect(response.status).toBe(400);
      expect(mockDb.get).not.toHaveBeenCalled();
    });

    test('should return 500 on database error', async () => {
      mockDb.get.mockImplementation((query, params, callback) => {
        callback(new Error('boom'));
      });

      const response = await request(app).get('/api/predictions/accuracy');

      expect(response.status).toBe(500);
      expect(response.body).toEqual({ error: 'Internal server error' });
    });
  });
});
