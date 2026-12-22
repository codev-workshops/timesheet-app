const { Pool } = require('pg');
const { config } = require('../config');
const { logger } = require('../logger');
const { runMigrations } = require('./migrate');

let pool;
let closing;

function getPool() {
  if (!pool) {
    pool = new Pool({ connectionString: config.databaseUrl, connectionTimeoutMillis: 5000 });
    pool.on('error', (err) => logger.error({ err }, 'PostgreSQL pool error'));
  }
  return pool;
}

function getDatabase() {
  const db = getPool();
  return {
    query: db.query.bind(db),
    queryOne(sql, values, callback) {
      db.query(sql, values, (error, result) => callback(error, result?.rows[0] ?? null));
    },
    queryRows(sql, values, callback) {
      db.query(sql, values, (error, result) => callback(error, result?.rows));
    }
  };
}

async function initializeDatabase() {
  if (config.migrateOnStart) {
    await runMigrations(getPool());
  } else {
    await getPool().query('SELECT 1');
  }
}

function closeDatabase() {
  if (closing) return closing;
  if (!pool) return Promise.resolve();
  closing = pool.end().finally(() => {
    pool = undefined;
    closing = undefined;
  });
  return closing;
}

module.exports = { getDatabase, getPool, initializeDatabase, closeDatabase };
