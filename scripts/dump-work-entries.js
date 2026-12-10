#!/usr/bin/env node
/**
 * Dump work entries joined with client metadata to JSONL for duration-prediction training.
 *
 * IMPORTANT — in-memory dev DB limitation:
 * The default development backend (backend/src/database/init.js) uses an in-memory
 * SQLite database (`:memory:`), which lives only inside the running server process
 * and cannot be opened or dumped by an external script. Run this script against a
 * file-backed SQLite deployment (e.g. Docker with `DATABASE_PATH` via
 * `docker/overrides/database/init.js`) or a copied SQLite database file:
 *
 *   DATABASE_PATH=/path/to/timesheet.db npm run dump:training-data
 *
 * Optional CLI flags:
 *   --db <path>   Override DATABASE_PATH
 *   --out <path>  Output JSONL path (default: ml/data/work_entries.jsonl)
 */

const fs = require('fs');
const path = require('path');

function loadSqlite3() {
  try {
    return require('sqlite3');
  } catch (err) {
    return require(path.resolve(__dirname, '../backend/node_modules/sqlite3'));
  }
}

const QUERY = `
  SELECT we.client_id, c.name AS client_name, c.department AS client_department,
         we.category, we.description, we.summary, we.date, we.hours
  FROM work_entries we
  JOIN clients c ON c.id = we.client_id
`;

const DEFAULT_OUT_PATH = path.resolve(__dirname, '../ml/data/work_entries.jsonl');

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--db' && argv[i + 1]) {
      args.dbPath = argv[++i];
    } else if (token === '--out' && argv[i + 1]) {
      args.outPath = argv[++i];
    }
  }
  return args;
}

function dumpWorkEntries({ dbPath, outPath = DEFAULT_OUT_PATH } = {}) {
  const resolvedDbPath = dbPath || process.env.DATABASE_PATH;

  if (!resolvedDbPath || resolvedDbPath === ':memory:') {
    return Promise.reject(
      new Error(
        'DATABASE_PATH must point to a file-backed SQLite database (in-memory ":memory:" dev databases cannot be dumped externally). ' +
          'Point DATABASE_PATH to a file-backed deployment DB or a copied .db file, e.g. DATABASE_PATH=/data/timesheet.db npm run dump:training-data.'
      )
    );
  }

  if (!fs.existsSync(resolvedDbPath)) {
    return Promise.reject(new Error(`SQLite database file not found: ${resolvedDbPath}`));
  }

  const targetPath = path.resolve(outPath);
  const realDbPath = fs.realpathSync(resolvedDbPath);
  const realOutPath = fs.existsSync(targetPath) ? fs.realpathSync(targetPath) : targetPath;
  if (realDbPath === realOutPath) {
    return Promise.reject(
      new Error(`Output path (${targetPath}) must not overwrite the source SQLite database (${resolvedDbPath}).`)
    );
  }

  const sqlite3 = loadSqlite3();

  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(resolvedDbPath, sqlite3.OPEN_READONLY, (openErr) => {
      if (openErr) {
        reject(new Error(`Failed to open SQLite database at ${resolvedDbPath}: ${openErr.message}`));
        return;
      }

      db.all(QUERY, [], (queryErr, rows) => {
        db.close((closeErr) => {
          if (closeErr) {
            console.error('Warning: error closing database:', closeErr.message);
          }
          if (queryErr) {
            reject(new Error(`Failed to query work_entries: ${queryErr.message}`));
            return;
          }

          try {
            const targetPath = path.resolve(outPath);
            fs.mkdirSync(path.dirname(targetPath), { recursive: true });
            const content = rows.map((row) => JSON.stringify(row)).join('\n') + (rows.length > 0 ? '\n' : '');
            fs.writeFileSync(targetPath, content, 'utf8');
            resolve({ count: rows.length, outPath: targetPath });
          } catch (writeErr) {
            reject(writeErr);
          }
        });
      });
    });
  });
}

if (require.main === module) {
  const cliArgs = parseArgs(process.argv.slice(2));
  dumpWorkEntries({ dbPath: cliArgs.dbPath, outPath: cliArgs.outPath })
    .then(({ count, outPath }) => {
      console.log(`Dumped ${count} work entries to ${outPath}`);
    })
    .catch((err) => {
      console.error(`Error: ${err.message}`);
      process.exit(1);
    });
}

module.exports = { dumpWorkEntries, QUERY };
