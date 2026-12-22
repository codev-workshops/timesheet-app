const path = require('node:path');
const { logger } = require('../logger');

async function runMigrations(pool) {
  const { runner, PG_MIGRATE_LOCK_ID } = await import('node-pg-migrate');
  const client = await pool.connect();
  try {
    // A blocking lock lets concurrently starting replicas wait instead of exiting.
    await client.query('SELECT pg_advisory_lock($1::bigint)', [PG_MIGRATE_LOCK_ID]);
    try {
      await runner({
        dbClient: client,
        dir: path.resolve(__dirname, '../../migrations'),
        migrationsTable: 'pgmigrations',
        direction: 'up',
        singleTransaction: true,
        noLock: true,
        logger
      });
    } finally {
      await client.query('SELECT pg_advisory_unlock($1::bigint)', [PG_MIGRATE_LOCK_ID]);
    }
  } finally {
    client.release(true);
  }
}

async function migrate() {
  const { getPool, closeDatabase } = require('./init');
  await runMigrations(getPool()).finally(closeDatabase);
}

module.exports = { runMigrations };

if (require.main === module) {
  migrate().catch((err) => {
    logger.error({ err }, 'Migration failed');
    process.exitCode = 1;
  });
}
