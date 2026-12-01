const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const database = require('../../database/init');
const backendServer = require('../../server');
const servingExample = require('../../../../ml/serving/contract/predict_response.example.json');

jest.unmock('sqlite3');

const repo = path.resolve(__dirname, '../../../..');
const backendSrc = path.join(repo, 'backend/src');
const dockerInitPath = 'docker/overrides/database/init.js';
const dockerServerPath = 'docker/overrides/server.js';
const A = 'alice@synthetic.test';
const B = 'bob@synthetic.test';
const VERSION = 'cod10-01f21ac1f5b4';
const OTHER = 'cod10-01f21ac1f5b5';
const WORK = '/api/work-entries';
const ACCURACY = '/api/predictions/accuracy';
const PAIR = { predictedHours: 2.5, predictionModelVersion: VERSION };
const STORED = { predicted_hours: 2.5, prediction_model_version: VERSION };
const CLEAR = { predictedHours: null, predictionModelVersion: null };
const NULL_PAIR = { predicted_hours: null, prediction_model_version: null };

function loadSource(relativePath, overrides = {}) {
  const filename = path.join(repo, relativePath);
  const source = fs.readFileSync(filename, 'utf8');
  const module = { exports: {} };
  const load = name => overrides[name]
    || require(name.startsWith('.') ? path.resolve(backendSrc, name) : name);
  load.main = overrides.process ? module : require.main;
  new Function('require', 'module', '__dirname', 'process', source)(
    load, module, backendSrc, overrides.process || process
  );
  return module.exports;
}

function sql(db, method, statement, params = []) {
  return new Promise((resolve, reject) => {
    db[method](statement, params, function (error, result) {
      if (error) reject(error);
      else resolve(method === 'run' ? this.lastID : result);
    });
  });
}

async function seedClients(db) {
  for (const email of [A, B]) {
    await sql(db, 'run', 'INSERT INTO users (email) VALUES (?)', [email]);
  }
  for (const [id, email] of [[7, A], [9, A], [10, A], [99, B]]) {
    await sql(db, 'run', 'INSERT INTO clients (id, name, user_email) VALUES (?, ?, ?)',
      [id, 'Synthetic Client', email]);
  }
}

function seedEntry(db, clientId, hours, predictedHours = 2.5, version = VERSION, date = '2024-02-29') {
  return sql(db, 'run', `INSERT INTO work_entries
    (client_id, user_email, hours, date, predicted_hours, prediction_model_version)
    VALUES (?, ?, ?, ?, ?, ?)`, [clientId, clientId === 99 ? B : A, hours, date, predictedHours, version]);
}

function fixture(server = backendServer, email = A, options = {}) {
  return request(server.createApp({
    verifiedPredictionIdentity: (req, res, next) => {
      req.userEmail = email;
      next();
    },
    morganMiddleware: (req, res, next) => next(),
    ...options
  }));
}

function entry(extra) {
  return { clientId: 7, hours: 3, description: 'Synthetic task', date: '2024-02-29', ...extra };
}

function empty(modelVersion = null) {
  return { count: 0, mae: null, withinHalfHourRate: null, toleranceHours: 0.5, modelVersion, byClient: [] };
}

beforeEach(() => {
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => jest.restoreAllMocks());

test('COD-18 QE03/QE12: COD-13 matches the operator fixture and Express mounts no operator routes', async () => {
  try {
    await database.initializeDatabase();
    const db = database.getDatabase();
    await seedClients(db);
    for (const hours of [2, 2.5, 2.75]) {
      await seedEntry(db, 7, hours, 2);
    }
    const client = fixture();
    const response = await client.get(ACCURACY).query({ modelVersion: VERSION }).expect(200);
    expect(response.body).toMatchObject({ count: 3, mae: 0.4167, withinHalfHourRate: 0.6667, toleranceHours: 0.5 });
    await client.get('/api/operator/prediction-histogram').set('x-user-email', A).expect(404);
    await client.get('/api/metrics').expect(404);
  } finally {
    await database.closeDatabase();
  }
});

describe.each([
  ['backend', () => database, 'backend/src/server.js'],
  ['Docker', () => loadSource(dockerInitPath), dockerServerPath]
])('QE01: %s SQLite migration', (_variant, getInitializer, serverPath) => {
  let initializer;
  let db;

  beforeEach(() => {
    initializer = getInitializer();
    db = initializer.getDatabase();
  });
  afterEach(() => initializer.closeDatabase());

  async function expectColumns() {
    const columns = await sql(db, 'all', 'PRAGMA table_info(work_entries)');
    expect(columns.filter(column => column.name.startsWith('predict'))).toEqual([
      expect.objectContaining({ name: 'predicted_hours', type: 'DECIMAL(5,2)', notnull: 0, dflt_value: null }),
      expect.objectContaining({ name: 'prediction_model_version', type: 'TEXT', notnull: 0, dflt_value: null })
    ]);
  }

  test('adds both nullable columns before fresh init returns and does not duplicate them', async () => {
    await initializer.initializeDatabase();
    await expectColumns();
    await initializer.initializeDatabase();
    await expectColumns();
  });

  test('preserves legacy hours and dates, with no backfill', async () => {
    await sql(db, 'run', `CREATE TABLE work_entries (
      id INTEGER PRIMARY KEY, client_id INTEGER, user_email TEXT, hours DECIMAL(5,2), date DATE
    )`);
    await sql(db, 'run', 'INSERT INTO work_entries VALUES (?, ?, ?, ?, ?)', [1, 7, A, 7.25, '2024-02-29']);
    const original = await sql(db, 'get', 'SELECT * FROM work_entries');
    await initializer.initializeDatabase();
    await initializer.initializeDatabase();
    await expectColumns();
    expect(await sql(db, 'get', 'SELECT * FROM work_entries')).toEqual({ ...original, ...NULL_PAIR });
  });

  test('fails startup rather than listening on a non-duplicate SQLite ALTER error', async () => {
    const run = db.run.bind(db);
    jest.spyOn(db, 'run').mockImplementation((statement, ...args) => run(
      statement.startsWith('ALTER TABLE') ? statement.replace('work_entries', 'nonexistent_table') : statement,
      ...args
    ));
    const listen = jest.fn();
    const express = require('express');
    const fakeExpress = Object.assign(() => Object.assign(express(), { listen }), express);
    const code = await new Promise(resolve => loadSource(serverPath, {
      './database/init': initializer,
      express: fakeExpress,
      process: { env: process.env, exit: resolve }
    }));
    expect(code).toBe(1);
    expect(console.error).toHaveBeenCalledWith('Failed to start server:', expect.objectContaining({
      code: 'SQLITE_ERROR',
      message: expect.stringContaining('no such table: nonexistent_table')
    }));
    expect(listen).not.toHaveBeenCalled();
  });
});

test('QE01: Docker DATABASE_PATH preserves values across two restarts', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cod13-'));
  const original = process.env.DATABASE_PATH;
  process.env.DATABASE_PATH = path.join(directory, 'timesheet.db');
  let initializer;
  try {
    initializer = loadSource(dockerInitPath);
    await initializer.initializeDatabase();
    await seedClients(initializer.getDatabase());
    const id = await seedEntry(initializer.getDatabase(), 7, 3);
    for (let i = 0; i < 2; i++) {
      await initializer.closeDatabase();
      initializer = loadSource(dockerInitPath);
      await initializer.initializeDatabase();
      expect(await sql(initializer.getDatabase(), 'get',
        'SELECT hours, date, predicted_hours, prediction_model_version FROM work_entries WHERE id = ? AND user_email = ?',
        [id, A])).toEqual({ hours: 3, date: '2024-02-29', ...STORED });
    }
  } finally {
    await initializer?.closeDatabase();
    if (original === undefined) delete process.env.DATABASE_PATH;
    else process.env.DATABASE_PATH = original;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe('COD-13 synthetic work entries and accuracy', () => {
  let db;
  let app;
  beforeEach(async () => {
    await database.initializeDatabase();
    db = database.getDatabase();
    await seedClients(db);
    app = fixture();
  });
  afterEach(() => database.closeDatabase());

  test('QE02: accepts a pair, omitted fields, explicit nulls and both hour boundaries', async () => {
    for (const hours of [2.5, 0.25, 24]) {
      const created = await app.post(WORK)
        .send(entry({ predictedHours: hours, predictionModelVersion: ` ${VERSION} ` })).expect(201);
      expect(created.body.workEntry).toMatchObject({ ...STORED, predicted_hours: hours, hours: 3 });
    }
    for (const fields of [{}, CLEAR]) {
      const created = await app.post(WORK).send(entry(fields)).expect(201);
      expect(created.body.workEntry).toMatchObject(NULL_PAIR);
    }
  });

  test('QE03: rejects invalid hours, versions, unknown fields and incomplete or mixed pairs without writes', async () => {
    const id = await seedEntry(db, 7, 3);
    const run = jest.spyOn(db, 'run');
    const invalid = [
      ...[0, -1, 24.25, 2.37, '2.5', true, 'NaN', 'Infinity', '2e0'].map(predictedHours => ({ ...PAIR, predictedHours })),
      ...['', '  ', 'a'.repeat(65), 'Uppercase', 'has space', '-start', 'has+illegal', 123, true].map(
        predictionModelVersion => ({ ...PAIR, predictionModelVersion })
      ),
      { predictedHours: 2.5 }, { predictionModelVersion: VERSION },
      { predictedHours: null }, { predictionModelVersion: null },
      { ...PAIR, predictedHours: null }, { ...PAIR, predictionModelVersion: null },
      STORED, { ...PAIR, extra: 'not supported' }
    ];
    for (const fields of invalid) {
      for (const response of [
        await app.post(WORK).send(entry(fields)).expect(400),
        await app.put(`${WORK}/${id}`).send(fields).expect(400)
      ]) {
        expect(response.body).toEqual({ error: 'Validation error', details: [expect.any(String)] });
      }
    }
    expect(run).not.toHaveBeenCalled();
  });

  test('QE04: unrelated edits preserve, a pair-only update replaces, and explicit nulls clear', async () => {
    const created = await app.post(WORK).send(entry(PAIR)).expect(201);
    const { id, ...fields } = created.body.workEntry;
    expect(Object.keys(fields).sort()).toEqual([
      'client_id', 'client_name', 'created_at', 'date', 'description', 'hours',
      'predicted_hours', 'prediction_model_version', 'updated_at'
    ]);
    const url = `${WORK}/${id}`;
    const edited = await app.put(url).send({ hours: 4.25, description: 'Edited task', clientId: 9 }).expect(200);
    expect(edited.body.workEntry).toMatchObject({ ...STORED, hours: 4.25, client_id: 9, description: 'Edited task' });
    expect((await app.get(url).expect(200)).body).toEqual({ workEntry: edited.body.workEntry });
    expect((await app.get(WORK).expect(200)).body).toEqual({ workEntries: [edited.body.workEntry] });
    const replaced = await app.put(url).send({ predictedHours: 3.25, predictionModelVersion: OTHER }).expect(200);
    expect(replaced.body.workEntry).toMatchObject({ predicted_hours: 3.25, prediction_model_version: OTHER });
    expect((await app.put(url).send(CLEAR).expect(200)).body.workEntry).toMatchObject(NULL_PAIR);
    await app.delete(url).expect(200, { message: 'Work entry deleted successfully' });
  });

  test('QE05: exact aggregate, deterministic groups, UTC boundaries and inclusive half hour', async () => {
    const rows = [
      [9, 3.25, 2.5, VERSION, '2024-02-29T00:00:00Z'],
      [7, 2.5, 2.5, VERSION, '2024-02-28T23:59:59Z'],
      [7, 3, 2.5, VERSION, '2024-02-29']
    ];
    const expected = {
      count: 3, mae: 0.4167, withinHalfHourRate: 0.6667, toleranceHours: 0.5, modelVersion: null,
      byClient: [
        { clientId: 7, count: 2, mae: 0.25, withinHalfHourRate: 1 },
        { clientId: 9, count: 1, mae: 0.75, withinHalfHourRate: 0 }
      ]
    };
    for (const order of [rows, [...rows].reverse()]) {
      for (const row of order) await seedEntry(db, ...row);
      const result = (await app.get(ACCURACY).expect(200)).body;
      expect(result).toEqual(expected);
      expect(result.byClient.reduce((sum, group) => sum + group.count, 0)).toBe(result.count);
      await sql(db, 'run', 'DELETE FROM work_entries WHERE user_email = ?', [A]);
    }
    await seedEntry(db, 7, 0.75, 0.25);
    await seedEntry(db, 7, 0.76, 0.25);
    expect((await app.get(ACCURACY).expect(200)).body).toMatchObject({ count: 2, mae: 0.505, withinHalfHourRate: 0.5 });
    for (let i = 0; i < 6; i++) await seedEntry(db, 7, 0.25, 0.25);
    expect((await app.get(ACCURACY).expect(200)).body.mae).toBe(0.1263);
  });

  test('QE06: exact version filter, null exclusion, empty results and strict query keys', async () => {
    await seedEntry(db, 7, 2.5);
    await seedEntry(db, 9, 3.25, 2.5, OTHER);
    await seedEntry(db, 10, 4, null, null);
    await app.get(ACCURACY).expect(200).expect(({ body }) => {
      expect(body.byClient.map(group => group.clientId)).toEqual([7, 9]);
    });
    await app.get(ACCURACY).query({ modelVersion: VERSION }).expect(200, {
      count: 1, mae: 0, withinHalfHourRate: 1, toleranceHours: 0.5, modelVersion: VERSION,
      byClient: [{ clientId: 7, count: 1, mae: 0, withinHalfHourRate: 1 }]
    });
    await app.get(ACCURACY).query({ modelVersion: OTHER }).expect(200).expect(({ body }) => {
      expect(body).toMatchObject({ modelVersion: OTHER, byClient: [{ clientId: 9, count: 1 }] });
    });
    await app.get(ACCURACY).query({ modelVersion: 'unknown' }).expect(200, empty('unknown'));
    await fixture(backendServer, B).get(ACCURACY).expect(200, empty());
    const all = jest.spyOn(db, 'all');
    for (const query of [
      'modelVersion=', 'modelVersion=%20%20', 'modelVersion=UPPERCASE',
      `modelVersion=${VERSION}&modelVersion=${VERSION}`,
      `modelVersion=${VERSION}&date=2024-02-29`, '__proto__=invalid', 'modelVersion[]=v'
    ]) {
      const { body } = await app.get(`${ACCURACY}?${query}`).expect(400);
      expect(body).toEqual({ error: 'Validation error', details: [expect.any(String)] });
    }
    expect(all).not.toHaveBeenCalled();
  });

  test.each([
    ['backend/src/server.js', () => backendServer],
    [dockerServerPath, () => loadSource(dockerServerPath)]
  ])('AC4: %s never caches accuracy or returns 304 for conditional accuracy GETs', async (_name, getServer) => {
    const id = await seedEntry(db, 7, 3);
    const verified = fixture(getServer());
    const expected = {
      count: 1, mae: 0.5, withinHalfHourRate: 1, toleranceHours: 0.5, modelVersion: null,
      byClient: [{ clientId: 7, count: 1, mae: 0.5, withinHalfHourRate: 1 }]
    };
    for (const headers of [
      {},
      { 'If-None-Match': '*' },
      { 'If-Modified-Since': 'Fri, 31 Dec 9999 23:59:59 GMT' }
    ]) {
      const response = await verified.get(ACCURACY).set(headers)
        .expect(200, expected).expect('Cache-Control', 'no-store');
      expect(response.headers).not.toHaveProperty('etag');
      expect(response.headers).not.toHaveProperty('last-modified');
    }

    const detail = await verified.get(`${WORK}/${id}`).expect(200);
    expect(detail.headers.etag).toEqual(expect.any(String));
    await verified.get(`${WORK}/${id}`).set('If-None-Match', detail.headers.etag).expect(304);
  });

  test('QE07: injected A/B identity scopes metrics and writes; legacy headers do not verify identity', async () => {
    const ownId = await seedEntry(db, 7, 2.5);
    const foreignId = await seedEntry(db, 99, 3.25);
    const all = jest.spyOn(db, 'all');
    const get = jest.spyOn(db, 'get');
    const run = jest.spyOn(db, 'run');
    const aResult = await app.get(ACCURACY).query({ modelVersion: VERSION }).set('x-user-email', B).expect(200);
    const bResult = await fixture(backendServer, B).get(ACCURACY).expect(200);
    expect(aResult.body.byClient).toEqual([{ clientId: 7, count: 1, mae: 0, withinHalfHourRate: 1 }]);
    expect(bResult.body.byClient).toEqual([{ clientId: 99, count: 1, mae: 0.75, withinHalfHourRate: 0 }]);
    expect(all).toHaveBeenNthCalledWith(1, expect.stringContaining('we.user_email = ?'), [A, VERSION], expect.any(Function));
    expect(all).toHaveBeenNthCalledWith(2, expect.stringContaining('we.user_email = ?'), [B], expect.any(Function));
    for (const fields of [PAIR, CLEAR]) {
      await app.put(`${WORK}/${foreignId}`).set('x-user-email', B).send(fields).expect(404, { error: 'Work entry not found' });
    }
    expect(get).toHaveBeenCalledWith(expect.stringContaining('user_email = ?'), [foreignId, A], expect.any(Function));
    expect(run).not.toHaveBeenCalled();
    await fixture(backendServer, null).get(ACCURACY).set('x-user-email', A).expect(401);

    all.mockClear();
    get.mockClear();
    const legacy = fixture(backendServer, A, { verifiedPredictionIdentity: undefined });
    for (const endpoint of [WORK, ACCURACY]) {
      await legacy.get(endpoint).expect(401, { error: 'User email required in x-user-email header' });
      await legacy.get(endpoint).set('x-user-email', 'malformed').expect(400, { error: 'Invalid email format' });
    }
    await legacy.get(ACCURACY).set('x-user-email', A).expect(503);
    expect(all).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
    await legacy.put(`${WORK}/${ownId}`).set('x-user-email', A).send(CLEAR).expect(503);
    expect((await legacy.get(`${WORK}/${ownId}`).set('x-user-email', A).expect(200)).body.workEntry).toMatchObject(NULL_PAIR);
    expect((await app.get(`${WORK}/${ownId}`).expect(200)).body.workEntry).toMatchObject(STORED);
  });

  test.each([
    ['backend/src/server.js', () => backendServer],
    [dockerServerPath, () => loadSource(dockerServerPath)]
  ])('QE08: %s emits no description or version canaries in errors, logs or metrics', async (_name, getServer) => {
    const id = await seedEntry(db, 7, 3);
    const description = 'FixtureName Canary testing.user@example.test +1-555-0100';
    const version = 'VersionCanary user@example.test +1-555-0101';
    const privateApp = fixture(getServer(), A, { morganMiddleware: undefined });
    const stdout = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const stderr = jest.spyOn(process.stderr, 'write').mockImplementation(() => true);
    await privateApp.get('/health?logger=combined').expect(200);
    const valid = await privateApp.put(`${WORK}/${id}`).send({ description }).expect(200);
    expect(valid.body.workEntry.description).toBe(description);
    const invalid = { ...PAIR, description, predictionModelVersion: version };
    const responses = [
      await privateApp.post(WORK).query({ private: version }).send(entry(invalid)).expect(400),
      await privateApp.put(`${WORK}/${id}`).query({ private: version }).send(invalid).expect(400),
      await privateApp.get(ACCURACY).query({ modelVersion: version }).expect(400),
      await privateApp.get(ACCURACY).expect(200)
    ];
    const logs = stdout.mock.calls.flat().join('');
    expect(logs).toContain('"GET /health?logger=combined HTTP/1.1" 200');
    expect(logs).toContain(`POST ${WORK} 400`);
    expect(logs).toContain(`PUT ${WORK}/${id} 400`);
    expect(logs).toContain(`GET ${ACCURACY} 400`);
    expect(console.error.mock.calls).toEqual([
      ['Error:', 400, 'POST', WORK], ['Error:', 400, 'PUT', `${WORK}/${id}`], ['Error:', 400, 'GET', ACCURACY]
    ]);
    const exposed = decodeURIComponent(JSON.stringify(responses.map(response => response.body))
      + logs + stderr.mock.calls.flat().join('') + JSON.stringify(console.error.mock.calls));
    for (const canary of ['FixtureName', 'testing.user', '555-0100', 'VersionCanary', 'user@example.test', '555-0101']) {
      expect(exposed).not.toContain(canary);
    }
  });

  test('QE09: never calls ML, defaults a prediction, or overwrites the suggestion when actual hours change', async () => {
    const fetch = jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('ML unavailable'));
    const proxy = jest.fn();
    const isolated = fixture(backendServer, A, { predictionsHandler: proxy });
    expect((await isolated.post(WORK).send(entry()).expect(201)).body.workEntry).toMatchObject(NULL_PAIR);
    const { workEntry } = (await isolated.post(WORK).send(entry(PAIR)).expect(201)).body;
    expect((await isolated.put(`${WORK}/${workEntry.id}`).send({ hours: 1 }).expect(200)).body.workEntry)
      .toMatchObject({ ...STORED, hours: 1 });
    expect((await isolated.get(ACCURACY).expect(200)).body).toMatchObject({ count: 1, mae: 1.5 });
    expect(fetch).not.toHaveBeenCalled();
    expect(proxy).not.toHaveBeenCalled();
  });

  test('QE10: COD-11 example maps through COD-12 unchanged, and unavailable ML does not affect CRUD or accuracy', async () => {
    const { validateUpstreamPrediction } = require('../../routes/predictions');
    const { predictedHours, modelVersion } = validateUpstreamPrediction(servingExample);
    const offline = jest.fn().mockRejectedValue(new Error('ML unavailable'));
    const isolated = fixture(backendServer, A, { predictions: { fetchImpl: offline } });
    const cast = { predicted_hours: predictedHours, prediction_model_version: modelVersion };
    const { workEntry } = (await isolated.post(WORK).send(entry({
      predictedHours, predictionModelVersion: modelVersion
    })).expect(201)).body;
    expect(workEntry).toMatchObject(cast);
    const updated = await isolated.put(`${WORK}/${workEntry.id}`).send({ hours: predictedHours }).expect(200);
    expect(updated.body.workEntry).toMatchObject(cast);
    await isolated.get(ACCURACY).query({ modelVersion }).expect(200).expect(({ body }) => {
      expect(body).toMatchObject({ count: 1, mae: 0, modelVersion });
    });
    expect(offline).not.toHaveBeenCalled();
  });
});
