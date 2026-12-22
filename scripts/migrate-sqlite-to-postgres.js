const sqlite3 = require('../backend/node_modules/sqlite3');
const { Pool } = require('../backend/node_modules/pg');

function readSource(filename) {
  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(filename, sqlite3.OPEN_READONLY, (error) => {
      if (error) reject(error);
      else resolve(db);
    });
  });
}

async function importData(filename, databaseUrl) {
  const source = await readSource(filename);
  const all = (sql) => new Promise((resolve, reject) => {
    source.all(sql, (error, rows) => error ? reject(error) : resolve(rows));
  });
  const pool = new Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
  try {
    await all('BEGIN');
    const users = await all('SELECT * FROM users');
    const clients = await all('SELECT * FROM clients');
    const entries = await all('SELECT * FROM work_entries');
    const pg = await pool.connect();
    try {
      await pg.query('BEGIN');
      await pg.query('LOCK TABLE users, clients, work_entries IN SHARE ROW EXCLUSIVE MODE');
      await pg.query("SET LOCAL TIME ZONE 'UTC'");
      for (const { email, created_at } of users) {
        await pg.query(`INSERT INTO users (email, created_at)
          VALUES ($1, COALESCE($2, CURRENT_TIMESTAMP))
          ON CONFLICT (email) DO NOTHING`, [email, created_at]);
      }
      for (const row of clients) {
        const result = await pg.query(`INSERT INTO clients
          (id, name, description, department, email, user_email, created_at, updated_at)
          VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7, CURRENT_TIMESTAMP), COALESCE($8, CURRENT_TIMESTAMP))
          ON CONFLICT (id) DO NOTHING`,
        [row.id, row.name, row.description, row.department, row.email, row.user_email, row.created_at, row.updated_at]);
        if (!result.rowCount) {
          const existing = await pg.query('SELECT 1 FROM clients WHERE id = $1 AND user_email = $2',
            [row.id, row.user_email]);
          if (!existing.rowCount) throw new Error('Client ID already belongs to another user');
        }
      }
      for (const row of entries) {
        const result = await pg.query(`INSERT INTO work_entries
          (id, client_id, user_email, hours, description, date, created_at, updated_at)
          VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7, CURRENT_TIMESTAMP), COALESCE($8, CURRENT_TIMESTAMP))
          ON CONFLICT (id) DO NOTHING`,
        [row.id, row.client_id, row.user_email, row.hours, row.description, row.date, row.created_at, row.updated_at]);
        if (!result.rowCount) {
          const existing = await pg.query('SELECT 1 FROM work_entries WHERE id = $1 AND user_email = $2 AND client_id = $3',
            [row.id, row.user_email, row.client_id]);
          if (!existing.rowCount) throw new Error('Work entry ID already belongs to another user or client');
        }
      }
      await pg.query(`SELECT setval('clients_id_seq',
        GREATEST((SELECT last_value FROM clients_id_seq), COALESCE(MAX(id), 1))) FROM clients HAVING COUNT(*) > 0`);
      await pg.query(`SELECT setval('work_entries_id_seq',
        GREATEST((SELECT last_value FROM work_entries_id_seq), COALESCE(MAX(id), 1))) FROM work_entries HAVING COUNT(*) > 0`);
      await pg.query('COMMIT');
      console.log(`Imported or already present: ${users.length} users, ${clients.length} clients, ${entries.length} work entries`);
    } catch (error) {
      await pg.query('ROLLBACK');
      throw error;
    } finally {
      pg.release();
    }
  } finally {
    await Promise.all([
      pool.end(),
      new Promise((resolve, reject) => source.close((error) => error ? reject(error) : resolve()))
    ]);
  }
}

const filename = process.argv[2];
const { DATABASE_URL } = process.env;
if (!filename || !DATABASE_URL) {
  console.error('Set DATABASE_URL and run: node scripts/migrate-sqlite-to-postgres.js <sqlite-file>');
  process.exitCode = 1;
} else {
  importData(filename, DATABASE_URL).catch((error) => {
    console.error('Import failed:', error.message);
    process.exitCode = 1;
  });
}
