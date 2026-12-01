const fs = require('fs');
const http = require('http');
const path = require('path');
const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');

const {
  createPredictionsHandler,
  ROUTE_LABEL,
  MAX_BODY_BYTES
} = require('../../routes/predictions');
const normalServer = require('../../server');
const { getDatabase } = require('../../database/init');

const CONTRACT_DIR = path.resolve(__dirname, '../../../../ml/serving/contract');
const OPENAPI_SPEC = JSON.parse(fs.readFileSync(path.join(CONTRACT_DIR, 'openapi.json'), 'utf8'));

const VALID_JWT_SECRET = 'synthetic-test-jwt-secret-at-least-32-bytes-long!';
const DEFAULT_ENV = {
  ML_PREDICTIONS_ENABLED: 'true',
  ML_PREDICTIONS_SYNTHETIC_ALLOWLIST: 'alice@synthetic.local, bob@synthetic.local',
  ML_SERVICE_URL: 'http://ml-serving:8000',
  ML_SERVICE_JWT_SECRET: VALID_JWT_SECRET,
  ML_SERVICE_TIMEOUT_MS: '1500',
  ML_PREDICTION_RATE_LIMIT_IP: '120',
  ML_PREDICTION_RATE_LIMIT_USER: '60',
  ML_PREDICTION_RATE_LIMIT_WINDOW_MS: '60000'
};

function readContractExample(filename) {
  return JSON.parse(fs.readFileSync(path.join(CONTRACT_DIR, filename), 'utf8'));
}

function makeMockResponse(status, body, headers = {}) {
  const headerMap = new Map();
  for (const [key, value] of Object.entries(headers)) {
    headerMap.set(key.toLowerCase(), value);
  }
  const textBody = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    status,
    headers: {
      get: (name) => headerMap.get(String(name).toLowerCase()) ?? null
    },
    text: async () => textBody,
    body: {
      cancel: async () => {}
    }
  };
}

function validateAgainstOpenApiPredictRequest(payload) {
  const schema = OPENAPI_SPEC.components.schemas.PredictRequest;
  expect(schema.additionalProperties).toBe(false);
  expect(payload).not.toBeNull();
  expect(typeof payload).toBe('object');
  expect(Array.isArray(payload)).toBe(false);

  const allowedKeys = Object.keys(schema.properties);
  for (const key of Object.keys(payload)) {
    expect(allowedKeys).toContain(key);
  }
  for (const reqKey of schema.required) {
    expect(Object.prototype.hasOwnProperty.call(payload, reqKey)).toBe(true);
  }

  expect(typeof payload.description).toBe('string');
  expect(payload.description.length).toBeGreaterThanOrEqual(schema.properties.description.minLength);
  expect(payload.description.length).toBeLessThanOrEqual(schema.properties.description.maxLength);

  if (payload.client_id !== undefined && payload.client_id !== null) {
    expect(Number.isInteger(payload.client_id)).toBe(true);
    expect(payload.client_id).toBeGreaterThan(0);
  }
  if (payload.date !== undefined && payload.date !== null) {
    expect(typeof payload.date).toBe('string');
    expect(payload.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  }
}

function validateAgainstOpenApiErrorSchema(status, body) {
  const responseSpec = OPENAPI_SPEC.paths['/predict'].post.responses[String(status)];
  expect(responseSpec).toBeDefined();
  const ref = responseSpec.content['application/json'].schema.$ref;
  const schemaName = ref.split('/').pop();
  const schema = OPENAPI_SPEC.components.schemas[schemaName];

  for (const reqKey of schema.required) {
    expect(Object.prototype.hasOwnProperty.call(body, reqKey)).toBe(true);
  }
  if (schema.properties.error.const) {
    expect(body.error).toBe(schema.properties.error.const);
  }
  if (schema.properties.code && schema.properties.code.enum) {
    expect(schema.properties.code.enum).toContain(body.code);
  }
}

function createHarness(overrides = {}) {
  const logs = [];
  const mockDb = {
    get: jest.fn((query, params, cb) => cb(null, { id: params[0] })),
    all: jest.fn(),
    run: jest.fn()
  };
  let currentNow = overrides.initialNow ?? Date.parse('2026-12-01T10:00:00.000Z');
  const env = { ...DEFAULT_ENV, ...(overrides.env || {}) };
  const fetchImpl = overrides.fetchImpl || jest.fn(async () => makeMockResponse(
    200,
    readContractExample('predict_response.example.json'),
    { 'x-request-id': '00000000-0000-4000-8000-000000000001' }
  ));

  const handler = createPredictionsHandler({
    env,
    getDb: () => overrides.db || mockDb,
    fetchImpl,
    clock: () => currentNow,
    logger: (event) => logs.push(event),
    identityVerifier: 'identityVerifier' in overrides
      ? overrides.identityVerifier
      : (req) => {
          req.userEmail = 'alice@synthetic.local';
        }
  });

  const app = express();
  app.all('/api/predictions/duration', handler);

  return {
    app,
    handler,
    logs,
    mockDb: overrides.db || mockDb,
    fetchImpl,
    env,
    advanceTime: (ms) => {
      currentNow += ms;
    }
  };
}

function loadDockerOverrideServer() {
  const dockerServerPath = path.resolve(__dirname, '../../../../docker/overrides/server.js');
  const backendSrcDir = path.resolve(__dirname, '../..');
  const source = fs.readFileSync(dockerServerPath, 'utf8');
  const mod = { exports: {} };
  const customRequire = (requestPath) => {
    if (requestPath.startsWith('./') || requestPath.startsWith('../')) {
      return require(path.resolve(backendSrcDir, requestPath));
    }
    return require(requestPath);
  };
  const wrapper = new Function('require', 'module', 'exports', '__filename', '__dirname', source);
  wrapper(customRequire, mod, mod.exports, path.join(backendSrcDir, 'server.js'), backendSrcDir);
  return mod.exports;
}

describe('POST /api/predictions/duration (COD-12 QE01-QE12)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('QE01 — Valid contract, JWT minting, field mapping, header isolation', () => {
    test('returns exact six camelCase fields, validates outbound OpenAPI request and JWT claims, and strips browser headers', async () => {
      let capturedUrl;
      let capturedInit;
      const upstreamExample = readContractExample('predict_response.example.json');
      const harness = createHarness({
        fetchImpl: jest.fn(async (url, init) => {
          capturedUrl = url;
          capturedInit = init;
          return makeMockResponse(200, upstreamExample);
        })
      });

      const res = await request(harness.app)
        .post('/api/predictions/duration')
        .set('Content-Type', 'application/json; charset=utf-8')
        .set('x-user-email', 'spoofed@evil.example')
        .set('Authorization', 'Bearer browser-secret-token')
        .set('Cookie', 'session=browser-cookie')
        .set('X-Custom-Header', 'should-not-forward')
        .send({
          description: 'Fix login bug on the reports page',
          clientId: 5,
          date: '2026-12-01'
        });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        predictedHours: 1.5,
        lowerHours: 0.5,
        upperHours: 3.0,
        intervalLevel: 0.9,
        confidence: null,
        modelVersion: 'cod10-01f21ac1f5b4'
      });
      expect(Object.keys(res.body).sort()).toEqual([
        'confidence',
        'intervalLevel',
        'lowerHours',
        'modelVersion',
        'predictedHours',
        'upperHours'
      ]);

      expect(capturedUrl).toBe('http://ml-serving:8000/predict');
      expect(capturedInit.method).toBe('POST');
      expect(capturedInit.redirect).toBe('manual');

      const outboundBody = JSON.parse(capturedInit.body);
      validateAgainstOpenApiPredictRequest(outboundBody);
      expect(outboundBody).toEqual({
        description: 'Fix login bug on the reports page',
        client_id: 5,
        date: '2026-12-01'
      });

      // Verify browser headers are NOT forwarded
      const headerKeys = Object.keys(capturedInit.headers).map((k) => k.toLowerCase()).sort();
      expect(headerKeys).toEqual(['accept', 'authorization', 'content-type']);
      expect(capturedInit.headers.authorization).toMatch(/^Bearer /);
      expect(capturedInit.headers.authorization).not.toContain('browser-secret-token');

      // Verify JWT signature, algorithm, claims, TTL <= 60s, and matching cid
      const token = capturedInit.headers.authorization.slice('Bearer '.length);
      const decodedHeader = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8'));
      expect(decodedHeader.alg).toBe('HS256');
      const verified = jwt.verify(token, VALID_JWT_SECRET, {
        algorithms: ['HS256'],
        audience: 'timesheet-ml',
        issuer: 'timesheet-backend',
        clockTimestamp: Math.floor(Date.parse('2026-12-01T10:00:00.000Z') / 1000)
      });
      expect(verified.sub).toBe('alice@synthetic.local');
      expect(verified.cid).toBe(5);
      expect(verified.exp - verified.iat).toBeGreaterThan(0);
      expect(verified.exp - verified.iat).toBeLessThanOrEqual(60);
    });

    test('varies clientId and date presence accurately without extra fields', async () => {
      const capturedBodies = [];
      const capturedTokens = [];
      const harness = createHarness({
        fetchImpl: jest.fn(async (_url, init) => {
          capturedBodies.push(JSON.parse(init.body));
          capturedTokens.push(init.headers.authorization.slice('Bearer '.length));
          return makeMockResponse(200, readContractExample('predict_response.example.json'));
        })
      });

      // Description only
      let res = await request(harness.app)
        .post('/api/predictions/duration')
        .send({ description: 'Review PR' });
      expect(res.status).toBe(200);
      expect(capturedBodies[0]).toEqual({ description: 'Review PR' });
      expect(jwt.decode(capturedTokens[0]).cid).toBeUndefined();

      // Client only, date null
      res = await request(harness.app)
        .post('/api/predictions/duration')
        .send({ description: 'Review PR', clientId: 7, date: null });
      expect(res.status).toBe(200);
      expect(capturedBodies[1]).toEqual({ description: 'Review PR', client_id: 7 });
      expect(jwt.decode(capturedTokens[1]).cid).toBe(7);

      // Date only, clientId null
      res = await request(harness.app)
        .post('/api/predictions/duration')
        .send({ description: 'Review PR', clientId: null, date: '2026-12-01' });
      expect(res.status).toBe(200);
      expect(capturedBodies[2]).toEqual({ description: 'Review PR', date: '2026-12-01' });
      expect(jwt.decode(capturedTokens[2]).cid).toBeUndefined();

      for (const body of capturedBodies) {
        validateAgainstOpenApiPredictRequest(body);
      }
    });
  });

  describe('QE02 — Input validation, content-type, query string, methods, and 16 KiB limits', () => {
    test('rejects query strings, non-objects, malformed JSON, bad descriptions, illegal clientIds, and extra/leakage keys with 400 and zero ML calls', async () => {
      const harness = createHarness();

      // Query strings
      for (const qs of ['?foo=bar', '?', '?email=alice@synthetic.local']) {
        const res = await request(harness.app)
          .post(`/api/predictions/duration${qs}`)
          .send({ description: 'Valid task' });
        expect(res.status).toBe(400);
        expect(Object.keys(res.body)).toEqual(['error']);
      }

      // Raw invalid JSON and non-object JSON
      for (const raw of ['[]', '"scalar"', '123', 'true', 'null', '{malformed', '']) {
        const res = await request(harness.app)
          .post('/api/predictions/duration')
          .set('Content-Type', 'application/json')
          .send(raw);
        expect(res.status).toBe(400);
        expect(Object.keys(res.body)).toEqual(['error']);
      }

      // Invalid Joi payloads
      const badPayloads = [
        {},
        { description: '' },
        { description: '    ' },
        { description: 123 },
        { description: true },
        { description: null },
        { description: 'a'.repeat(1001) },
        { description: 'Valid', clientId: 0 },
        { description: 'Valid', clientId: -3 },
        { description: 'Valid', clientId: 1.5 },
        { description: 'Valid', clientId: '5' },
        { description: 'Valid', clientId: true },
        { description: 'Valid', clientId: Number.MAX_SAFE_INTEGER + 1 },
        { description: 'Valid', userEmail: 'alice@synthetic.local' },
        { description: 'Valid', user_email: 'alice@synthetic.local' },
        { description: 'Valid', hours: 4.5 },
        { description: 'Valid', features: [1, 2, 3] },
        { description: 'Valid', history: [] },
        { description: 'Valid', client_id: 5 },
        { description: 'Valid', unknownKey: 'nope' }
      ];

      for (const payload of badPayloads) {
        const res = await request(harness.app)
          .post('/api/predictions/duration')
          .send(payload);
        expect(res.status).toBe(400);
        expect(Object.keys(res.body)).toEqual(['error']);
      }

      expect(harness.fetchImpl).not.toHaveBeenCalled();
    });

    test('accepts 1-char and 1000-char descriptions after trimming, including padded 1000-char, and forwards trimmed value', async () => {
      const sentDescriptions = [];
      const harness = createHarness({
        fetchImpl: jest.fn(async (_url, init) => {
          sentDescriptions.push(JSON.parse(init.body).description);
          return makeMockResponse(200, readContractExample('predict_response.example.json'));
        })
      });

      const res1 = await request(harness.app)
        .post('/api/predictions/duration')
        .send({ description: '  x  ' });
      expect(res1.status).toBe(200);

      const thousandChars = 'a'.repeat(1000);
      const res1000 = await request(harness.app)
        .post('/api/predictions/duration')
        .send({ description: `   ${thousandChars}   ` });
      expect(res1000.status).toBe(200);

      expect(sentDescriptions).toEqual(['x', thousandChars]);
    });

    test('rejects non-JSON content types with 415 and non-POST methods with 405 Allow: POST', async () => {
      const harness = createHarness();

      for (const ct of [
        'text/plain',
        'application/x-www-form-urlencoded',
        'application/problem+json',
        'application/json; boundary=foo'
      ]) {
        const res = await request(harness.app)
          .post('/api/predictions/duration')
          .set('Content-Type', ct)
          .send('{"description":"Test"}');
        expect(res.status).toBe(415);
        expect(Object.keys(res.body)).toEqual(['error']);
      }

      for (const method of ['get', 'put', 'patch', 'delete']) {
        const res = await request(harness.app)[method]('/api/predictions/duration');
        expect(res.status).toBe(405);
        expect(res.headers.allow).toBe('POST');
        expect(Object.keys(res.body)).toEqual(['error']);
      }

      expect(harness.fetchImpl).not.toHaveBeenCalled();
    });

    test('rejects declared-size and chunked >16 KiB payloads without Content-Length with 413 and zero ML calls', async () => {
      const harness = createHarness();
      const oversized = JSON.stringify({ description: 'x'.repeat(MAX_BODY_BYTES + 100) });

      // Declared Content-Length > 16 KiB
      const resDeclared = await request(harness.app)
        .post('/api/predictions/duration')
        .set('Content-Type', 'application/json')
        .send(oversized);
      expect(resDeclared.status).toBe(413);
      expect(Object.keys(resDeclared.body)).toEqual(['error']);

      // Chunked transfer encoding without Content-Length > 16 KiB
      const server = await new Promise((resolve) => {
        const srv = harness.app.listen(0, '127.0.0.1', () => resolve(srv));
      });
      try {
        const { port } = server.address();
        const chunkedResult = await new Promise((resolve, reject) => {
          const req = http.request(
            {
              host: '127.0.0.1',
              port,
              path: '/api/predictions/duration',
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Transfer-Encoding': 'chunked'
              }
            },
            (res) => {
              let data = '';
              res.on('data', (chunk) => {
                data += chunk;
              });
              res.on('end', () => {
                resolve({ status: res.statusCode, body: JSON.parse(data) });
              });
            }
          );
          req.on('error', reject);
          req.write('{"description":"');
          for (let i = 0; i < 20; i += 1) {
            req.write('z'.repeat(1024));
          }
          req.write('"}');
          req.end();
        });

        expect(chunkedResult.status).toBe(413);
        expect(Object.keys(chunkedResult.body)).toEqual(['error']);
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }

      expect(harness.fetchImpl).not.toHaveBeenCalled();
    });
  });

  describe('QE03 — Verified identity and synthetic allowlist', () => {
    test('rejects missing, invalid, duplicate, conflicting, throwing, and header-only identity with 401', async () => {
      const verifierCases = [
        undefined, // header-only, no verifier
        () => {}, // missing
        (req) => { req.userEmail = 'not-an-email'; },
        (req) => { req.userEmail = ['alice@synthetic.local', 'bob@synthetic.local']; },
        () => ({ emails: ['alice@synthetic.local', 'bob@synthetic.local'] }),
        (req) => {
          req.userEmail = 'alice@synthetic.local';
          return 'bob@synthetic.local'; // conflicting
        },
        () => {
          throw new Error('verifier boom');
        }
      ];

      for (const verifier of verifierCases) {
        const harness = createHarness({ identityVerifier: verifier });
        const res = await request(harness.app)
          .post('/api/predictions/duration')
          .set('x-user-email', 'alice@synthetic.local')
          .send({ description: 'Valid task', clientId: 5 });

        expect(res.status).toBe(401);
        expect(res.body).toEqual({ error: 'Unauthorized' });
        expect(harness.mockDb.get).not.toHaveBeenCalled();
        expect(harness.fetchImpl).not.toHaveBeenCalled();
      }
    });

    test('rejects valid non-allowlisted identity with 403 before body parsing, client lookup, or ML call', async () => {
      const harness = createHarness({
        identityVerifier: (req) => {
          req.userEmail = 'outsider@company.example';
        }
      });

      const res = await request(harness.app)
        .post('/api/predictions/duration')
        .set('Content-Type', 'text/plain')
        .send('not-even-json');

      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: 'Forbidden' });
      expect(harness.mockDb.get).not.toHaveBeenCalled();
      expect(harness.fetchImpl).not.toHaveBeenCalled();
    });
  });

  describe('QE04 — Tenant isolation and client ownership', () => {
    test('returns distinguishable predictions for tenants A and B on identical input', async () => {
      const tenantModels = {
        'alice@synthetic.local': {
          predicted_hours: 1.5,
          lower: 0.75,
          upper: 2.5,
          interval_level: 0.9,
          confidence: null,
          model_version: 'cod10-01f21ac1f5b4'
        },
        'bob@synthetic.local': {
          predicted_hours: 4.0,
          lower: 2.25,
          upper: 6.0,
          interval_level: 0.9,
          confidence: null,
          model_version: 'cod10-01f21ac1f5b4'
        }
      };

      let activeTenant = 'alice@synthetic.local';
      const harness = createHarness({
        identityVerifier: (req) => {
          req.userEmail = activeTenant;
        },
        fetchImpl: jest.fn(async (_url, init) => {
          const token = init.headers.authorization.slice('Bearer '.length);
          const claims = jwt.verify(token, VALID_JWT_SECRET, {
            algorithms: ['HS256'],
            audience: 'timesheet-ml',
            issuer: 'timesheet-backend',
            clockTimestamp: Math.floor(Date.parse('2026-12-01T10:00:00.000Z') / 1000)
          });
          return makeMockResponse(200, tenantModels[claims.sub]);
        })
      });

      const payload = { description: 'Quarterly reconciliation report', date: '2026-12-01' };

      activeTenant = 'alice@synthetic.local';
      const resA = await request(harness.app).post('/api/predictions/duration').send(payload);

      activeTenant = 'bob@synthetic.local';
      const resB = await request(harness.app).post('/api/predictions/duration').send(payload);

      expect(resA.status).toBe(200);
      expect(resB.status).toBe(200);
      expect(resA.body.predictedHours).toBe(1.5);
      expect(resB.body.predictedHours).toBe(4.0);
    });

    test('returns identical 404 for foreign and nonexistent clients with bound SQL query and zero ML calls', async () => {
      const ownedClients = new Set(['bob@synthetic.local:20']);
      const mockDb = {
        get: jest.fn((sql, params, cb) => {
          const [clientId, userEmail] = params;
          if (ownedClients.has(`${userEmail}:${clientId}`)) {
            cb(null, { id: clientId });
          } else {
            cb(null, undefined);
          }
        }),
        all: jest.fn(),
        run: jest.fn()
      };

      const harness = createHarness({ db: mockDb });

      // Client 20 belongs to Bob (foreign to Alice)
      const resForeign = await request(harness.app)
        .post('/api/predictions/duration')
        .send({ description: 'Task', clientId: 20 });

      // Client 999 does not exist
      const resMissing = await request(harness.app)
        .post('/api/predictions/duration')
        .send({ description: 'Task', clientId: 999 });

      expect(resForeign.status).toBe(404);
      expect(resMissing.status).toBe(404);
      expect(resForeign.body).toEqual({ error: 'Client not found' });
      expect(resMissing.body).toEqual(resForeign.body);
      expect(harness.fetchImpl).not.toHaveBeenCalled();

      expect(mockDb.get).toHaveBeenNthCalledWith(
        1,
        'SELECT id FROM clients WHERE id = ? AND user_email = ?',
        [20, 'alice@synthetic.local'],
        expect.any(Function)
      );
      expect(mockDb.get).toHaveBeenNthCalledWith(
        2,
        'SELECT id FROM clients WHERE id = ? AND user_email = ?',
        [999, 'alice@synthetic.local'],
        expect.any(Function)
      );
    });

    test('skips DB lookup and omits client_id and cid when clientId is null or absent', async () => {
      const captured = [];
      const harness = createHarness({
        fetchImpl: jest.fn(async (_url, init) => {
          captured.push({
            body: JSON.parse(init.body),
            claims: jwt.decode(init.headers.authorization.slice('Bearer '.length))
          });
          return makeMockResponse(200, readContractExample('predict_response.example.json'));
        })
      });

      const resAbsent = await request(harness.app)
        .post('/api/predictions/duration')
        .send({ description: 'No client' });
      const resNull = await request(harness.app)
        .post('/api/predictions/duration')
        .send({ description: 'Null client', clientId: null });

      expect(resAbsent.status).toBe(200);
      expect(resNull.status).toBe(200);
      expect(harness.mockDb.get).not.toHaveBeenCalled();
      expect(captured[0].body.client_id).toBeUndefined();
      expect(captured[0].claims.cid).toBeUndefined();
      expect(captured[1].body.client_id).toBeUndefined();
      expect(captured[1].claims.cid).toBeUndefined();
    });
  });

  describe('QE05 — Calendar dates', () => {
    test('passes leap day and boundary dates byte-for-byte, omits null/absent date, and rejects invalid/timestamp/offset dates', async () => {
      const sentBodies = [];
      const harness = createHarness({
        fetchImpl: jest.fn(async (_url, init) => {
          sentBodies.push(JSON.parse(init.body));
          return makeMockResponse(200, readContractExample('predict_response.example.json'));
        })
      });

      for (const validDate of ['2024-02-29', '2026-01-01', '2026-12-31']) {
        const res = await request(harness.app)
          .post('/api/predictions/duration')
          .send({ description: 'Date test', date: validDate });
        expect(res.status).toBe(200);
      }
      expect(sentBodies.map((b) => b.date)).toEqual(['2024-02-29', '2026-01-01', '2026-12-31']);

      // Null and omitted date -> no private date field
      await request(harness.app)
        .post('/api/predictions/duration')
        .send({ description: 'Date null', date: null });
      await request(harness.app)
        .post('/api/predictions/duration')
        .send({ description: 'Date absent' });
      expect(Object.prototype.hasOwnProperty.call(sentBodies[3], 'date')).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(sentBodies[4], 'date')).toBe(false);

      // Invalid dates -> 400
      const invalidDates = [
        '2026-02-29',
        '2026-02-30',
        '2026-04-31',
        '2026-13-01',
        '2026-00-10',
        '2026-1-5',
        '12/01/2026',
        '2026-12-01T00:00:00Z',
        '2026-12-01T12:00:00+05:30',
        '2026-12-01+05:30',
        ' 2026-12-01 ',
        20261201
      ];
      for (const badDate of invalidDates) {
        const res = await request(harness.app)
          .post('/api/predictions/duration')
          .send({ description: 'Bad date', date: badDate });
        expect(res.status).toBe(400);
        expect(Object.keys(res.body)).toEqual(['error']);
      }
    });
  });

  describe('QE06 — Upstream 200 shape, bounds, units, and interval validation', () => {
    test('accepts 0.25h/24h and full-range bounds unchanged', async () => {
      const validCases = [
        { predicted_hours: 0.25, lower: 0.25, upper: 24, interval_level: 0.9, confidence: null, model_version: 'v-min' },
        { predicted_hours: 24, lower: 0.25, upper: 24, interval_level: 0.9, confidence: null, model_version: 'v-max' }
      ];

      for (const upstream of validCases) {
        const harness = createHarness({
          fetchImpl: jest.fn(async () => makeMockResponse(200, upstream))
        });
        const res = await request(harness.app)
          .post('/api/predictions/duration')
          .send({ description: 'Bounds check' });
        expect(res.status).toBe(200);
        expect(res.body).toEqual({
          predictedHours: upstream.predicted_hours,
          lowerHours: upstream.lower,
          upperHours: upstream.upper,
          intervalLevel: 0.9,
          confidence: null,
          modelVersion: upstream.model_version
        });
      }
    });

    test('rejects malformed or out-of-contract upstream 200 bodies with sanitized 503', async () => {
      const base = readContractExample('predict_response.example.json');
      const invalidBodies = [
        { ...base, extra: 1 },
        (() => { const copy = { ...base }; delete copy.confidence; return copy; })(),
        { ...base, predicted_hours: 0 },
        { ...base, predicted_hours: 24.25 },
        { ...base, predicted_hours: 1.1 },
        { ...base, predicted_hours: '1.5' },
        { ...base, lower: 2.0, predicted_hours: 1.5, upper: 3.0 },
        { ...base, lower: 0.5, predicted_hours: 3.5, upper: 3.0 },
        { ...base, interval_level: 90 },
        { ...base, interval_level: 0.95 },
        { ...base, confidence: 0.9 },
        { ...base, confidence: '' },
        { ...base, model_version: '' },
        { ...base, model_version: '   ' },
        { ...base, model_version: 123 },
        [],
        null
      ];

      for (const badBody of invalidBodies) {
        const harness = createHarness({
          fetchImpl: jest.fn(async () => makeMockResponse(200, badBody))
        });
        const res = await request(harness.app)
          .post('/api/predictions/duration')
          .send({ description: 'Bad upstream' });
        expect(res.status).toBe(503);
        expect(res.body).toEqual({ error: 'Prediction unavailable' });
      }
    });
  });

  describe('QE07 — COD-11 error examples, redirects, transport failures, and deadline abort', () => {
    test('maps every COD-11 error_*.example.json accurately against OpenAPI contract', async () => {
      const errorMappings = [
        { file: 'error_400.example.json', upstreamStatus: 400, expectedStatus: 503, expectedBody: { error: 'Prediction unavailable' } },
        { file: 'error_401.example.json', upstreamStatus: 401, expectedStatus: 503, expectedBody: { error: 'Prediction unavailable' } },
        { file: 'error_403.example.json', upstreamStatus: 403, expectedStatus: 503, expectedBody: { error: 'Prediction unavailable' } },
        { file: 'error_503.example.json', upstreamStatus: 503, expectedStatus: 503, expectedBody: { error: 'Prediction unavailable' } },
        { file: 'error_503_tenant_model_unavailable.example.json', upstreamStatus: 503, expectedStatus: 503, expectedBody: { error: 'Prediction unavailable' } },
        { file: 'error_503_timeout.example.json', upstreamStatus: 503, expectedStatus: 503, expectedBody: { error: 'Prediction unavailable' } },
        { file: 'error_429.example.json', upstreamStatus: 429, headers: { 'retry-after': '12' }, expectedStatus: 429, expectedBody: { error: 'Rate limit exceeded' } }
      ];

      for (const item of errorMappings) {
        const exampleBody = readContractExample(item.file);
        validateAgainstOpenApiErrorSchema(item.upstreamStatus, exampleBody);

        const harness = createHarness({
          fetchImpl: jest.fn(async () => makeMockResponse(item.upstreamStatus, exampleBody, item.headers || {}))
        });
        const res = await request(harness.app)
          .post('/api/predictions/duration')
          .send({ description: 'Contract error test' });

        expect(res.status).toBe(item.expectedStatus);
        expect(res.body).toEqual(item.expectedBody);
        expect(harness.fetchImpl).toHaveBeenCalledTimes(1);
        if (item.expectedStatus === 429) {
          expect(res.headers['retry-after']).toBe('12');
        }
      }
    });

    test('maps 404, 302 redirect, unexpected status, non-JSON 200, network loss, and hanging connection/body to sanitized 503 with single attempt', async () => {
      // 404, 302, 204, 502, non-JSON 200
      const stubResponses = [
        makeMockResponse(404, { error: 'Not found' }),
        makeMockResponse(302, '', { location: 'http://evil.example/steal' }),
        makeMockResponse(204, ''),
        makeMockResponse(502, 'Bad Gateway'),
        makeMockResponse(200, 'not-json-at-all')
      ];

      for (const stub of stubResponses) {
        const harness = createHarness({
          fetchImpl: jest.fn(async () => stub)
        });
        const res = await request(harness.app)
          .post('/api/predictions/duration')
          .send({ description: 'Stub error' });
        expect(res.status).toBe(503);
        expect(res.body).toEqual({ error: 'Prediction unavailable' });
        expect(harness.fetchImpl).toHaveBeenCalledTimes(1);
      }

      // Network loss
      const netHarness = createHarness({
        fetchImpl: jest.fn(async () => {
          throw new Error('ECONNREFUSED upstream secret');
        })
      });
      const resNet = await request(netHarness.app)
        .post('/api/predictions/duration')
        .send({ description: 'Network down' });
      expect(resNet.status).toBe(503);
      expect(resNet.body).toEqual({ error: 'Prediction unavailable' });
      expect(netHarness.fetchImpl).toHaveBeenCalledTimes(1);

      // Hanging connection aborted by deadline
      let abortedConnect = false;
      const timeoutConnectHarness = createHarness({
        env: { ML_SERVICE_TIMEOUT_MS: '40' },
        fetchImpl: jest.fn((_url, init) => new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            abortedConnect = true;
            reject(new Error('Aborted'));
          });
        }))
      });
      const resTimeoutConnect = await request(timeoutConnectHarness.app)
        .post('/api/predictions/duration')
        .send({ description: 'Slow connect' });
      expect(resTimeoutConnect.status).toBe(503);
      expect(resTimeoutConnect.body).toEqual({ error: 'Prediction unavailable' });
      expect(abortedConnect).toBe(true);
      expect(timeoutConnectHarness.fetchImpl).toHaveBeenCalledTimes(1);

      // Hanging response body read aborted by deadline
      let abortedBody = false;
      const timeoutBodyHarness = createHarness({
        env: { ML_SERVICE_TIMEOUT_MS: '40' },
        fetchImpl: jest.fn(async (_url, init) => ({
          status: 200,
          headers: { get: () => null },
          text: () => new Promise((_resolve, reject) => {
            init.signal.addEventListener('abort', () => {
              abortedBody = true;
              reject(new Error('Aborted during body read'));
            });
          })
        }))
      });
      const resTimeoutBody = await request(timeoutBodyHarness.app)
        .post('/api/predictions/duration')
        .send({ description: 'Slow body' });
      expect(resTimeoutBody.status).toBe(503);
      expect(resTimeoutBody.body).toEqual({ error: 'Prediction unavailable' });
      expect(abortedBody).toBe(true);
      expect(timeoutBodyHarness.fetchImpl).toHaveBeenCalledTimes(1);
    });
  });

  describe('QE08 — Upstream 429 Retry-After and local IP/user fixed-window rate limits', () => {
    test('retains valid upstream Retry-After: 7 and maps invalid Retry-After values to 503', async () => {
      const okHarness = createHarness({
        fetchImpl: jest.fn(async () => makeMockResponse(429, { error: 'Too many requests' }, { 'retry-after': '7' }))
      });
      const okRes = await request(okHarness.app)
        .post('/api/predictions/duration')
        .send({ description: 'Rate limited upstream' });
      expect(okRes.status).toBe(429);
      expect(okRes.body).toEqual({ error: 'Rate limit exceeded' });
      expect(okRes.headers['retry-after']).toBe('7');

      const badHeaders = [
        {},
        { 'retry-after': '0' },
        { 'retry-after': '-5' },
        { 'retry-after': '1.5' },
        { 'retry-after': '5, 10' },
        { 'retry-after': 'Wed, 21 Oct 2026 07:28:00 GMT' },
        { 'retry-after': '999999999999999999999999' }
      ];
      for (const headers of badHeaders) {
        const harness = createHarness({
          fetchImpl: jest.fn(async () => makeMockResponse(429, { error: 'Too many requests' }, headers))
        });
        const res = await request(harness.app)
          .post('/api/predictions/duration')
          .send({ description: 'Bad retry-after' });
        expect(res.status).toBe(503);
        expect(res.body).toEqual({ error: 'Prediction unavailable' });
      }
    });

    test('enforces local IP and user limits separately, ignores spoofed forwarding headers, isolates user buckets, and resets after window', async () => {
      // IP limit = 2, user limit = 10
      const ipHarness = createHarness({
        env: {
          ML_PREDICTION_RATE_LIMIT_IP: '2',
          ML_PREDICTION_RATE_LIMIT_USER: '10',
          ML_PREDICTION_RATE_LIMIT_WINDOW_MS: '10000'
        }
      });

      const r1 = await request(ipHarness.app)
        .post('/api/predictions/duration')
        .set('X-Forwarded-For', '1.1.1.1')
        .set('Forwarded', 'for=1.1.1.1')
        .send({ description: 'Req 1' });
      const r2 = await request(ipHarness.app)
        .post('/api/predictions/duration')
        .set('X-Forwarded-For', '2.2.2.2')
        .set('Forwarded', 'for=2.2.2.2')
        .send({ description: 'Req 2' });
      // Spoofed forwarding headers must NOT bypass IP limit
      const r3 = await request(ipHarness.app)
        .post('/api/predictions/duration')
        .set('X-Forwarded-For', '3.3.3.3')
        .set('Forwarded', 'for=3.3.3.3')
        .send({ description: 'Req 3' });

      expect(r1.status).toBe(200);
      expect(r2.status).toBe(200);
      expect(r3.status).toBe(429);
      expect(r3.body).toEqual({ error: 'Rate limit exceeded' });
      expect(Number(r3.headers['retry-after'])).toBeGreaterThanOrEqual(1);
      expect(Number(r3.headers['retry-after'])).toBeLessThanOrEqual(10);
      expect(ipHarness.fetchImpl).toHaveBeenCalledTimes(2);

      // Window reset restores access
      ipHarness.advanceTime(10001);
      const r4 = await request(ipHarness.app)
        .post('/api/predictions/duration')
        .send({ description: 'Req 4 after reset' });
      expect(r4.status).toBe(200);

      // User limit = 2, IP limit = 10 -> isolated per user
      let activeUser = 'alice@synthetic.local';
      const userHarness = createHarness({
        env: {
          ML_PREDICTION_RATE_LIMIT_IP: '10',
          ML_PREDICTION_RATE_LIMIT_USER: '2',
          ML_PREDICTION_RATE_LIMIT_WINDOW_MS: '10000'
        },
        identityVerifier: (req) => {
          req.userEmail = activeUser;
        }
      });

      expect((await request(userHarness.app).post('/api/predictions/duration').send({ description: 'A1' })).status).toBe(200);
      expect((await request(userHarness.app).post('/api/predictions/duration').send({ description: 'A2' })).status).toBe(200);
      const a3 = await request(userHarness.app).post('/api/predictions/duration').send({ description: 'A3' });
      expect(a3.status).toBe(429);
      expect(a3.body).toEqual({ error: 'Rate limit exceeded' });
      expect(Number(a3.headers['retry-after'])).toBeGreaterThanOrEqual(1);

      // Bob's bucket is unaffected by Alice hitting her user limit
      activeUser = 'bob@synthetic.local';
      const b1 = await request(userHarness.app).post('/api/predictions/duration').send({ description: 'B1' });
      expect(b1.status).toBe(200);
      expect(userHarness.fetchImpl).toHaveBeenCalledTimes(3);
    });
  });

  describe('QE09 — PII canary protection and allowlisted telemetry', () => {
    test('never leaks PII canaries, JWTs, IDs, predictions, or exception details in errors or logs', async () => {
      const canaries = [
        'CanaryAliceVance',
        'canary.person@example.org',
        '555-867-5309',
        '742EvergreenTerrace',
        'alice@synthetic.local',
        VALID_JWT_SECRET
      ];
      const canaryText = 'Call CanaryAliceVance at canary.person@example.org or 555-867-5309 re 742EvergreenTerrace';

      const consoleSpies = [
        jest.spyOn(console, 'log').mockImplementation(() => {}),
        jest.spyOn(console, 'info').mockImplementation(() => {}),
        jest.spyOn(console, 'warn').mockImplementation(() => {}),
        jest.spyOn(console, 'error').mockImplementation(() => {})
      ];

      // 1. Success, 2. Query string canary, 3. Parser error, 4. Joi error
      const okHarness = createHarness();
      const responses = [];
      responses.push(await request(okHarness.app).post('/api/predictions/duration').send({ description: canaryText, clientId: 987654321 }));
      responses.push(await request(okHarness.app).post(`/api/predictions/duration?q=${encodeURIComponent(canaryText)}`).send({ description: canaryText }));
      responses.push(await request(okHarness.app).post('/api/predictions/duration').set('Content-Type', 'application/json').send(`{"description":"${canaryText}`));
      responses.push(await request(okHarness.app).post('/api/predictions/duration').send({ description: canaryText, extra: canaryText }));

      // 5. Upstream error carrying canary
      const upstreamErrHarness = createHarness({
        fetchImpl: jest.fn(async () => makeMockResponse(503, { error: canaryText }))
      });
      responses.push(await request(upstreamErrHarness.app).post('/api/predictions/duration').send({ description: canaryText }));

      // 6. Unexpected DB exception carrying canary
      const crashDb = {
        get: jest.fn((_sql, _params, cb) => cb(new Error(`DB failure for ${canaryText}`))),
        all: jest.fn(),
        run: jest.fn()
      };
      const crashHarness = createHarness({ db: crashDb });
      responses.push(await request(crashHarness.app).post('/api/predictions/duration').send({ description: canaryText, clientId: 987654321 }));

      expect(responses.map((r) => r.status)).toEqual([200, 400, 400, 400, 503, 500]);

      // Check error response bodies never contain canaries
      for (const res of responses.slice(1)) {
        const serialized = JSON.stringify(res.body);
        for (const canary of canaries) {
          expect(serialized).not.toContain(canary);
        }
      }

      // Check all emitted telemetry events strictly match allowlisted keys and contain no canaries/predictions/JWTs
      const allLogs = [...okHarness.logs, ...upstreamErrHarness.logs, ...crashHarness.logs];
      expect(allLogs.length).toBe(6);
      for (const entry of allLogs) {
        expect(Object.keys(entry).sort()).toEqual([
          'latencyMs',
          'modelVersion',
          'requestId',
          'route',
          'status',
          'timestamp'
        ]);
        expect(entry.route).toBe(ROUTE_LABEL);
        expect(typeof entry.requestId).toBe('string');
        expect(entry.requestId).toMatch(/^[0-9a-f-]{36}$/i);
        const serialized = JSON.stringify(entry);
        for (const canary of canaries) {
          expect(serialized).not.toContain(canary);
        }
        expect(serialized).not.toContain('predictedHours');
        expect(serialized).not.toContain('eyJ');
        expect(serialized).not.toContain('987654321');
      }

      // No unexpected console output containing canaries
      for (const spy of consoleSpies) {
        for (const call of spy.mock.calls) {
          const text = call.map(String).join(' ');
          for (const canary of canaries) {
            expect(text).not.toContain(canary);
          }
        }
      }
    });
  });

  describe('QE10 — Feature gate and fail-closed configuration', () => {
    test('fails closed with 503 and zero DB/ML calls on disabled or invalid configuration', async () => {
      const badEnvOverrides = [
        { ML_PREDICTIONS_ENABLED: undefined },
        { ML_PREDICTIONS_ENABLED: 'false' },
        { ML_PREDICTIONS_ENABLED: '1' },
        { ML_PREDICTIONS_ENABLED: 'TRUE' },
        { ML_PREDICTIONS_SYNTHETIC_ALLOWLIST: undefined },
        { ML_PREDICTIONS_SYNTHETIC_ALLOWLIST: '' },
        { ML_PREDICTIONS_SYNTHETIC_ALLOWLIST: '   ' },
        { ML_PREDICTIONS_SYNTHETIC_ALLOWLIST: 'alice@synthetic.local,' },
        { ML_PREDICTIONS_SYNTHETIC_ALLOWLIST: 'not-an-email' },
        { ML_SERVICE_JWT_SECRET: undefined },
        { ML_SERVICE_JWT_SECRET: 'too-short-secret' },
        { ML_SERVICE_URL: undefined },
        { ML_SERVICE_URL: 'ftp://ml-serving:8000' },
        { ML_SERVICE_URL: 'http://user:pass@ml-serving:8000' },
        { ML_SERVICE_URL: 'http://@ml-serving:8000' },
        { ML_SERVICE_URL: 'http://ml-serving:8000/v1' },
        { ML_SERVICE_URL: 'http://ml-serving:8000/..' },
        { ML_SERVICE_URL: 'http://ml-serving:8000/.' },
        { ML_SERVICE_URL: 'http://ml-serving:8000/a/..' },
        { ML_SERVICE_URL: 'http://ml-serving:8000//' },
        { ML_SERVICE_URL: 'http://ml-serving:8000\\..' },
        { ML_SERVICE_URL: 'http://ml\t-serving:8000' },
        { ML_SERVICE_URL: 'ht\ntp://ml-serving:8000' },
        { ML_SERVICE_URL: 'http://ml-serving:8000\r\n' },
        { ML_SERVICE_URL: 'http://ml-serving:80\t00' },
        { ML_SERVICE_URL: 'http://ml-serving:8000\x00' },
        { ML_SERVICE_URL: 'http://ml serving:8000' },
        { ML_SERVICE_URL: ' http://ml-serving:8000' },
        { ML_SERVICE_URL: 'http://ml-serving:8000 ' },
        { ML_SERVICE_URL: 'http://ml-serving:' },
        { ML_SERVICE_URL: 'http://ml-serving:08000' },
        { ML_SERVICE_URL: 'http://0177.0.0.1:8000' },
        { ML_SERVICE_URL: 'http://0x7f000001:8000' },
        { ML_SERVICE_URL: 'http://2130706433:8000' },
        { ML_SERVICE_URL: 'http://127.1:8000' },
        { ML_SERVICE_URL: 'http://ml%2dserving:8000' },
        { ML_SERVICE_URL: 'http://münich.example:8000' },
        { ML_SERVICE_URL: 'http://ml-serving:8000?' },
        { ML_SERVICE_URL: 'http://ml-serving:8000#' },
        { ML_SERVICE_URL: 'http://ml-serving:8000?x=1' },
        { ML_SERVICE_URL: 'http://ml-serving:8000#frag' },
        { ML_SERVICE_TIMEOUT_MS: '0' },
        { ML_SERVICE_TIMEOUT_MS: '-10' },
        { ML_SERVICE_TIMEOUT_MS: '1.5' },
        { ML_SERVICE_TIMEOUT_MS: 'abc' },
        { ML_SERVICE_TIMEOUT_MS: '' },
        { ML_PREDICTION_RATE_LIMIT_IP: '0' },
        { ML_PREDICTION_RATE_LIMIT_USER: '-1' },
        { ML_PREDICTION_RATE_LIMIT_WINDOW_MS: 'nope' }
      ];

      for (const override of badEnvOverrides) {
        const harness = createHarness({ env: override });
        const res = await request(harness.app)
          .post('/api/predictions/duration')
          .send({ description: 'Config test', clientId: 1 });
        expect(res.status).toBe(503);
        expect(res.body).toEqual({ error: 'Prediction unavailable' });
        expect(harness.mockDb.get).not.toHaveBeenCalled();
        expect(harness.fetchImpl).not.toHaveBeenCalled();
      }
    });
  });

  describe('QE12 — Both server entry points (normal and Docker override), global limiter bypass, and work-entry regression', () => {
    const dockerServer = loadDockerOverrideServer();

    test.each([
      ['backend/src/server.js', normalServer],
      ['docker/overrides/server.js', dockerServer]
    ])('%s mounts predictions before global limiter, morgan, 10MB parser, and generic errorHandler', async (_label, serverModule) => {
      const morganSpy = jest.fn((_req, _res, next) => next());
      const errorHandlerSpy = jest.fn((_err, _req, res, _next) => {
        res.status(500).json({ error: 'Generic errorHandler invoked' });
      });
      const logs = [];
      const mockDb = {
        get: jest.fn((_sql, params, cb) => cb(null, { id: params[0] })),
        all: jest.fn((_sql, _params, cb) => cb(null, [])),
        run: jest.fn((_sql, _params, cb) => cb && cb(null))
      };
      const fetchImpl = jest.fn(async () => makeMockResponse(200, readContractExample('predict_response.example.json')));

      // 1. Disabled state
      const disabledApp = serverModule.createApp({
        globalRateLimitMax: 2,
        morganMiddleware: morganSpy,
        errorHandler: errorHandlerSpy,
        predictions: {
          env: { ...DEFAULT_ENV, ML_PREDICTIONS_ENABLED: 'false' },
          getDb: () => mockDb,
          fetchImpl,
          logger: (evt) => logs.push(evt)
        }
      });

      const disabledRes = await request(disabledApp)
        .post('/api/predictions/duration')
        .send({ description: 'Disabled check' });
      expect(disabledRes.status).toBe(503);
      expect(disabledRes.body).toEqual({ error: 'Prediction unavailable' });
      expect(morganSpy).not.toHaveBeenCalled();
      expect(errorHandlerSpy).not.toHaveBeenCalled();

      // 2. Enabled state: CORS preflight, 16 KiB limit, bypass legacy limiter while /health obeys legacy limiter
      const enabledApp = serverModule.createApp({
        globalRateLimitMax: 2,
        morganMiddleware: morganSpy,
        errorHandler: errorHandlerSpy,
        predictions: {
          env: { ...DEFAULT_ENV, ML_PREDICTION_RATE_LIMIT_IP: '10', ML_PREDICTION_RATE_LIMIT_USER: '10' },
          getDb: () => mockDb,
          fetchImpl,
          logger: (evt) => logs.push(evt),
          identityVerifier: (req) => {
            req.userEmail = 'alice@synthetic.local';
          }
        }
      });

      // CORS preflight succeeds (204)
      const preflight = await request(enabledApp)
        .options('/api/predictions/duration')
        .set('Origin', 'http://localhost:5173')
        .set('Access-Control-Request-Method', 'POST');
      expect(preflight.status).toBe(204);

      // >16 KiB rejected with 413 (route-local parser, not 10MB global parser)
      const tooLarge = await request(enabledApp)
        .post('/api/predictions/duration')
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ description: 'a'.repeat(MAX_BODY_BYTES + 10) }));
      expect(tooLarge.status).toBe(413);

      // 4 prediction requests succeed (bypassing globalRateLimitMax=2)
      for (let i = 0; i < 4; i += 1) {
        const predRes = await request(enabledApp)
          .post('/api/predictions/duration')
          .send({ description: `Bypass global limiter ${i}` });
        expect(predRes.status).toBe(200);
      }

      // Neither morgan nor generic errorHandler ran for any prediction request
      expect(morganSpy).not.toHaveBeenCalled();
      expect(errorHandlerSpy).not.toHaveBeenCalled();

      // Proxy performed zero DB writes (no persistence)
      expect(mockDb.run).not.toHaveBeenCalled();

      // Unrelated route (/health) still obeys legacy global limiter (max=2) and morgan
      expect((await request(enabledApp).get('/health')).status).toBe(200);
      expect((await request(enabledApp).get('/health')).status).toBe(200);
      expect((await request(enabledApp).get('/health')).status).toBe(429);
      expect(morganSpy).toHaveBeenCalled();
    });

    test('work-entry create and update still succeed when ML is disabled/down', async () => {
      const db = getDatabase();
      db.get.mockImplementation((sql, params, cb) => {
        if (sql.includes('FROM users')) {
          cb(null, { email: 'alice@synthetic.local' });
        } else if (sql.includes('FROM clients')) {
          cb(null, { id: 1, name: 'Acme' });
        } else if (sql.includes('FROM work_entries')) {
          cb(null, {
            id: 10,
            client_id: 1,
            client_name: 'Acme',
            hours: 2.5,
            description: 'Updated work',
            date: '2026-12-01'
          });
        } else {
          cb(null, null);
        }
      });
      db.run.mockImplementation((_sql, _params, cb) => {
        if (typeof cb === 'function') {
          cb.call({ lastID: 10, changes: 1 }, null);
        }
      });

      const app = normalServer.createApp({
        globalRateLimitMax: 50,
        morganMiddleware: (_req, _res, next) => next(),
        predictions: {
          env: { ...DEFAULT_ENV, ML_PREDICTIONS_ENABLED: 'false' }
        }
      });

      // Confirm predictions are unavailable
      const predRes = await request(app)
        .post('/api/predictions/duration')
        .send({ description: 'Check' });
      expect(predRes.status).toBe(503);

      // Work entry create still works
      const createRes = await request(app)
        .post('/api/work-entries')
        .set('x-user-email', 'alice@synthetic.local')
        .send({ clientId: 1, hours: 2.0, description: 'Initial work', date: '2026-12-01' });
      expect(createRes.status).toBe(201);

      // Work entry edit still works
      const updateRes = await request(app)
        .put('/api/work-entries/10')
        .set('x-user-email', 'alice@synthetic.local')
        .send({ hours: 2.5, description: 'Updated work' });
      expect(updateRes.status).toBe(200);
    });
  });
});
