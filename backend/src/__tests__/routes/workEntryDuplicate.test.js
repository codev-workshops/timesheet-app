const request = require('supertest');
const express = require('express');
const { getDatabase, initializeDatabase, closeDatabase } = require('../../database/init');
const clientRoutes = require('../../routes/clients');
const workEntryRoutes = require('../../routes/workEntries');
const { errorHandler } = require('../../middleware/errorHandler');

jest.unmock('sqlite3');

const app = express();
app.use(express.json());
app.use('/api/clients', clientRoutes);
app.use('/api/work-entries', workEntryRoutes);
app.use(errorHandler);

const alice = 'alice@example.com';
const bob = 'bob@example.com';

function all(sql, params = []) {
  return new Promise((resolve, reject) => {
    getDatabase().all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)));
  });
}

// Local calendar date (YYYY-MM-DD), matching the route's default for "today"
function localToday() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

// Same date normalization the routes apply when reading work entries
const normalizedDate = `
  CASE
    WHEN typeof(date) IN ('integer', 'real') THEN date(date / 1000.0, 'unixepoch')
    ELSE date
  END AS date
`;

async function createWorkEntry(userEmail, overrides = {}) {
  const client = await request(app)
    .post('/api/clients')
    .set('x-user-email', userEmail)
    .send({ name: overrides.clientName || 'Test Client' })
    .expect(201);

  const entry = await request(app)
    .post('/api/work-entries')
    .set('x-user-email', userEmail)
    .send({
      clientId: client.body.client.id,
      hours: overrides.hours !== undefined ? overrides.hours : 4.5,
      description: overrides.description !== undefined ? overrides.description : 'Original work',
      date: overrides.date || '2024-03-01'
    })
    .expect(201);

  return { clientId: client.body.client.id, entry: entry.body.workEntry };
}

describe('POST /api/work-entries/:id/duplicate', () => {
  beforeEach(initializeDatabase);
  afterEach(closeDatabase);

  test('creates a copy of the entry with today\'s date and a new id', async () => {
    const { clientId, entry: original } = await createWorkEntry(alice, {
      clientName: 'Duplicated Client',
      hours: 4.5,
      description: 'Original work',
      date: '2024-03-01'
    });

    const response = await request(app)
      .post(`/api/work-entries/${original.id}/duplicate`)
      .set('x-user-email', alice);

    // 201 because a new resource is created, matching POST /api/work-entries
    expect(response.status).toBe(201);

    const today = localToday();
    const copy = response.body.workEntry;
    expect(copy.id).toBeTruthy();
    expect(copy.id).not.toBe(original.id);
    expect(copy).toMatchObject({
      client_id: clientId,
      hours: original.hours,
      description: original.description,
      date: today,
      client_name: 'Duplicated Client'
    });

    // The copy is persisted and owned by the requesting user
    const rows = await all(
      `SELECT id, client_id, user_email, hours, description, ${normalizedDate}
       FROM work_entries ORDER BY id`
    );
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.id !== original.id)).toMatchObject({
      client_id: clientId,
      user_email: alice,
      hours: 4.5,
      description: 'Original work',
      date: today
    });
  });

  test('uses the provided date instead of today', async () => {
    const { entry: original } = await createWorkEntry(alice);

    const response = await request(app)
      .post(`/api/work-entries/${original.id}/duplicate`)
      .set('x-user-email', alice)
      .send({ date: '2024-03-20' });

    expect(response.status).toBe(201);
    expect(response.body.workEntry).toMatchObject({
      date: '2024-03-20',
      hours: original.hours,
      description: original.description
    });
  });

  test('returns 400 for an invalid date', async () => {
    const { entry: original } = await createWorkEntry(alice);

    const response = await request(app)
      .post(`/api/work-entries/${original.id}/duplicate`)
      .set('x-user-email', alice)
      .send({ date: 'not-a-date' });

    expect(response.status).toBe(400);
  });

  test('returns 404 when the entry does not exist', async () => {
    const response = await request(app)
      .post('/api/work-entries/999/duplicate')
      .set('x-user-email', alice);

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: 'Work entry not found' });
  });

  test('returns 404 when the entry belongs to a different user', async () => {
    const { entry: bobsEntry } = await createWorkEntry(bob, { description: 'Bob work' });

    const response = await request(app)
      .post(`/api/work-entries/${bobsEntry.id}/duplicate`)
      .set('x-user-email', alice);

    // Same response as a nonexistent id so callers cannot enumerate entries
    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: 'Work entry not found' });

    // No copy was created
    const rows = await all('SELECT id, user_email FROM work_entries');
    expect(rows).toEqual([{ id: bobsEntry.id, user_email: bob }]);
  });

  test('returns 400 when the entry\'s client is archived', async () => {
    const { clientId, entry: original } = await createWorkEntry(alice);

    // Archiving a client keeps historical rows but must not accept new assignments
    await request(app)
      .delete(`/api/clients/${clientId}`)
      .set('x-user-email', alice)
      .expect(200);

    const response = await request(app)
      .post(`/api/work-entries/${original.id}/duplicate`)
      .set('x-user-email', alice);

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: 'Client is archived' });

    // No copy was created; the original entry remains
    const rows = await all('SELECT id, user_email FROM work_entries');
    expect(rows).toEqual([{ id: original.id, user_email: alice }]);
  });
});
