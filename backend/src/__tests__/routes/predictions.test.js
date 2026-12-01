// Uses a real in-memory SQLite database instead of the global sqlite3 mock
jest.unmock('sqlite3');

const request = require('supertest');
const express = require('express');
const predictionRoutes = require('../../routes/predictions');
const { getDatabase, initializeDatabase, closeDatabase } = require('../../database/init');
const { errorHandler } = require('../../middleware/errorHandler');

const USER = 'owner@example.com';
const OTHER_USER = 'other@example.com';

const app = express();
app.use(express.json());
app.use('/api/work-entries', predictionRoutes);
app.use(errorHandler);

function run(sql, params = []) {
  return new Promise((resolve, reject) => {
    getDatabase().run(sql, params, function onRun(err) {
      return err ? reject(err) : resolve(this);
    });
  });
}

function predict(body, email = USER) {
  const req = request(app).post('/api/work-entries/predict-duration');
  if (email) {
    req.set('x-user-email', email);
  }
  return req.send(body);
}

function mockMlResponse(body, status = 200) {
  return jest.spyOn(global, 'fetch').mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body
  });
}

describe('POST /api/work-entries/predict-duration', () => {
  let clientWithHistory;
  let clientWithoutHistory;
  let otherUsersClient;
  const validBody = () => ({ clientId: clientWithHistory, description: 'Fix login bug', date: '2025-04-07' });

  beforeAll(async () => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    await initializeDatabase();
    await run('INSERT INTO users (email) VALUES (?), (?)', [USER, OTHER_USER]);
    clientWithHistory = (await run('INSERT INTO clients (name, user_email) VALUES (?, ?)', ['Acme', USER])).lastID;
    clientWithoutHistory = (await run('INSERT INTO clients (name, user_email) VALUES (?, ?)', ['New', USER])).lastID;
    otherUsersClient = (await run('INSERT INTO clients (name, user_email) VALUES (?, ?)', ['Theirs', OTHER_USER])).lastID;
    for (const hours of [2, 3, 4.5]) {
      await run(
        'INSERT INTO work_entries (client_id, user_email, hours, description, date) VALUES (?, ?, ?, ?, ?)',
        [clientWithHistory, USER, hours, 'Past work', '2025-01-01']
      );
    }
    // Another user's entries on the same client id must not leak into the fallback mean
    await run(
      'INSERT INTO work_entries (client_id, user_email, hours, description, date) VALUES (?, ?, ?, ?, ?)',
      [clientWithHistory, OTHER_USER, 20, 'Not mine', '2025-01-01']
    );
  });

  afterAll(async () => {
    await closeDatabase();
    jest.restoreAllMocks();
  });

  beforeEach(() => {
    process.env.ML_SERVICE_URL = 'http://ml.test:8000';
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    delete process.env.ML_SERVICE_URL;
    global.fetch.mockRestore?.();
    console.warn.mockRestore();
    console.error.mockRestore();
  });

  describe('authentication', () => {
    test('returns 401 without x-user-email header', async () => {
      const res = await predict(validBody(), null);
      expect(res.status).toBe(401);
    });

    test('returns 400 for a malformed x-user-email header', async () => {
      const res = await predict(validBody(), 'not-an-email');
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: 'Invalid email format' });
    });
  });

  describe('validation', () => {
    test.each([
      ['missing clientId', { description: 'Fix bug', date: '2025-04-07' }],
      ['non-integer clientId', { clientId: 1.5, description: 'Fix bug', date: '2025-04-07' }],
      ['missing description', { clientId: 1, date: '2025-04-07' }],
      ['blank description', { clientId: 1, description: '   ', date: '2025-04-07' }],
      ['non-string description', { clientId: 1, description: 42, date: '2025-04-07' }],
      ['missing date', { clientId: 1, description: 'Fix bug' }],
      ['non-ISO date', { clientId: 1, description: 'Fix bug', date: '07/04/2025' }]
    ])('returns 400 for %s', async (_label, body) => {
      const fetchSpy = jest.spyOn(global, 'fetch');
      const res = await predict(body);
      expect(res.status).toBe(400);
      expect(res.body.error).toBe('Validation error');
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    test('returns 400 for a client owned by another user', async () => {
      const fetchSpy = jest.spyOn(global, 'fetch');
      const res = await predict({ ...validBody(), clientId: otherUsersClient });
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: 'Client not found or does not belong to user' });
      expect(fetchSpy).not.toHaveBeenCalled();
    });
  });

  describe('model prediction', () => {
    test('proxies to the ML service and returns its rounded prediction', async () => {
      const fetchSpy = mockMlResponse({ predictedHours: 3.456 });
      const res = await predict({ ...validBody(), date: '2025-04-07T10:30:00.000Z' });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ predictedHours: 3.46, source: 'model' });
      const [url, options] = fetchSpy.mock.calls[0];
      expect(url).toBe('http://ml.test:8000/predict');
      expect(options.method).toBe('POST');
      expect(JSON.parse(options.body)).toEqual({
        clientId: clientWithHistory,
        description: 'Fix login bug',
        date: '2025-04-07'
      });
    });

    test('defaults ML_SERVICE_URL to http://localhost:8000', async () => {
      delete process.env.ML_SERVICE_URL;
      const fetchSpy = mockMlResponse({ predictedHours: 2 });
      await predict(validBody());
      expect(fetchSpy.mock.calls[0][0]).toBe('http://localhost:8000/predict');
    });
  });

  describe('fallback to historical mean', () => {
    test('uses the client mean when the ML service is unreachable', async () => {
      jest.spyOn(global, 'fetch').mockRejectedValue(new Error('ECONNREFUSED'));
      const res = await predict(validBody());
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ predictedHours: 3.17, source: 'historical_mean' });
    });

    test('uses the client mean when the ML service returns an error status', async () => {
      mockMlResponse({ detail: 'boom' }, 500);
      const res = await predict(validBody());
      expect(res.body).toEqual({ predictedHours: 3.17, source: 'historical_mean' });
    });

    test('uses the client mean when the ML service returns an out-of-range prediction', async () => {
      mockMlResponse({ predictedHours: 30 });
      const res = await predict(validBody());
      expect(res.body).toEqual({ predictedHours: 3.17, source: 'historical_mean' });
    });

    test('returns 503 when the ML service fails and the client has no history', async () => {
      jest.spyOn(global, 'fetch').mockRejectedValue(new Error('ECONNREFUSED'));
      const res = await predict({ ...validBody(), clientId: clientWithoutHistory });
      expect(res.status).toBe(503);
      expect(res.body.error).toMatch(/Prediction unavailable/);
    });
  });
});
