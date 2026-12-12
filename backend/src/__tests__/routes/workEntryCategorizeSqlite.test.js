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

// A fresh user per test keeps the per-user categorize rate limiter (10/min) from carrying over
let userCounter = 0;
let userEmail;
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
    userEmail = `categorize-sqlite-${++userCounter}@example.com`;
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

  describe('when the LLM is unavailable', () => {
    const fallback = { category: 'other', summary: 'Fixed login bug', source: 'fallback' };
    const categorize = () => as(request(app).post(`/api/work-entries/${entryId}/categorize`));

    it('saves the fallback on an uncategorized entry', async () => {
      categorizeEntry.mockResolvedValue(fallback);

      const response = await categorize().expect(200);

      expect(response.body).toMatchObject({ category: 'other', summary: 'Fixed login bug', source: 'fallback', keptExisting: false });
      expect(await storedEntry(entryId)).toEqual({ description: 'Fixed login bug', category: 'other', summary: 'Fixed login bug' });
    });

    it('keeps an existing category instead of overwriting it with the fallback', async () => {
      await categorize().expect(200);
      categorizeEntry.mockResolvedValue(fallback);

      const response = await categorize().expect(200);

      expect(response.body).toMatchObject({
        category: 'development',
        summary: 'Fixed a login bug.',
        source: 'fallback',
        keptExisting: true,
        workEntry: { id: entryId, category: 'development', summary: 'Fixed a login bug.' }
      });
      expect(await storedEntry(entryId)).toEqual({
        description: 'Fixed login bug', category: 'development', summary: 'Fixed a login bug.'
      });
    });

    it('keeps a category saved by a concurrent request while the LLM call was in flight', async () => {
      categorizeEntry.mockImplementation(async () => {
        await new Promise((resolve, reject) => getDatabase().run(
          'UPDATE work_entries SET category = ?, summary = ? WHERE id = ? AND user_email = ?',
          ['meeting', 'Concurrent summary.', entryId, userEmail],
          err => (err ? reject(err) : resolve())
        ));
        return fallback;
      });

      const response = await categorize().expect(200);

      expect(response.body).toMatchObject({ category: 'meeting', source: 'fallback', keptExisting: true });
      expect(await storedEntry(entryId)).toEqual({
        description: 'Fixed login bug', category: 'meeting', summary: 'Concurrent summary.'
      });
    });

    it('lets a later LLM result overwrite a stored fallback', async () => {
      categorizeEntry.mockResolvedValueOnce(fallback);
      await categorize().expect(200);

      const response = await categorize().expect(200);

      expect(response.body).toMatchObject({ category: 'development', source: 'llm', keptExisting: false });
      expect(await storedEntry(entryId)).toEqual({
        description: 'Fixed login bug', category: 'development', summary: 'Fixed a login bug.'
      });
    });

    it('returns 409 and stores nothing when the description is edited during a fallback', async () => {
      await categorize().expect(200);
      categorizeEntry.mockImplementation(async () => {
        await as(request(app).put(`/api/work-entries/${entryId}`)).send({ description: 'Edited meanwhile' }).expect(200);
        return fallback;
      });

      await categorize().expect(409);
      expect(await storedEntry(entryId)).toEqual({ description: 'Edited meanwhile', category: null, summary: null });
    });

    it('returns 404 when the entry is deleted during a fallback', async () => {
      categorizeEntry.mockImplementation(async () => {
        await as(request(app).delete(`/api/work-entries/${entryId}`)).expect(200);
        return fallback;
      });

      await categorize().expect(404);
    });
  });
});
