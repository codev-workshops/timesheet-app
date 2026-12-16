const request = require('supertest');
const express = require('express');
const { getDatabase } = require('../../database/init');
const { categorizeEntry } = require('../../services/llmCategorizer');
const workEntryRoutes = require('../../routes/workEntries');

jest.mock('../../database/init');
jest.mock('../../services/llmCategorizer', () => ({ categorizeEntry: jest.fn() }));
// Lets each test act as a distinct user so the per-user rate limiter starts fresh
jest.mock('../../middleware/auth', () => ({
  authenticateUser: (req, res, next) => {
    req.userEmail = req.headers['x-user-email'];
    next();
  }
}));

const app = express();
app.use(express.json());
app.use('/api/work-entries', workEntryRoutes);
app.use((err, req, res, next) => {
  res.status(500).json({ error: 'Internal server error' });
});

const storedEntry = {
  id: 1, client_id: 2, hours: 3, description: 'Fixed login bug', date: '2024-01-15',
  category: null, summary: null, client_name: 'Acme'
};

let userCounter = 0;
const nextUser = () => `user${++userCounter}@example.com`;
const categorize = (id, user) => request(app).post(`/api/work-entries/${id}/categorize`).set('x-user-email', user);

describe('POST /api/work-entries/:id/categorize', () => {
  let mockDb;
  let row;

  beforeEach(() => {
    row = { ...storedEntry };
    mockDb = {
      get: jest.fn((query, params, callback) => callback(null, row)),
      run: jest.fn(function(query, params, callback) {
        if (query.includes('AND category IS NULL') && row.category !== null) {
          return callback.call({ changes: 0 }, null);
        }
        row = { ...row, category: params[0], summary: params[1] };
        callback.call({ changes: 1 }, null);
      })
    };
    getDatabase.mockReturnValue(mockDb);
    categorizeEntry.mockResolvedValue({ category: 'development', summary: 'Fixed a login bug.', source: 'llm' });
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  test('categorizes the entry, persists the result and returns the updated row', async () => {
    const user = nextUser();

    const response = await categorize(1, user);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      workEntry: { ...storedEntry, category: 'development', summary: 'Fixed a login bug.' },
      category: 'development',
      summary: 'Fixed a login bug.',
      source: 'llm',
      keptExisting: false
    });
    expect(categorizeEntry).toHaveBeenCalledWith({
      description: 'Fixed login bug', clientName: 'Acme', hours: 3, date: '2024-01-15'
    });
    expect(mockDb.get).toHaveBeenCalledWith(
      expect.stringContaining('WHERE we.id = ? AND we.user_email = ?'), [1, user], expect.any(Function)
    );
    expect(mockDb.run).toHaveBeenCalledWith(
      'UPDATE work_entries SET category = ?, summary = ? WHERE id = ? AND user_email = ? AND description IS ?',
      ['development', 'Fixed a login bug.', 1, user, 'Fixed login bug'],
      expect.any(Function)
    );
  });

  test('returns the fallback without calling the LLM when the description is empty', async () => {
    row = { ...storedEntry, description: null };

    const response = await categorize(1, nextUser());

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ category: 'other', summary: null, source: 'fallback' });
    expect(categorizeEntry).not.toHaveBeenCalled();
  });

  test('persists a fallback on an uncategorized entry, guarded against concurrent categorization', async () => {
    categorizeEntry.mockResolvedValue({ category: 'other', summary: 'Fixed login bug', source: 'fallback' });
    const user = nextUser();

    const response = await categorize(1, user);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      workEntry: { ...storedEntry, category: 'other', summary: 'Fixed login bug' },
      category: 'other',
      summary: 'Fixed login bug',
      source: 'fallback',
      keptExisting: false
    });
    expect(mockDb.run).toHaveBeenCalledWith(
      'UPDATE work_entries SET category = ?, summary = ? WHERE id = ? AND user_email = ? AND description IS ? AND category IS NULL',
      ['other', 'Fixed login bug', 1, user, 'Fixed login bug'],
      expect.any(Function)
    );
  });

  test('keeps the existing category and summary when the LLM is unavailable', async () => {
    row = { ...storedEntry, category: 'development', summary: 'Fixed a login bug.' };
    categorizeEntry.mockResolvedValue({ category: 'other', summary: 'Fixed login bug', source: 'fallback' });
    const user = nextUser();

    const response = await categorize(1, user);

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      workEntry: { ...storedEntry, category: 'development', summary: 'Fixed a login bug.' },
      category: 'development',
      summary: 'Fixed a login bug.',
      source: 'fallback',
      keptExisting: true
    });
    expect(mockDb.get).toHaveBeenCalledWith(
      'SELECT description, category FROM work_entries WHERE id = ? AND user_email = ?', [1, user], expect.any(Function)
    );
  });

  test('lets an LLM result overwrite an existing category', async () => {
    row = { ...storedEntry, category: 'other', summary: 'Fixed login bug' };

    const response = await categorize(1, nextUser());

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ category: 'development', summary: 'Fixed a login bug.', source: 'llm', keptExisting: false });
    expect(row).toMatchObject({ category: 'development', summary: 'Fixed a login bug.' });
  });

  test('returns 404 for another user\'s (or a missing) entry', async () => {
    mockDb.get.mockImplementation((query, params, callback) => callback(null, undefined));
    const user = nextUser();

    const response = await categorize(1, user);

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ error: 'Work entry not found' });
    expect(mockDb.get.mock.calls[0][1]).toEqual([1, user]);
    expect(categorizeEntry).not.toHaveBeenCalled();
    expect(mockDb.run).not.toHaveBeenCalled();
  });

  test('returns 400 for a non-numeric id', async () => {
    const response = await categorize('abc', nextUser());

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: 'Invalid work entry ID' });
  });

  test('returns 429 after 10 requests per minute for the same user only', async () => {
    const user = nextUser();
    for (let i = 0; i < 10; i++) {
      expect((await categorize(1, user)).status).toBe(200);
    }

    const limited = await categorize(1, user);
    expect(limited.status).toBe(429);
    expect(limited.body.error).toMatch(/10 per minute/);

    expect((await categorize(1, nextUser())).status).toBe(200);
  });

  test('returns 500 when the lookup fails', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mockDb.get.mockImplementation((query, params, callback) => callback(new Error('db down')));

    const response = await categorize(1, nextUser());

    expect(response.status).toBe(500);
  });

  test('returns 500 when saving the result fails', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mockDb.run.mockImplementation((query, params, callback) => callback(new Error('db down')));

    const response = await categorize(1, nextUser());

    expect(response.status).toBe(500);
    expect(response.body).toEqual({ error: 'Failed to save categorization' });
  });

  describe('when the conditional save matches no row', () => {
    beforeEach(() => {
      mockDb.run.mockImplementation(function(query, params, callback) {
        callback.call({ changes: 0 }, null);
      });
    });

    test('returns 404 when the entry disappears before saving', async () => {
      mockDb.get
        .mockImplementationOnce((query, params, callback) => callback(null, row))
        .mockImplementationOnce((query, params, callback) => callback(null, undefined));

      expect((await categorize(1, nextUser())).status).toBe(404);
    });

    test('returns 409 without saving when the description was edited during categorization', async () => {
      const user = nextUser();
      mockDb.get
        .mockImplementationOnce((query, params, callback) => callback(null, row))
        .mockImplementationOnce((query, params, callback) => callback(null, { description: 'Edited', category: null }));

      const response = await categorize(1, user);

      expect(response.status).toBe(409);
      expect(response.body).toEqual({ error: 'Work entry was edited during categorization; please categorize it again' });
      expect(mockDb.get).toHaveBeenLastCalledWith(
        'SELECT description, category FROM work_entries WHERE id = ? AND user_email = ?', [1, user], expect.any(Function)
      );
    });

    test('returns 409 for a fallback when the description was edited during categorization', async () => {
      categorizeEntry.mockResolvedValue({ category: 'other', summary: 'Fixed login bug', source: 'fallback' });
      mockDb.get
        .mockImplementationOnce((query, params, callback) => callback(null, row))
        .mockImplementationOnce((query, params, callback) => callback(null, { description: 'Edited', category: 'meeting' }));

      expect((await categorize(1, nextUser())).status).toBe(409);
    });

    test('returns 404 for a fallback when the entry disappears before saving', async () => {
      categorizeEntry.mockResolvedValue({ category: 'other', summary: 'Fixed login bug', source: 'fallback' });
      mockDb.get
        .mockImplementationOnce((query, params, callback) => callback(null, row))
        .mockImplementationOnce((query, params, callback) => callback(null, undefined));

      expect((await categorize(1, nextUser())).status).toBe(404);
    });

    test('returns 500 when re-checking the entry fails', async () => {
      jest.spyOn(console, 'error').mockImplementation(() => {});
      mockDb.get
        .mockImplementationOnce((query, params, callback) => callback(null, row))
        .mockImplementationOnce((query, params, callback) => callback(new Error('db down')));

      expect((await categorize(1, nextUser())).status).toBe(500);
    });
  });

  test('returns 500 when re-reading the categorized entry fails', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    mockDb.get
      .mockImplementationOnce((query, params, callback) => callback(null, row))
      .mockImplementationOnce((query, params, callback) => callback(new Error('db down')));

    const response = await categorize(1, nextUser());

    expect(response.status).toBe(500);
    expect(response.body).toEqual({ error: 'Work entry categorized but failed to retrieve' });
  });
});
