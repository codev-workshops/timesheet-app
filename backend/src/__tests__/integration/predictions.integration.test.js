// Runs against a real in-memory SQLite database (the global setup mocks sqlite3).
jest.unmock('sqlite3');

const request = require('supertest');
const express = require('express');

jest.mock('../../middleware/auth', () => ({
  authenticateUser: (req, res, next) => {
    req.userEmail = req.headers['x-user-email'];
    next();
  }
}));

const { getDatabase, initializeDatabase, closeDatabase } = require('../../database/init');
const predictionRoutes = require('../../routes/predictions');
const workEntryRoutes = require('../../routes/workEntries');
const { errorHandler } = require('../../middleware/errorHandler');

const app = express();
app.use(express.json());
app.use('/api/predictions', predictionRoutes);
app.use('/api/work-entries', workEntryRoutes);
app.use(errorHandler);

const run = (sql, params = []) =>
  new Promise((resolve, reject) => {
    getDatabase().run(sql, params, function (err) {
      if (err) reject(err);
      else resolve(this);
    });
  });

const all = (sql, params = []) =>
  new Promise((resolve, reject) => {
    getDatabase().all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)));
  });

const workEntryColumns = async () =>
  (await all('PRAGMA table_info(work_entries)')).map((c) => c.name);

describe('Prediction persistence (real SQLite)', () => {
  let logSpy;

  beforeEach(() => {
    logSpy = jest.spyOn(console, 'log').mockImplementation();
  });

  afterEach(async () => {
    await closeDatabase();
    logSpy.mockRestore();
  });

  describe('migration', () => {
    test('adds nullable prediction columns', async () => {
      await initializeDatabase();

      const columns = await all('PRAGMA table_info(work_entries)');
      const predicted = columns.find((c) => c.name === 'predicted_hours');
      const version = columns.find((c) => c.name === 'prediction_model_version');

      expect(predicted).toMatchObject({ type: 'DECIMAL(5,2)', notnull: 0 });
      expect(version).toMatchObject({ type: 'TEXT', notnull: 0 });
    });

    test('is idempotent when run repeatedly', async () => {
      await initializeDatabase();
      await expect(initializeDatabase()).resolves.toBeUndefined();
      await expect(initializeDatabase()).resolves.toBeUndefined();

      const columns = await workEntryColumns();
      expect(columns.filter((c) => c === 'predicted_hours')).toHaveLength(1);
      expect(columns.filter((c) => c === 'prediction_model_version')).toHaveLength(1);
    });

    test('upgrades a legacy work_entries table and preserves existing rows', async () => {
      await run('CREATE TABLE users (email TEXT PRIMARY KEY)');
      await run('CREATE TABLE clients (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, user_email TEXT NOT NULL)');
      await run(`CREATE TABLE work_entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT, client_id INTEGER NOT NULL, user_email TEXT NOT NULL,
        hours DECIMAL(5,2) NOT NULL, description TEXT, date DATE NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP)`);
      await run("INSERT INTO work_entries (client_id, user_email, hours, date) VALUES (1, 'a@x.com', 3, '2024-01-01')");

      expect(await workEntryColumns()).not.toContain('predicted_hours');

      await initializeDatabase();

      expect(await workEntryColumns()).toEqual(
        expect.arrayContaining(['predicted_hours', 'prediction_model_version'])
      );
      const rows = await all('SELECT hours, predicted_hours, prediction_model_version FROM work_entries');
      expect(rows).toEqual([{ hours: 3, predicted_hours: null, prediction_model_version: null }]);
    });
  });

  describe('GET /api/predictions/accuracy', () => {
    const user = 'owner@example.com';
    const other = 'other@example.com';

    const insertEntry = (email, hours, predicted, version) =>
      run(
        `INSERT INTO work_entries (client_id, user_email, hours, date, predicted_hours, prediction_model_version)
         VALUES (1, ?, ?, '2024-01-15', ?, ?)`,
        [email, hours, predicted, version]
      );

    beforeEach(async () => {
      await initializeDatabase();
      await run('INSERT INTO users (email) VALUES (?), (?)', [user, other]);
      await run('INSERT INTO clients (name, user_email) VALUES (?, ?)', ['Acme', user]);

      await insertEntry(user, 8, 8, 'v1'); // error 0
      await insertEntry(user, 1.6, 1.1, 'v1'); // error 0.5 (boundary, within)
      await insertEntry(user, 4, 5, 'v2'); // error 1
      await insertEntry(user, 2.25, 3, 'v2'); // error 0.75
      await insertEntry(user, 6, null, null); // no prediction, excluded
      await insertEntry(other, 1, 9, 'v1'); // another user, excluded
    });

    test('aggregates MAE, count and within-±0.5h rate for the user only', async () => {
      const res = await request(app).get('/api/predictions/accuracy').set('x-user-email', user);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        count: 4,
        mae: 0.5625,
        withinHalfHourRate: 0.5,
        toleranceHours: 0.5,
        modelVersion: null
      });
    });

    test('filters by model version', async () => {
      const res = await request(app)
        .get('/api/predictions/accuracy?modelVersion=v2')
        .set('x-user-email', user);

      expect(res.body).toMatchObject({ count: 2, mae: 0.875, withinHalfHourRate: 0, modelVersion: 'v2' });
    });

    test('returns nulls when the user has no predictions', async () => {
      const res = await request(app)
        .get('/api/predictions/accuracy')
        .set('x-user-email', 'nobody@example.com');

      expect(res.body).toMatchObject({ count: 0, mae: null, withinHalfHourRate: null });
    });

    test('persists predictions through the work-entry API and feeds accuracy', async () => {
      const created = await request(app)
        .post('/api/work-entries')
        .set('x-user-email', user)
        .send({ clientId: 1, hours: 3, date: '2024-02-01', predictedHours: 2.5, predictionModelVersion: 'v3' });

      expect(created.status).toBe(201);
      expect(created.body.workEntry).toMatchObject({ hours: 3, predicted_hours: 2.5, prediction_model_version: 'v3' });

      const legacy = await request(app)
        .post('/api/work-entries')
        .set('x-user-email', user)
        .send({ clientId: 1, hours: 2, date: '2024-02-02' });

      expect(legacy.status).toBe(201);
      expect(legacy.body.workEntry).toMatchObject({ predicted_hours: null, prediction_model_version: null });

      const updated = await request(app)
        .put(`/api/work-entries/${legacy.body.workEntry.id}`)
        .set('x-user-email', user)
        .send({ predictedHours: 4, predictionModelVersion: 'v3' });

      expect(updated.status).toBe(200);
      expect(updated.body.workEntry).toMatchObject({ predicted_hours: 4, prediction_model_version: 'v3' });

      const accuracy = await request(app)
        .get('/api/predictions/accuracy?modelVersion=v3')
        .set('x-user-email', user);

      expect(accuracy.body).toMatchObject({ count: 2, mae: 1.25, withinHalfHourRate: 0.5 });
    });
  });
});
