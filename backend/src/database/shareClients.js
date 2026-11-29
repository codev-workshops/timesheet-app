function buildMigrationSql(creatorColumn) {
  return `
      CREATE TABLE clients_new (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        description TEXT,
        department TEXT,
        email TEXT,
        created_by TEXT,
        archived_at DATETIME,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (created_by) REFERENCES users(email) ON DELETE SET NULL
      );

      INSERT INTO clients_new (id, name, description, department, email, created_by, created_at, updated_at)
      SELECT id, name, description, department, email, ${creatorColumn}, created_at, updated_at
      FROM clients;

      DROP TABLE clients;

      ALTER TABLE clients_new RENAME TO clients;

      CREATE INDEX idx_clients_archived_at ON clients(archived_at);
  `;
}

module.exports = {
  version: 5,
  name: 'share_clients_across_users',
  disableForeignKeys: true,
  async getSql(database) {
    const columns = await new Promise((resolve, reject) => {
      database.all('PRAGMA table_info(clients)', [], (err, rows) => (err ? reject(err) : resolve(rows)));
    });
    const creatorColumn = columns.some(column => column.name === 'user_email') ? 'user_email' : 'created_by';
    return buildMigrationSql(creatorColumn);
  }
};
