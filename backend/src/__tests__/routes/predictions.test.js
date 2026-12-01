const request = require('supertest');
const express = require('express');
const predictionRoutes = require('../../routes/predictions');
const { clearPredictionCache } = require('../../routes/predictions');
const { errorHandler } = require('../../middleware/errorHandler');
const { getDatabase } = require('../../database/init');

jest.mock('../../database/init');
jest.mock('../../middleware/auth', () => ({
  authenticateUser: (req, res, next) => {
    req.userEmail = req.headers['x-user-email'] || 'test@example.com';
    next();
  }
}));

const app = express();
app.use(express.json());
app.use('/api/predictions', predictionRoutes);
app.use(errorHandler);

const OWNED_CLIENTS = { 'test@example.com': [1], 'other@example.com': [2] };

function mockFetchResponse(status, body) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body)
  });
}

describe('Prediction Routes', () => {
  let mockDb;
  let fetchSpy;
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.ML_SERVICE_URL = 'http://ml.test/';
    process.env.ML_SERVICE_TIMEOUT_MS = '50';
    delete process.env.PREDICTION_CACHE_TTL_MS;
    clearPredictionCache();

    mockDb = {
      get: jest.fn((query, [clientId, userEmail], callback) => {
        const owned = (OWNED_CLIENTS[userEmail] || []).includes(clientId);
        callback(null, owned ? { id: clientId } : undefined);
      })
    };
    getDatabase.mockReturnValue(mockDb);

    fetchSpy = jest.spyOn(global, 'fetch');
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.restoreAllMocks();
  });

  describe('POST /api/predictions/duration', () => {
    test('returns the ML service prediction on success', async () => {
      fetchSpy.mockImplementation(() => mockFetchResponse(200, { predicted_hours: 2.5, confidence: 0.8 }));

      const response = await request(app)
        .post('/api/predictions/duration')
        .send({ description: '  Code review  ', client_id: 1 });

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ predicted_hours: 2.5, confidence: 0.8 });
      expect(mockDb.get).toHaveBeenCalledWith(
        expect.stringContaining('WHERE id = ? AND user_email = ?'),
        [1, 'test@example.com'],
        expect.any(Function)
      );
      expect(fetchSpy).toHaveBeenCalledWith(
        'http://ml.test/predict/duration',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ description: 'Code review', client_id: 1 })
        })
      );
    });

    test('caches predictions by normalized description', async () => {
      fetchSpy.mockImplementation(() => mockFetchResponse(200, { predicted_hours: 1 }));

      await request(app).post('/api/predictions/duration').send({ description: 'Code Review', client_id: 1 });
      const response = await request(app)
        .post('/api/predictions/duration')
        .send({ description: '  code   review ', client_id: 1 });

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ predicted_hours: 1 });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    test('does not cache when TTL is 0', async () => {
      process.env.PREDICTION_CACHE_TTL_MS = '0';
      fetchSpy.mockImplementation(() => mockFetchResponse(200, { predicted_hours: 1 }));

      await request(app).post('/api/predictions/duration').send({ description: 'Code review', client_id: 1 });
      await request(app).post('/api/predictions/duration').send({ description: 'Code review', client_id: 1 });

      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    test.each([
      [{ client_id: 1 }],
      [{ description: '   ', client_id: 1 }],
      [{ description: 'Code review' }],
      [{ description: 'Code review', client_id: 'abc' }],
      [{ description: 'Code review', client_id: -1 }],
      [{ description: 'x'.repeat(1001), client_id: 1 }]
    ])('returns 400 for invalid body %j', async (body) => {
      const response = await request(app).post('/api/predictions/duration').send(body);

      expect(response.status).toBe(400);
      expect(response.body.error).toBe('Validation error');
      expect(mockDb.get).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    test('returns 404 when client belongs to another user', async () => {
      const response = await request(app)
        .post('/api/predictions/duration')
        .set('x-user-email', 'test@example.com')
        .send({ description: 'Code review', client_id: 2 });

      expect(response.status).toBe(404);
      expect(response.body).toEqual({ error: 'Client not found' });
      expect(mockDb.get).toHaveBeenCalledWith(
        expect.any(String),
        [2, 'test@example.com'],
        expect.any(Function)
      );
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    test('returns 500 on database error', async () => {
      mockDb.get.mockImplementation((query, params, callback) => callback(new Error('db down')));

      const response = await request(app)
        .post('/api/predictions/duration')
        .send({ description: 'Code review', client_id: 1 });

      expect(response.status).toBe(500);
      expect(response.body).toEqual({ error: 'Internal server error' });
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    test('returns 503 when the ML service is unreachable', async () => {
      fetchSpy.mockRejectedValue(new TypeError('fetch failed'));

      const response = await request(app)
        .post('/api/predictions/duration')
        .send({ description: 'Code review', client_id: 1 });

      expect(response.status).toBe(503);
      expect(response.body).toEqual({ error: 'Prediction service unavailable' });
    });

    test('returns 503 when the ML service returns 5xx', async () => {
      fetchSpy.mockImplementation(() => mockFetchResponse(500, { detail: 'boom' }));

      const response = await request(app)
        .post('/api/predictions/duration')
        .send({ description: 'Code review', client_id: 1 });

      expect(response.status).toBe(503);
      expect(response.body).toEqual({ error: 'Prediction service unavailable' });
    });

    test('returns 503 when the ML service returns an invalid body', async () => {
      fetchSpy.mockImplementation(() => mockFetchResponse(200, null));

      const response = await request(app)
        .post('/api/predictions/duration')
        .send({ description: 'Code review', client_id: 1 });

      expect(response.status).toBe(503);
    });

    test('returns 503 when the ML service times out', async () => {
      fetchSpy.mockImplementation((url, { signal }) => new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      }));

      const response = await request(app)
        .post('/api/predictions/duration')
        .send({ description: 'Code review', client_id: 1 });

      expect(response.status).toBe(503);
      expect(response.body).toEqual({ error: 'Prediction service unavailable' });
    });

    test('does not cache failed predictions', async () => {
      fetchSpy
        .mockImplementationOnce(() => mockFetchResponse(503, {}))
        .mockImplementationOnce(() => mockFetchResponse(200, { predicted_hours: 3 }));

      const first = await request(app).post('/api/predictions/duration').send({ description: 'Code review', client_id: 1 });
      const second = await request(app).post('/api/predictions/duration').send({ description: 'Code review', client_id: 1 });

      expect(first.status).toBe(503);
      expect(second.status).toBe(200);
      expect(second.body).toEqual({ predicted_hours: 3 });
    });
  });
});
