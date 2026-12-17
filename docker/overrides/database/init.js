const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs');

let db = null;
let isClosing = false;
let isClosed = false;

function getDatabase() {
  if (!db) {
    // Reset state when creating a new database connection
    isClosing = false;
    isClosed = false;
    // Use file-based database in production, in-memory for development/testing
    const dbPath = process.env.DATABASE_PATH || ':memory:';
    
    // Ensure the directory exists for file-based database
    if (dbPath !== ':memory:') {
      const dbDir = path.dirname(dbPath);
      if (!fs.existsSync(dbDir)) {
        fs.mkdirSync(dbDir, { recursive: true });
      }
    }
    
    db = new sqlite3.Database(dbPath, (err) => {
      if (err) {
        console.error('Error opening database:', err);
        throw err;
      }
      const dbType = dbPath === ':memory:' ? 'in-memory' : `file: ${dbPath}`;
      console.log(`Connected to SQLite database (${dbType})`);
    });
  }
  return db;
}

async function initializeDatabase() {
  const database = getDatabase();
  
  return new Promise((resolve, reject) => {
    database.serialize(() => {
      // Enable foreign keys
      database.run('PRAGMA foreign_keys = ON');
      
      // Create users table
      database.run(`
        CREATE TABLE IF NOT EXISTS users (
          email TEXT PRIMARY KEY,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
      `);

      // Create clients table
      database.run(`
        CREATE TABLE IF NOT EXISTS clients (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          description TEXT,
          department TEXT,
          email TEXT,
          hourly_rate DECIMAL(10,2),
          currency TEXT DEFAULT 'USD',
          billing_address TEXT,
          tax_id TEXT,
          user_email TEXT NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (user_email) REFERENCES users (email) ON DELETE CASCADE
        )
      `);

      // Create work_entries table
      database.run(`
        CREATE TABLE IF NOT EXISTS work_entries (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          client_id INTEGER NOT NULL,
          user_email TEXT NOT NULL,
          hours DECIMAL(5,2) NOT NULL,
          description TEXT,
          date DATE NOT NULL,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE,
          FOREIGN KEY (user_email) REFERENCES users (email) ON DELETE CASCADE
        )
      `);

      // Create invoices table
      database.run(`
        CREATE TABLE IF NOT EXISTS invoices (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          invoice_number TEXT NOT NULL,
          client_id INTEGER,
          user_email TEXT NOT NULL,
          status TEXT NOT NULL CHECK(status IN ('draft','sent','paid','void')) DEFAULT 'draft',
          issue_date DATE NOT NULL,
          due_date DATE NOT NULL,
          period_start DATE NOT NULL,
          period_end DATE NOT NULL,
          hourly_rate DECIMAL(10,2) NOT NULL,
          currency TEXT NOT NULL DEFAULT 'USD',
          subtotal DECIMAL(10,2) NOT NULL,
          tax_rate DECIMAL(5,2) NOT NULL DEFAULT 0,
          tax_amount DECIMAL(10,2) NOT NULL DEFAULT 0,
          total DECIMAL(10,2) NOT NULL,
          notes TEXT,
          client_name_snapshot TEXT NOT NULL,
          client_address_snapshot TEXT,
          created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
          UNIQUE (user_email, invoice_number),
          FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE SET NULL,
          FOREIGN KEY (user_email) REFERENCES users (email) ON DELETE CASCADE
        )
      `);

      // Create invoice_line_items table
      database.run(`
        CREATE TABLE IF NOT EXISTS invoice_line_items (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          invoice_id INTEGER NOT NULL,
          work_entry_id INTEGER UNIQUE,
          hours DECIMAL(5,2) NOT NULL,
          rate DECIMAL(10,2) NOT NULL,
          amount DECIMAL(10,2) NOT NULL,
          description TEXT,
          date DATE NOT NULL,
          FOREIGN KEY (invoice_id) REFERENCES invoices (id) ON DELETE CASCADE
        )
      `);

      // Create user_settings table
      database.run(`
        CREATE TABLE IF NOT EXISTS user_settings (
          user_email TEXT PRIMARY KEY,
          invoice_prefix TEXT NOT NULL DEFAULT 'INV',
          next_invoice_number INTEGER NOT NULL DEFAULT 1,
          default_payment_terms_days INTEGER NOT NULL DEFAULT 30,
          business_name TEXT,
          business_address TEXT,
          FOREIGN KEY (user_email) REFERENCES users (email) ON DELETE CASCADE
        )
      `);

      // Create indexes for better performance
      database.run(`CREATE INDEX IF NOT EXISTS idx_clients_user_email ON clients (user_email)`);
      database.run(`CREATE INDEX IF NOT EXISTS idx_work_entries_client_id ON work_entries (client_id)`);
      database.run(`CREATE INDEX IF NOT EXISTS idx_work_entries_user_email ON work_entries (user_email)`);
      database.run(`CREATE INDEX IF NOT EXISTS idx_work_entries_date ON work_entries (date)`);
      database.run(`CREATE INDEX IF NOT EXISTS idx_invoices_user_email ON invoices (user_email)`);
      database.run(`CREATE INDEX IF NOT EXISTS idx_invoices_client_id ON invoices (client_id)`);
      database.run(`CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices (status)`);
      database.run(`CREATE INDEX IF NOT EXISTS idx_invoice_line_items_invoice_id ON invoice_line_items (invoice_id)`);

      const clientMigrationColumns = [
        { name: 'department', definition: 'TEXT' },
        { name: 'email', definition: 'TEXT' },
        { name: 'hourly_rate', definition: 'DECIMAL(10,2)' },
        { name: 'currency', definition: "TEXT DEFAULT 'USD'" },
        { name: 'billing_address', definition: 'TEXT' },
        { name: 'tax_id', definition: 'TEXT' }
      ];

      if (typeof database.all === 'function') {
        database.all('PRAGMA table_info(clients)', (err, cols) => {
          if (err) {
            return reject(err);
          }
          const existing = new Set((cols || []).map((c) => c.name));
          const missing = clientMigrationColumns.filter((col) => !existing.has(col.name));
          if (missing.length === 0) {
            console.log('Database tables created successfully');
            return resolve();
          }
          database.serialize(() => {
            let remaining = missing.length;
            let failed = false;
            for (const col of missing) {
              database.run(
                `ALTER TABLE clients ADD COLUMN ${col.name} ${col.definition}`,
                (alterErr) => {
                  if (failed) return;
                  if (alterErr) {
                    failed = true;
                    return reject(alterErr);
                  }
                  remaining -= 1;
                  if (remaining === 0) {
                    console.log('Database tables created successfully');
                    resolve();
                  }
                }
              );
            }
          });
        });
      } else {
        console.log('Database tables created successfully');
        resolve();
      }
    });
  });
}

function closeDatabase() {
  return new Promise((resolve, reject) => {
    if (isClosed) {
      // Already closed, resolve immediately
      resolve();
      return;
    }
    
    if (isClosing) {
      // Currently closing, wait for it to complete
      const checkClosed = setInterval(() => {
        if (isClosed) {
          clearInterval(checkClosed);
          resolve();
        }
      }, 10);
      return;
    }
    
    if (!db) {
      // No database connection, resolve immediately
      resolve();
      return;
    }
    
    isClosing = true;
    db.close((err) => {
      isClosed = true;
      isClosing = false;
      db = null;
      if (err) {
        console.error('Error closing database:', err);
      } else {
        console.log('Database connection closed');
      }
      resolve();
    });
  });
}

module.exports = {
  getDatabase,
  initializeDatabase,
  closeDatabase
};
