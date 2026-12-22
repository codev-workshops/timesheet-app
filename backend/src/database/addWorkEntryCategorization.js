const COLUMNS = ['category', 'summary'];

// Only adds missing columns so the migration is safe to re-apply (SQLite has no ADD COLUMN IF NOT EXISTS).
module.exports = {
  version: 6,
  name: 'add_work_entry_category_summary',
  async getSql(database) {
    const existing = await new Promise((resolve, reject) => {
      database.all('PRAGMA table_info(work_entries)', [], (err, rows) => (err ? reject(err) : resolve(rows)));
    });
    const missing = COLUMNS.filter(column => !existing.some(row => row.name === column));
    if (missing.length === 0) {
      return 'SELECT 1;';
    }
    return missing.map(column => `ALTER TABLE work_entries ADD COLUMN ${column} TEXT;`).join('\n');
  }
};
