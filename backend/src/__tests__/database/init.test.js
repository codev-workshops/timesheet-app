const { Pool } = require('pg');
const { config } = require('../../config');
const { getPool, getDatabase, initializeDatabase, closeDatabase } = require('../../database/init');
const { runMigrations } = require('../../database/migrate');

jest.mock('../../database/migrate');

afterEach(async () => {
  await closeDatabase();
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

test('creates one pool and uses it for queries', () => {
  const pool = getPool();
  expect(getPool()).toBe(pool);
  expect(Pool).toHaveBeenCalledTimes(1);
  expect(Pool).toHaveBeenCalledWith({ connectionString: config.databaseUrl, connectionTimeoutMillis: 5000 });

  getDatabase().query('SELECT email FROM users WHERE email = $1', ['user@example.com']);
  expect(pool.query).toHaveBeenCalledWith('SELECT email FROM users WHERE email = $1', ['user@example.com']);
});

test('exposes the first row or all rows from PostgreSQL and forwards query errors', () => {
  const rows = [{ id: 1 }, { id: 2 }];
  const error = new Error('Query failed');
  getPool().query.mockImplementationOnce((sql, values, done) => done(null, { rows }))
    .mockImplementationOnce((sql, values, done) => done(null, { rows }))
    .mockImplementationOnce((sql, values, done) => done(error));
  const callback = jest.fn();
  getDatabase().queryOne('SELECT id FROM clients WHERE user_email = $1', ['user@example.com'], callback);
  getDatabase().queryRows('SELECT id FROM clients WHERE user_email = $1', ['user@example.com'], callback);
  getDatabase().queryOne('SELECT id FROM clients WHERE user_email = $1', ['user@example.com'], callback);
  expect(callback.mock.calls).toEqual([[null, rows[0]], [null, rows], [error, null]]);
});

test('awaits migrations when initializing', async () => {
  await initializeDatabase();
  expect(runMigrations).toHaveBeenCalledWith(getPool());
});

test('checks connectivity without migrating when automatic migrations are disabled', async () => {
  jest.replaceProperty(config, 'migrateOnStart', false);
  await initializeDatabase();
  expect(getPool().query).toHaveBeenCalledWith('SELECT 1');
  expect(runMigrations).not.toHaveBeenCalled();
});

test('reports migration errors to startup', async () => {
  runMigrations.mockRejectedValueOnce(new Error('Migration failed'));
  await expect(initializeDatabase()).rejects.toThrow('Migration failed');
});

test('should handle multiple close calls safely', async () => {
  const pool = getPool();
  await closeDatabase();
  await closeDatabase();

  expect(pool.end).toHaveBeenCalledTimes(1);
  expect(getPool()).not.toBe(pool);
});

test('should wait for a close already in progress', async () => {
  const pool = getPool();
  let finish;
  pool.end.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const first = closeDatabase();
  const second = closeDatabase();
  expect(first).toBe(second);
  finish();
  await Promise.all([first, second]);
  expect(pool.end).toHaveBeenCalledTimes(1);
});
