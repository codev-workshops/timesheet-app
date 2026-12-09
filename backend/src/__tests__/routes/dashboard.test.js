const request = require('supertest');
const express = require('express');
const sqlite3 = jest.requireActual('sqlite3');
const { getDatabase } = require('../../database/init');

jest.mock('../../database/init');
jest.mock('../../middleware/auth', () => ({
  authenticateUser: (req, res, next) => {
    req.userEmail = 'test@example.com';
    next();
  }
}));

const dashboardRoutes = require('../../routes/dashboard');

const app = express();
app.use(express.json());
app.use('/api/dashboard', dashboardRoutes);

describe('Dashboard Routes', () => {
  let mockDb;

  beforeEach(() => {
    mockDb = {
      all: jest.fn()
    };
    getDatabase.mockReturnValue(mockDb);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('GET /api/dashboard/team-workload', () => {
    test('should return aggregated team workload across all users with default 14-day window', async () => {
      const mockHoursByUser = [
        { user_email: 'alice@example.com', total_hours: 32.5, entry_count: 5 },
        { user_email: 'bob@example.com', total_hours: 20, entry_count: 3 }
      ];
      const mockDeadlines = [
        {
          id: 1,
          name: 'Acme Corp',
          deadline: '2026-12-15',
          days_remaining: 6,
          recent_contributors: 'alice@example.com,bob@example.com'
        },
        {
          id: 2,
          name: 'Globex',
          deadline: '2026-12-20',
          days_remaining: 11,
          recent_contributors: null
        }
      ];
      const mockTopClients = [
        { id: 1, name: 'Acme Corp', active_entries: 8, total_hours: 52.5 },
        { id: 2, name: 'Globex', active_entries: 3, total_hours: 18 }
      ];

      mockDb.all
        .mockImplementationOnce((query, params, callback) => callback(null, mockHoursByUser))
        .mockImplementationOnce((query, params, callback) => callback(null, mockDeadlines))
        .mockImplementationOnce((query, params, callback) => callback(null, mockTopClients));

      const response = await request(app).get('/api/dashboard/team-workload');

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        windowDays: 14,
        weekPeriod: 'current_week_from_sunday',
        hoursByUser: mockHoursByUser,
        upcomingDeadlines: [
          {
            id: 1,
            name: 'Acme Corp',
            deadline: '2026-12-15',
            days_remaining: 6,
            contributors: ['alice@example.com', 'bob@example.com']
          },
          {
            id: 2,
            name: 'Globex',
            deadline: '2026-12-20',
            days_remaining: 11,
            contributors: []
          }
        ],
        topClients: mockTopClients
      });

      expect(mockDb.all).toHaveBeenCalledTimes(3);
      expect(mockDb.all).toHaveBeenNthCalledWith(
        1,
        expect.stringContaining('GROUP BY user_email'),
        [],
        expect.any(Function)
      );
      expect(mockDb.all).toHaveBeenNthCalledWith(
        2,
        expect.stringContaining('c.deadline <= date(\'now\', ?)'),
        ['+14 days'],
        expect.any(Function)
      );
      expect(mockDb.all).toHaveBeenNthCalledWith(
        3,
        expect.stringContaining('LIMIT 10'),
        [],
        expect.any(Function)
      );
    });

    test('should accept custom ?days= query parameter', async () => {
      mockDb.all
        .mockImplementationOnce((query, params, callback) => callback(null, []))
        .mockImplementationOnce((query, params, callback) => callback(null, []))
        .mockImplementationOnce((query, params, callback) => callback(null, []));

      const response = await request(app).get('/api/dashboard/team-workload?days=30');

      expect(response.status).toBe(200);
      expect(response.body.windowDays).toBe(30);
      expect(mockDb.all).toHaveBeenNthCalledWith(
        2,
        expect.any(String),
        ['+30 days'],
        expect.any(Function)
      );
    });

    test.each(['abc', '0', '-5', '3.5', '366'])('should return 400 for invalid days=%s', async (invalidDays) => {
      const response = await request(app).get(`/api/dashboard/team-workload?days=${invalidDays}`);

      expect(response.status).toBe(400);
      expect(response.body).toEqual({
        error: 'Invalid days parameter. Must be an integer between 1 and 365'
      });
      expect(mockDb.all).not.toHaveBeenCalled();
    });

    test('should return empty arrays when no data exists', async () => {
      mockDb.all
        .mockImplementationOnce((query, params, callback) => callback(null, []))
        .mockImplementationOnce((query, params, callback) => callback(null, []))
        .mockImplementationOnce((query, params, callback) => callback(null, []));

      const response = await request(app).get('/api/dashboard/team-workload');

      expect(response.status).toBe(200);
      expect(response.body.hoursByUser).toEqual([]);
      expect(response.body.upcomingDeadlines).toEqual([]);
      expect(response.body.topClients).toEqual([]);
    });

    test('should handle database error on hoursByUser query', async () => {
      mockDb.all.mockImplementationOnce((query, params, callback) => {
        callback(new Error('Database error'), null);
      });

      const response = await request(app).get('/api/dashboard/team-workload');

      expect(response.status).toBe(500);
      expect(response.body).toEqual({ error: 'Internal server error' });
    });

    test('should handle database error on upcomingDeadlines query', async () => {
      mockDb.all
        .mockImplementationOnce((query, params, callback) => callback(null, []))
        .mockImplementationOnce((query, params, callback) => {
          callback(new Error('Database error'), null);
        });

      const response = await request(app).get('/api/dashboard/team-workload');

      expect(response.status).toBe(500);
      expect(response.body).toEqual({ error: 'Internal server error' });
    });

    test('should handle database error on topClients query', async () => {
      mockDb.all
        .mockImplementationOnce((query, params, callback) => callback(null, []))
        .mockImplementationOnce((query, params, callback) => callback(null, []))
        .mockImplementationOnce((query, params, callback) => {
          callback(new Error('Database error'), null);
        });

      const response = await request(app).get('/api/dashboard/team-workload');

      expect(response.status).toBe(500);
      expect(response.body).toEqual({ error: 'Internal server error' });
    });
  });

  describe('SQLite integration', () => {
    let realDb;

    beforeEach((done) => {
      realDb = new sqlite3.Database(':memory:', (err) => {
        if (err) return done(err);
        realDb.serialize(() => {
          realDb.run('CREATE TABLE users (email TEXT PRIMARY KEY)');
          realDb.run(`
            CREATE TABLE clients (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              name TEXT NOT NULL,
              deadline DATE,
              user_email TEXT NOT NULL
            )
          `);
          realDb.run(`
            CREATE TABLE work_entries (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              client_id INTEGER NOT NULL,
              user_email TEXT NOT NULL,
              hours DECIMAL(5,2) NOT NULL,
              description TEXT,
              date DATE NOT NULL
            )
          `);

          realDb.run("INSERT INTO users (email) VALUES ('alice@example.com'), ('bob@example.com')");
          realDb.run("INSERT INTO clients (id, name, deadline, user_email) VALUES (1, 'Urgent Client', date('now', '+5 days'), 'alice@example.com')");
          realDb.run("INSERT INTO clients (id, name, deadline, user_email) VALUES (2, 'Far Client', date('now', '+45 days'), 'bob@example.com')");
          realDb.run("INSERT INTO clients (id, name, deadline, user_email) VALUES (3, 'No Deadline Client', NULL, 'bob@example.com')");

          realDb.run("INSERT INTO work_entries (client_id, user_email, hours, date) VALUES (1, 'alice@example.com', 6.5, date('now'))");
          realDb.run("INSERT INTO work_entries (client_id, user_email, hours, date) VALUES (1, 'bob@example.com', 4.0, date('now'))");
          realDb.run("INSERT INTO work_entries (client_id, user_email, hours, date) VALUES (3, 'alice@example.com', 3.5, date('now'))", done);
        });
      });
    });

    afterEach((done) => {
      realDb.close(done);
    });

    test('should execute all SQL aggregations accurately against SQLite', async () => {
      getDatabase.mockReturnValue(realDb);

      const response = await request(app).get('/api/dashboard/team-workload?days=14');

      expect(response.status).toBe(200);
      expect(response.body.hoursByUser).toEqual([
        { user_email: 'alice@example.com', total_hours: 10, entry_count: 2 },
        { user_email: 'bob@example.com', total_hours: 4, entry_count: 1 }
      ]);
      expect(response.body.upcomingDeadlines).toHaveLength(1);
      expect(response.body.upcomingDeadlines[0].name).toBe('Urgent Client');
      expect(response.body.upcomingDeadlines[0].days_remaining).toBe(5);
      expect(response.body.upcomingDeadlines[0].contributors.sort()).toEqual([
        'alice@example.com',
        'bob@example.com'
      ]);
      expect(response.body.topClients).toEqual([
        { id: 1, name: 'Urgent Client', active_entries: 2, total_hours: 10.5 },
        { id: 3, name: 'No Deadline Client', active_entries: 1, total_hours: 3.5 }
      ]);
    });
  });
});
