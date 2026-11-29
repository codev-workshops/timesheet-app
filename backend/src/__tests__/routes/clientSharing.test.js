const request = require('supertest');
const express = require('express');
const { getDatabase, initializeDatabase, closeDatabase } = require('../../database/init');
const clientRoutes = require('../../routes/clients');
const workEntryRoutes = require('../../routes/workEntries');
const reportRoutes = require('../../routes/reports');
const projectRoutes = require('../../routes/projects');
const { errorHandler } = require('../../middleware/errorHandler');

jest.unmock('sqlite3');

const app = express();
app.use(express.json());
app.use('/api/clients', clientRoutes);
app.use('/api/work-entries', workEntryRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/projects', projectRoutes);
app.use(errorHandler);

const alice = 'alice@example.com';
const bob = 'bob@example.com';

function all(sql, params = []) {
  return new Promise((resolve, reject) => {
    getDatabase().all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)));
  });
}

function run(sql, params = []) {
  return new Promise((resolve, reject) => {
    getDatabase().run(sql, params, function(err) {
      if (err) {
        reject(err);
      } else {
        resolve(this);
      }
    });
  });
}

function exec(sql) {
  return new Promise((resolve, reject) => {
    getDatabase().exec(sql, (err) => (err ? reject(err) : resolve()));
  });
}

function archiveBeforeWrite(sqlMarker, clientId) {
  const database = getDatabase();
  const originalRun = database.run;
  let intercepted = false;

  database.run = function(sql, params, callback) {
    if (!intercepted && typeof sql === 'string' && sql.includes(sqlMarker)) {
      intercepted = true;
      originalRun.call(
        database,
        'UPDATE clients SET archived_at = CURRENT_TIMESTAMP WHERE id = ?',
        [clientId],
        (archiveErr) => {
          if (archiveErr) {
            callback.call(this, archiveErr);
            return;
          }
          originalRun.call(database, sql, params, function(err) {
            callback.call(this, err);
          });
        }
      );
      return undefined;
    }

    return originalRun.call(database, sql, params, callback);
  };

  return () => {
    database.run = originalRun;
  };
}

describe('shared clients with user-owned work entries', () => {
  beforeEach(initializeDatabase);
  afterEach(closeDatabase);

  test('shares clients across users while isolating each user\'s work entries', async () => {
    const created = await request(app)
      .post('/api/clients')
      .set('x-user-email', alice)
      .send({ name: 'Shared Client' })
      .expect(201);
    const clientId = created.body.client.id;

    const bobClients = await request(app)
      .get('/api/clients')
      .set('x-user-email', bob)
      .expect(200);
    expect(bobClients.body.clients.map(client => client.id)).toContain(clientId);

    await request(app)
      .get(`/api/clients/${clientId}`)
      .set('x-user-email', bob)
      .expect(200);

    const aliceEntry = await request(app)
      .post('/api/work-entries')
      .set('x-user-email', alice)
      .send({ clientId, hours: 2, description: 'Alice work', date: '2024-03-01' })
      .expect(201);
    const bobEntry = await request(app)
      .post('/api/work-entries')
      .set('x-user-email', bob)
      .send({ clientId, hours: 3, description: 'Bob work', date: '2024-03-02' })
      .expect(201);

    const aliceEntries = await request(app)
      .get('/api/work-entries')
      .set('x-user-email', alice)
      .expect(200);
    expect(aliceEntries.body.workEntries).toHaveLength(1);
    expect(aliceEntries.body.workEntries[0]).toMatchObject({
      id: aliceEntry.body.workEntry.id,
      description: 'Alice work',
      client_name: 'Shared Client'
    });

    const bobEntries = await request(app)
      .get('/api/work-entries')
      .set('x-user-email', bob)
      .expect(200);
    expect(bobEntries.body.workEntries).toHaveLength(1);
    expect(bobEntries.body.workEntries[0]).toMatchObject({
      id: bobEntry.body.workEntry.id,
      description: 'Bob work',
      client_name: 'Shared Client'
    });

    await request(app)
      .get(`/api/work-entries/${aliceEntry.body.workEntry.id}`)
      .set('x-user-email', bob)
      .expect(404);

    const aliceReport = await request(app)
      .get(`/api/reports/client/${clientId}`)
      .set('x-user-email', alice)
      .expect(200);
    expect(aliceReport.body.totalHours).toBe(2);
    expect(aliceReport.body.workEntries.map(entry => entry.description)).toEqual(['Alice work']);

    const bobReport = await request(app)
      .get(`/api/reports/client/${clientId}`)
      .set('x-user-email', bob)
      .expect(200);
    expect(bobReport.body.totalHours).toBe(3);
    expect(bobReport.body.workEntries.map(entry => entry.description)).toEqual(['Bob work']);
  });

  test('migrates clients to a shared schema without user ownership', async () => {
    const columns = await all('PRAGMA table_info(clients)');

    expect(columns.map(column => column.name)).toEqual([
      'id',
      'name',
      'description',
      'department',
      'email',
      'created_by',
      'archived_at',
      'created_at',
      'updated_at'
    ]);
    expect(columns.map(column => column.name)).not.toContain('user_email');
  });

  test('migrates populated legacy clients without losing links or the ID sequence', async () => {
    await closeDatabase();
    getDatabase();
    await exec(`
      PRAGMA foreign_keys = ON;

      CREATE TABLE users (
        email TEXT PRIMARY KEY,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE clients (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        description TEXT,
        department TEXT,
        email TEXT,
        user_email TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_email) REFERENCES users (email) ON DELETE CASCADE
      );

      CREATE TABLE work_entries (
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
      );

      CREATE TABLE projects (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        description TEXT,
        client_id INTEGER NOT NULL,
        start_date DATE NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        user_email TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (client_id) REFERENCES clients (id) ON DELETE CASCADE,
        FOREIGN KEY (user_email) REFERENCES users (email) ON DELETE CASCADE
      );

      CREATE TABLE schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT,
        applied_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `);
    await run('INSERT INTO users (email) VALUES (?), (?)', [alice, bob]);
    await run('INSERT INTO clients (name, description, user_email) VALUES (?, ?, ?)', [
      'Legacy Client', 'Pre-upgrade client', alice
    ]);
    await run('INSERT INTO clients (name, user_email) VALUES (?, ?)', ['Deleted Client', alice]);
    await run('DELETE FROM clients WHERE name = ?', ['Deleted Client']);
    await run('INSERT INTO work_entries (client_id, user_email, hours, description, date) VALUES (?, ?, ?, ?, ?)', [
      1, alice, 2, 'Alice legacy work', '2024-03-01'
    ]);
    await run('INSERT INTO work_entries (client_id, user_email, hours, description, date) VALUES (?, ?, ?, ?, ?)', [
      1, bob, 3, 'Bob legacy work', '2024-03-02'
    ]);
    await run('INSERT INTO projects (name, client_id, start_date, status, user_email) VALUES (?, ?, ?, ?, ?)', [
      'Legacy Project', 1, '2024-03-01', 'active', alice
    ]);
    await run('INSERT INTO schema_migrations (version, name) VALUES (?, ?)', [
      4, 'normalize_work_entry_dates'
    ]);

    await initializeDatabase();

    const clients = await all('SELECT id, name, description, created_by, archived_at FROM clients');
    expect(clients).toEqual([
      expect.objectContaining({
        id: 1,
        name: 'Legacy Client',
        description: 'Pre-upgrade client',
        created_by: alice,
        archived_at: null
      })
    ]);

    const linkedEntries = await all(`
      SELECT we.description, we.user_email, c.name AS client_name
      FROM work_entries we
      JOIN clients c ON c.id = we.client_id
      ORDER BY we.id
    `);
    expect(linkedEntries).toEqual([
      { description: 'Alice legacy work', user_email: alice, client_name: 'Legacy Client' },
      { description: 'Bob legacy work', user_email: bob, client_name: 'Legacy Client' }
    ]);

    const linkedProjects = await all(`
      SELECT p.name, p.user_email, c.name AS client_name
      FROM projects p
      JOIN clients c ON c.id = p.client_id
    `);
    expect(linkedProjects).toEqual([
      { name: 'Legacy Project', user_email: alice, client_name: 'Legacy Client' }
    ]);

    const created = await request(app)
      .post('/api/clients')
      .set('x-user-email', alice)
      .send({ name: 'Post-migration Client' })
      .expect(201);
    expect(created.body.client.id).toBe(3);
  });

  test('archiving preserves historical entries and blocks new assignments until restore', async () => {
    const created = await request(app)
      .post('/api/clients')
      .set('x-user-email', alice)
      .send({ name: 'Historical Client' })
      .expect(201);
    const clientId = created.body.client.id;

    const aliceEntry = await request(app)
      .post('/api/work-entries')
      .set('x-user-email', alice)
      .send({ clientId, hours: 2, description: 'Alice historical work', date: '2024-03-01' })
      .expect(201);
    await request(app)
      .post('/api/work-entries')
      .set('x-user-email', bob)
      .send({ clientId, hours: 3, description: 'Bob historical work', date: '2024-03-02' })
      .expect(201);

    const archived = await request(app)
      .delete(`/api/clients/${clientId}`)
      .set('x-user-email', bob)
      .expect(200);
    expect(archived.body.client.archived_at).toBeTruthy();

    const activeClients = await request(app)
      .get('/api/clients')
      .set('x-user-email', alice)
      .expect(200);
    expect(activeClients.body.clients.map(client => client.id)).not.toContain(clientId);

    const allClients = await request(app)
      .get('/api/clients?includeArchived=true')
      .set('x-user-email', alice)
      .expect(200);
    expect(allClients.body.clients.map(client => client.id)).toContain(clientId);

    const aliceEntries = await request(app)
      .get('/api/work-entries')
      .set('x-user-email', alice)
      .expect(200);
    expect(aliceEntries.body.workEntries.map(entry => entry.description)).toEqual(['Alice historical work']);
    const bobEntries = await request(app)
      .get('/api/work-entries')
      .set('x-user-email', bob)
      .expect(200);
    expect(bobEntries.body.workEntries.map(entry => entry.description)).toEqual(['Bob historical work']);

    await request(app)
      .post('/api/work-entries')
      .set('x-user-email', alice)
      .send({ clientId, hours: 1, date: '2024-03-03' })
      .expect(400)
      .expect({ error: 'Client is archived' });
    await request(app)
      .post('/api/projects')
      .set('x-user-email', alice)
      .send({ name: 'New project', clientId, startDate: '2024-03-03' })
      .expect(400)
      .expect({ error: 'Client is archived' });

    await request(app)
      .put(`/api/work-entries/${aliceEntry.body.workEntry.id}`)
      .set('x-user-email', alice)
      .send({ clientId, hours: 2.5 })
      .expect(200);

    const aliceReport = await request(app)
      .get(`/api/reports/client/${clientId}`)
      .set('x-user-email', alice)
      .expect(200);
    expect(aliceReport.body.totalHours).toBe(2.5);

    const restored = await request(app)
      .post(`/api/clients/${clientId}/restore`)
      .set('x-user-email', bob)
      .expect(200);
    expect(restored.body.client.archived_at).toBeNull();

    await request(app)
      .post('/api/work-entries')
      .set('x-user-email', alice)
      .send({ clientId, hours: 1, date: '2024-03-03' })
      .expect(201);
  });

  test('guarded writes block assignments when archival lands after validation', async () => {
    const firstClient = await request(app)
      .post('/api/clients')
      .set('x-user-email', alice)
      .send({ name: 'First Client' })
      .expect(201);
    const secondClient = await request(app)
      .post('/api/clients')
      .set('x-user-email', alice)
      .send({ name: 'Second Client' })
      .expect(201);
    const firstClientId = firstClient.body.client.id;
    const secondClientId = secondClient.body.client.id;

    let restoreRun = archiveBeforeWrite('INSERT INTO work_entries', firstClientId);
    try {
      await request(app)
        .post('/api/work-entries')
        .set('x-user-email', alice)
        .send({ clientId: firstClientId, hours: 2, date: '2024-03-01' })
        .expect(400)
        .expect({ error: 'Client is archived' });
    } finally {
      restoreRun();
    }
    expect(await all('SELECT id FROM work_entries')).toEqual([]);

    await request(app)
      .post(`/api/clients/${firstClientId}/restore`)
      .set('x-user-email', alice)
      .expect(200);
    const entry = await request(app)
      .post('/api/work-entries')
      .set('x-user-email', alice)
      .send({ clientId: firstClientId, hours: 2, date: '2024-03-01' })
      .expect(201);

    restoreRun = archiveBeforeWrite('UPDATE work_entries SET', secondClientId);
    try {
      await request(app)
        .put(`/api/work-entries/${entry.body.workEntry.id}`)
        .set('x-user-email', alice)
        .send({ clientId: secondClientId, hours: 4 })
        .expect(400)
        .expect({ error: 'Client is archived' });
    } finally {
      restoreRun();
    }

    const unchangedEntries = await all('SELECT client_id, hours FROM work_entries');
    expect(unchangedEntries).toEqual([{ client_id: firstClientId, hours: 2 }]);

    restoreRun = archiveBeforeWrite('INSERT INTO projects', firstClientId);
    try {
      await request(app)
        .post('/api/projects')
        .set('x-user-email', alice)
        .send({ name: 'Guarded Project', clientId: firstClientId, startDate: '2024-03-01' })
        .expect(400)
        .expect({ error: 'Client is archived' });
    } finally {
      restoreRun();
    }
    expect(await all('SELECT id FROM projects')).toEqual([]);

    await request(app)
      .post(`/api/clients/${firstClientId}/restore`)
      .set('x-user-email', alice)
      .expect(200);
    const project = await request(app)
      .post('/api/projects')
      .set('x-user-email', alice)
      .send({ name: 'Existing Project', clientId: firstClientId, startDate: '2024-03-01' })
      .expect(201);

    restoreRun = archiveBeforeWrite('UPDATE projects SET', secondClientId);
    try {
      await request(app)
        .put(`/api/projects/${project.body.project.id}`)
        .set('x-user-email', alice)
        .send({ clientId: secondClientId, status: 'completed' })
        .expect(400)
        .expect({ error: 'Client is archived' });
    } finally {
      restoreRun();
    }

    const unchangedProjects = await all('SELECT client_id, status FROM projects');
    expect(unchangedProjects).toEqual([{ client_id: firstClientId, status: 'active' }]);
  });
});
