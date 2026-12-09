const request = require('supertest');
const express = require('express');
const { getDatabase } = require('../../database/init');
const { errorHandler } = require('../../middleware/errorHandler');

jest.unmock('sqlite3');
jest.mock('../../database/init');

const reportRoutes = require('../../routes/reports');

const app = express();
app.use(express.json());
app.use('/api/reports', reportRoutes);
app.use(errorHandler);

describe('GET /api/reports/team-workload', () => {
  let mockDb;

  beforeEach(() => {
    mockDb = {
      all: jest.fn(),
      get: jest.fn(),
      run: jest.fn()
    };
    getDatabase.mockReturnValue(mockDb);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  function mockAuthenticatedRole(role) {
    mockDb.get.mockImplementation((query, params, callback) => {
      if (query.includes('SELECT email FROM users')) {
        return callback(null, { email: params[0] });
      }
      if (query.includes('SELECT role FROM users')) {
        return callback(null, role === null ? null : { role });
      }
      return callback(null, null);
    });
  }

  test('should return 401 without authentication header', async () => {
    const response = await request(app).get('/api/reports/team-workload');

    expect(response.status).toBe(401);
    expect(response.body).toEqual({
      error: 'User email required in x-user-email header'
    });
  });

  test('should return 403 for non-manager user', async () => {
    mockAuthenticatedRole('member');

    const response = await request(app)
      .get('/api/reports/team-workload')
      .set('x-user-email', 'member@example.com');

    expect(response.status).toBe(403);
    expect(response.body).toEqual({ error: 'Manager role required' });
    expect(mockDb.all).not.toHaveBeenCalled();
  });

  test('should return 400 for invalid start date', async () => {
    mockAuthenticatedRole('manager');

    const response = await request(app)
      .get('/api/reports/team-workload?start=not-a-date&end=2026-01-11')
      .set('x-user-email', 'manager@example.com');

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('Validation error');
  });

  test('should return 400 when end date is before start date', async () => {
    mockAuthenticatedRole('manager');

    const response = await request(app)
      .get('/api/reports/team-workload?start=2026-01-12&end=2026-01-05')
      .set('x-user-email', 'manager@example.com');

    expect(response.status).toBe(400);
    expect(response.body.error).toBe('Validation error');
  });

  test('should return 500 on database error', async () => {
    mockAuthenticatedRole('manager');
    mockDb.all.mockImplementation((query, params, callback) => {
      callback(new Error('DB failure'), null);
    });

    const response = await request(app)
      .get('/api/reports/team-workload?start=2026-01-05&end=2026-01-11')
      .set('x-user-email', 'manager@example.com');

    expect(response.status).toBe(500);
    expect(response.body).toEqual({ error: 'Internal server error' });
  });

  test('should aggregate member workload, byClient, byDay, zero-entry members, and sort by totalHours DESC', async () => {
    mockAuthenticatedRole('manager');
    mockDb.all.mockImplementation((query, params, callback) => {
      expect(params).toEqual(['2026-01-05', '2026-01-11']);
      callback(null, [
        {
          email: 'alice@example.com',
          name: 'Alice Smith',
          weekly_capacity_hours: 40,
          client_id: 2,
          client_name: 'Beta Corp',
          date: '2026-01-05',
          entry_id: 1,
          hours: 10
        },
        {
          email: 'alice@example.com',
          name: 'Alice Smith',
          weekly_capacity_hours: 40,
          client_id: 1,
          client_name: 'Acme Inc',
          date: '2026-01-05',
          entry_id: 2,
          hours: 6
        },
        {
          email: 'alice@example.com',
          name: 'Alice Smith',
          weekly_capacity_hours: 40,
          client_id: 1,
          client_name: 'Acme Inc',
          date: '2026-01-07',
          entry_id: 3,
          hours: 20
        },
        {
          email: 'bob@example.com',
          name: 'Bob Jones',
          weekly_capacity_hours: 40,
          client_id: 1,
          client_name: 'Acme Inc',
          date: '2026-01-06',
          entry_id: 4,
          hours: 48
        },
        {
          email: 'carol@example.com',
          name: null,
          weekly_capacity_hours: 40,
          client_id: null,
          client_name: null,
          date: null,
          entry_id: null,
          hours: null
        }
      ]);
    });

    const response = await request(app)
      .get('/api/reports/team-workload?start=2026-01-05&end=2026-01-11')
      .set('x-user-email', 'manager@example.com');

    expect(response.status).toBe(200);
    expect(response.body.period).toEqual({
      start: '2026-01-05',
      end: '2026-01-11'
    });

    // Sorted by totalHours DESC: bob (48), alice (36), carol (0)
    expect(response.body.members.map((m) => m.email)).toEqual([
      'bob@example.com',
      'alice@example.com',
      'carol@example.com'
    ]);

    const [bob, alice, carol] = response.body.members;

    expect(bob).toEqual({
      email: 'bob@example.com',
      name: 'Bob Jones',
      capacityHours: 40,
      totalHours: 48,
      entryCount: 1,
      utilizationPct: 120,
      status: 'overloaded',
      byClient: [{ clientId: 1, clientName: 'Acme Inc', hours: 48 }],
      byDay: [{ date: '2026-01-06', hours: 48 }]
    });

    expect(alice).toEqual({
      email: 'alice@example.com',
      name: 'Alice Smith',
      capacityHours: 40,
      totalHours: 36,
      entryCount: 3,
      utilizationPct: 90,
      status: 'high',
      // Sorted hours DESC: Acme Inc (26) before Beta Corp (10)
      byClient: [
        { clientId: 1, clientName: 'Acme Inc', hours: 26 },
        { clientId: 2, clientName: 'Beta Corp', hours: 10 }
      ],
      // Sorted date ASC, omitting empty days
      byDay: [
        { date: '2026-01-05', hours: 16 },
        { date: '2026-01-07', hours: 20 }
      ]
    });

    expect(carol).toEqual({
      email: 'carol@example.com',
      name: null,
      capacityHours: 40,
      totalHours: 0,
      entryCount: 0,
      utilizationPct: 0,
      status: 'underutilized',
      byClient: [],
      byDay: []
    });

    expect(response.body.teamTotals).toEqual({
      memberCount: 3,
      totalHours: 84,
      avgUtilizationPct: 70,
      overloadedCount: 1
    });
  });

  test('should apply exact status threshold boundaries (110 / 90 / 60) and zero capacity', async () => {
    mockAuthenticatedRole('manager');
    mockDb.all.mockImplementation((query, params, callback) => {
      callback(null, [
        // 44.1 / 40 = 110.3% -> overloaded (> 110)
        {
          email: 'u1@example.com',
          name: 'Over 110',
          weekly_capacity_hours: 40,
          client_id: 1,
          client_name: 'Client',
          date: '2026-01-05',
          entry_id: 1,
          hours: 44.1
        },
        // 44 / 40 = 110.0% -> high (90-110)
        {
          email: 'u2@example.com',
          name: 'At 110',
          weekly_capacity_hours: 40,
          client_id: 1,
          client_name: 'Client',
          date: '2026-01-05',
          entry_id: 2,
          hours: 44
        },
        // 36 / 40 = 90.0% -> high (90-110)
        {
          email: 'u3@example.com',
          name: 'At 90',
          weekly_capacity_hours: 40,
          client_id: 1,
          client_name: 'Client',
          date: '2026-01-05',
          entry_id: 3,
          hours: 36
        },
        // 35.9 / 40 = 89.8% -> normal (60-90)
        {
          email: 'u4@example.com',
          name: 'Below 90',
          weekly_capacity_hours: 40,
          client_id: 1,
          client_name: 'Client',
          date: '2026-01-05',
          entry_id: 4,
          hours: 35.9
        },
        // 24 / 40 = 60.0% -> normal (60-90)
        {
          email: 'u5@example.com',
          name: 'At 60',
          weekly_capacity_hours: 40,
          client_id: 1,
          client_name: 'Client',
          date: '2026-01-05',
          entry_id: 5,
          hours: 24
        },
        // 23.9 / 40 = 59.8% -> underutilized (< 60)
        {
          email: 'u6@example.com',
          name: 'Below 60',
          weekly_capacity_hours: 40,
          client_id: 1,
          client_name: 'Client',
          date: '2026-01-05',
          entry_id: 6,
          hours: 23.9
        },
        // 0 capacity -> utilizationPct 0, underutilized
        {
          email: 'u7@example.com',
          name: 'Zero Capacity',
          weekly_capacity_hours: 0,
          client_id: 1,
          client_name: 'Client',
          date: '2026-01-05',
          entry_id: 7,
          hours: 10
        }
      ]);
    });

    const response = await request(app)
      .get('/api/reports/team-workload?start=2026-01-05&end=2026-01-11')
      .set('x-user-email', 'manager@example.com');

    expect(response.status).toBe(200);
    const byEmail = Object.fromEntries(response.body.members.map((m) => [m.email, m]));

    expect(byEmail['u1@example.com'].status).toBe('overloaded');
    expect(byEmail['u2@example.com'].status).toBe('high');
    expect(byEmail['u3@example.com'].status).toBe('high');
    expect(byEmail['u4@example.com'].status).toBe('normal');
    expect(byEmail['u5@example.com'].status).toBe('normal');
    expect(byEmail['u6@example.com'].status).toBe('underutilized');
    expect(byEmail['u7@example.com'].utilizationPct).toBe(0);
    expect(byEmail['u7@example.com'].status).toBe('underutilized');
  });

  test('should default period to current ISO week Monday through Sunday when omitted', async () => {
    mockAuthenticatedRole('manager');
    mockDb.all.mockImplementation((query, params, callback) => {
      callback(null, []);
    });

    const response = await request(app)
      .get('/api/reports/team-workload')
      .set('x-user-email', 'manager@example.com');

    expect(response.status).toBe(200);
    expect(response.body.period.start).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(response.body.period.end).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    const startDate = new Date(`${response.body.period.start}T00:00:00Z`);
    const endDate = new Date(`${response.body.period.end}T00:00:00Z`);
    expect(startDate.getUTCDay()).toBe(1); // Monday
    expect((endDate - startDate) / (24 * 60 * 60 * 1000)).toBe(6);
    expect(response.body.teamTotals).toEqual({
      memberCount: 0,
      totalHours: 0,
      avgUtilizationPct: 0,
      overloadedCount: 0
    });
  });

  describe('real SQLite integration (epoch-ms and ISO string dates)', () => {
    const sqlite3 = require('sqlite3').verbose();
    const { migrateSchema, run } = require('../../database/migrate');

    let realDb;
    let integrationApp;

    beforeEach(async () => {
      await new Promise((resolve, reject) => {
        realDb = new sqlite3.Database(':memory:', (err) => {
          if (err) return reject(err);
          resolve();
        });
      });
      await migrateSchema(realDb);
      getDatabase.mockReturnValue(realDb);

      integrationApp = express();
      integrationApp.use(express.json());
      integrationApp.use('/api/reports', reportRoutes);
      integrationApp.use(errorHandler);
    });

    afterEach(async () => {
      await new Promise((resolve, reject) => {
        realDb.close((err) => (err ? reject(err) : resolve()));
      });
    });

    test('includes both epoch-ms dates (stored by workEntries route) and ISO-string rows within range', async () => {
      await run(
        realDb,
        `INSERT INTO users (email, name, role, weekly_capacity_hours) VALUES (?, ?, ?, ?)`,
        ['manager@example.com', 'Manager', 'manager', 40]
      );
      await run(
        realDb,
        `INSERT INTO users (email, name, role, weekly_capacity_hours) VALUES (?, ?, ?, ?)`,
        ['dev@example.com', 'Dev', 'member', 40]
      );
      const client = await run(realDb, `INSERT INTO clients (name) VALUES (?)`, ['Acme']);

      // In-range Unix epoch ms (matches how sqlite3 stores Joi Date from POST /api/work-entries)
      await run(
        realDb,
        `INSERT INTO work_entries (client_id, user_email, hours, description, date) VALUES (?, ?, ?, ?, ?)`,
        [client.lastID, 'dev@example.com', 7.5, 'API entry', Date.parse('2026-01-06T00:00:00.000Z')]
      );

      // Out-of-range Unix epoch ms
      await run(
        realDb,
        `INSERT INTO work_entries (client_id, user_email, hours, description, date) VALUES (?, ?, ?, ?, ?)`,
        [client.lastID, 'dev@example.com', 5, 'Next week', Date.parse('2026-01-13T00:00:00.000Z')]
      );

      // ISO string entry
      await run(
        realDb,
        `INSERT INTO work_entries (client_id, user_email, hours, description, date) VALUES (?, ?, ?, ?, ?)`,
        [client.lastID, 'dev@example.com', 2.5, 'ISO row', '2026-01-08']
      );

      const reportRes = await request(integrationApp)
        .get('/api/reports/team-workload?start=2026-01-05&end=2026-01-11')
        .set('x-user-email', 'manager@example.com');

      expect(reportRes.status).toBe(200);
      const dev = reportRes.body.members.find((m) => m.email === 'dev@example.com');
      expect(dev.totalHours).toBe(10);
      expect(dev.entryCount).toBe(2);
      expect(dev.byClient).toEqual([{ clientId: client.lastID, clientName: 'Acme', hours: 10 }]);
      expect(dev.byDay).toEqual([
        { date: '2026-01-06', hours: 7.5 },
        { date: '2026-01-08', hours: 2.5 }
      ]);
    });
  });

  describe('configurable overload threshold', () => {
    const originalEnv = process.env.OVERLOAD_THRESHOLD_HOURS;

    afterEach(() => {
      if (originalEnv === undefined) {
        delete process.env.OVERLOAD_THRESHOLD_HOURS;
      } else {
        process.env.OVERLOAD_THRESHOLD_HOURS = originalEnv;
      }
    });

    test('uses overloadThreshold query param to determine overloaded status', async () => {
      mockAuthenticatedRole('manager');
      mockDb.all.mockImplementation((query, params, callback) => {
        callback(null, [
          {
            email: 'a@example.com',
            name: 'Alice',
            weekly_capacity_hours: 40,
            client_id: 1,
            client_name: 'Acme',
            date: '2026-01-05',
            entry_id: 1,
            hours: 36
          },
          {
            email: 'b@example.com',
            name: 'Bob',
            weekly_capacity_hours: 40,
            client_id: 1,
            client_name: 'Acme',
            date: '2026-01-05',
            entry_id: 2,
            hours: 48
          }
        ]);
      });

      const lowerRes = await request(app)
        .get('/api/reports/team-workload?start=2026-01-05&end=2026-01-11&overloadThreshold=35')
        .set('x-user-email', 'manager@example.com');

      expect(lowerRes.status).toBe(200);
      expect(lowerRes.body.overloadThresholdHours).toBe(35);
      expect(lowerRes.body.members.find((m) => m.email === 'a@example.com').status).toBe('overloaded');
      expect(lowerRes.body.members.find((m) => m.email === 'b@example.com').status).toBe('overloaded');
      expect(lowerRes.body.teamTotals.overloadedCount).toBe(2);

      const higherRes = await request(app)
        .get('/api/reports/team-workload?start=2026-01-05&end=2026-01-11&overloadThreshold=50')
        .set('x-user-email', 'manager@example.com');

      expect(higherRes.status).toBe(200);
      expect(higherRes.body.overloadThresholdHours).toBe(50);
      expect(higherRes.body.members.find((m) => m.email === 'b@example.com').status).toBe('high');
      expect(higherRes.body.teamTotals.overloadedCount).toBe(0);
    });

    test('reads default overload threshold from OVERLOAD_THRESHOLD_HOURS env var', async () => {
      process.env.OVERLOAD_THRESHOLD_HOURS = '32';
      mockAuthenticatedRole('manager');
      mockDb.all.mockImplementation((query, params, callback) => {
        callback(null, [
          {
            email: 'a@example.com',
            name: 'Alice',
            weekly_capacity_hours: 40,
            client_id: 1,
            client_name: 'Acme',
            date: '2026-01-05',
            entry_id: 1,
            hours: 34
          }
        ]);
      });

      const res = await request(app)
        .get('/api/reports/team-workload?start=2026-01-05&end=2026-01-11')
        .set('x-user-email', 'manager@example.com');

      expect(res.status).toBe(200);
      expect(res.body.overloadThresholdHours).toBe(32);
      expect(res.body.members[0].status).toBe('overloaded');
      expect(res.body.teamTotals.overloadedCount).toBe(1);
    });

    test('returns 400 for non-positive overloadThreshold query param', async () => {
      mockAuthenticatedRole('manager');

      const res = await request(app)
        .get('/api/reports/team-workload?start=2026-01-05&end=2026-01-11&overloadThreshold=-5')
        .set('x-user-email', 'manager@example.com');

      expect(res.status).toBe(400);
    });
  });
});
