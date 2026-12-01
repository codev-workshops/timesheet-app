const request = require('supertest');
const database = require('../../database/init');
const backendServer = require('../../server');

jest.unmock('sqlite3');

const A = 'alice@synthetic.test';
const B = 'bob@synthetic.test';
const VERSION = 'cod10-01f21ac1f5b4';

function sql(db, method, statement, params = []) {
  return new Promise((resolve, reject) => {
    db[method](statement, params, function (error, result) {
      if (error) reject(error);
      else resolve(method === 'run' ? this.lastID : result);
    });
  });
}

describe('COD-16 QE06: client report includes prediction fields, user-scoped', () => {
  let db;
  let app;

  beforeEach(async () => {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await database.initializeDatabase();
    db = database.getDatabase();
    for (const email of [A, B]) await sql(db, 'run', 'INSERT INTO users (email) VALUES (?)', [email]);
    await sql(db, 'run', 'INSERT INTO clients (id, name, user_email) VALUES (?, ?, ?)', [7, 'Synthetic A', A]);
    await sql(db, 'run', 'INSERT INTO clients (id, name, user_email) VALUES (?, ?, ?)', [9, 'Synthetic B', B]);
    const insert = `INSERT INTO work_entries
      (client_id, user_email, hours, description, date, predicted_hours, prediction_model_version)
      VALUES (?, ?, ?, ?, ?, ?, ?)`;
    await sql(db, 'run', insert, [7, A, 3, 'Synthetic predicted', '2024-02-29', 2.5, VERSION]);
    await sql(db, 'run', insert, [7, A, 1.25, 'Synthetic legacy', '2024-02-28', null, null]);
    await sql(db, 'run', insert, [9, B, 4, 'Synthetic foreign', '2024-02-29', 3.75, VERSION]);
    app = request(backendServer.createApp({ morganMiddleware: (req, res, next) => next() }));
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await database.closeDatabase();
  });

  test('returns predicted_hours and prediction_model_version for the owner only', async () => {
    const all = jest.spyOn(db, 'all');
    const res = await app.get('/api/reports/client/7').set('x-user-email', A).expect(200);
    expect(res.body.workEntries).toEqual([
      expect.objectContaining({ hours: 3, date: '2024-02-29', predicted_hours: 2.5, prediction_model_version: VERSION }),
      expect.objectContaining({ hours: 1.25, date: '2024-02-28', predicted_hours: null, prediction_model_version: null }),
    ]);
    expect(res.body.totalHours).toBe(4.25);
    expect(res.body.entryCount).toBe(2);
    expect(all).toHaveBeenCalledWith(
      expect.stringMatching(/predicted_hours, prediction_model_version[\s\S]*WHERE client_id = \? AND user_email = \?/),
      [7, A],
      expect.any(Function)
    );
    expect(JSON.stringify(res.body)).not.toContain('Synthetic foreign');
  });

  test("another user's client is not found and leaks no prediction fields", async () => {
    const res = await app.get('/api/reports/client/9').set('x-user-email', A).expect(404);
    expect(res.body).toEqual({ error: 'Client not found' });
    const own = await app.get('/api/reports/client/9').set('x-user-email', B).expect(200);
    expect(own.body.workEntries).toEqual([
      expect.objectContaining({ hours: 4, predicted_hours: 3.75, prediction_model_version: VERSION }),
    ]);
  });
});
