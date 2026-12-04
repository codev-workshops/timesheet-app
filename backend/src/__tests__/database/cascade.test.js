jest.unmock('sqlite3');

const { getDatabase, initializeDatabase, closeDatabase } = require('../../database/init');

const run = (db, sql, params = []) =>
  new Promise((resolve, reject) => db.run(sql, params, function (err) {
    if (err) reject(err); else resolve(this);
  }));
const get = (db, sql, params = []) =>
  new Promise((resolve, reject) => db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row))));

describe('Foreign key cascades (real SQLite)', () => {
  let db;

  beforeAll(async () => {
    jest.spyOn(console, 'log').mockImplementation();
    db = getDatabase();
    await initializeDatabase();
  });

  afterAll(async () => {
    await closeDatabase();
    console.log.mockRestore();
  });

  test('deleting a client deletes its work entries', async () => {
    const email = 'cascade@example.com';
    await run(db, 'INSERT INTO users (email) VALUES (?)', [email]);
    const { lastID: clientId } = await run(db, 'INSERT INTO clients (name, user_email) VALUES (?, ?)', ['Acme', email]);
    await run(db, 'INSERT INTO work_entries (client_id, user_email, hours, date) VALUES (?, ?, ?, ?)', [clientId, email, 2, '2026-01-01']);

    await run(db, 'DELETE FROM clients WHERE id = ? AND user_email = ?', [clientId, email]);

    const { count } = await get(db, 'SELECT COUNT(*) AS count FROM work_entries WHERE client_id = ? AND user_email = ?', [clientId, email]);
    expect(count).toBe(0);
  });
});
