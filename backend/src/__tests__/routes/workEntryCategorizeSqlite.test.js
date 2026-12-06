const request = require('supertest');
const express = require('express');
const { getDatabase, initializeDatabase, closeDatabase } = require('../../database/init');
const clientRoutes = require('../../routes/clients');
const workEntryRoutes = require('../../routes/workEntries');
const { errorHandler } = require('../../middleware/errorHandler');
const { categorizeEntry } = require('../../services/llmCategorizer');

jest.unmock('sqlite3');
jest.mock('../../services/llmCategorizer', () => ({ categorizeEntry: jest.fn() }));

const app = express();
app.use(express.json());
app.use('/api/clients', clientRoutes);
app.use('/api/work-entries', workEntryRoutes);
app.use(errorHandler);

const userEmail = 'categorize-sqlite@example.com';
const as = req => req.set('x-user-email', userEmail);

function storedEntry(id) {
  return new Promise((resolve, reject) => {
    getDatabase().get(
      'SELECT description, category, summary FROM work_entries WHERE id = ? AND user_email = ?',
      [id, userEmail],
      (err, row) => (err ? reject(err) : resolve(row))
    );
  });
}

describe('work-entry categorization with SQLite', () => {
  let entryId;

  beforeEach(async () => {
    await initializeDatabase();
    const client = await as(request(app).post('/api/clients')).send({ name: 'Categorize client' }).expect(201);
    const entry = await as(request(app).post('/api/work-entries'))
      .send({ clientId: client.body.client.id, hours: 2, date: '2024-05-01', description: 'Fixed login bug' })
      .expect(201);
    entryId = entry.body.workEntry.id;
    categorizeEntry.mockResolvedValue({ category: 'development', summary: 'Fixed a login bug.', source: 'llm' });
  });

  afterEach(async () => {
    jest.clearAllMocks();
    await closeDatabase();
  });

  it('keeps the categorization for an unchanged description and clears it when the description changes', async () => {
    await as(request(app).post(`/api/work-entries/${entryId}/categorize`)).expect(200);

    await as(request(app).put(`/api/work-entries/${entryId}`)).send({ hours: 3, description: 'Fixed login bug' }).expect(200);
    expect(await storedEntry(entryId)).toEqual({
      description: 'Fixed login bug', category: 'development', summary: 'Fixed a login bug.'
    });

    await as(request(app).put(`/api/work-entries/${entryId}`)).send({ description: 'Reviewed PR' }).expect(200);
    expect(await storedEntry(entryId)).toEqual({ description: 'Reviewed PR', category: null, summary: null });
  });

  it('returns 409 and stores nothing when the description is edited during categorization', async () => {
    categorizeEntry.mockImplementation(async () => {
      await as(request(app).put(`/api/work-entries/${entryId}`)).send({ description: 'Edited meanwhile' }).expect(200);
      return { category: 'development', summary: 'Stale summary.', source: 'llm' };
    });

    const response = await as(request(app).post(`/api/work-entries/${entryId}/categorize`));

    expect(response.status).toBe(409);
    expect(await storedEntry(entryId)).toEqual({ description: 'Edited meanwhile', category: null, summary: null });
  });
});
