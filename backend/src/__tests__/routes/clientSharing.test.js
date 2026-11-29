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

  test('archiving preserves historical entries and blocks new assignments until restore', async () => {
    const created = await request(app)
      .post('/api/clients')
      .set('x-user-email', alice)
      .send({ name: 'Historical Client' })
      .expect(201);
    const clientId = created.body.client.id;

    await request(app)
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

    const aliceReport = await request(app)
      .get(`/api/reports/client/${clientId}`)
      .set('x-user-email', alice)
      .expect(200);
    expect(aliceReport.body.totalHours).toBe(2);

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
});
