const request = require('supertest');
const { app } = require('../server');
const { getDatabase } = require('../database/init');
const { issueToken } = require('../middleware/auth');

jest.mock('../database/init');

test('exports default metrics and records duration by method, route template and status', async () => {
  const api = request(app);
  const token = issueToken('owner@example.com');
  getDatabase.mockReturnValue({ queryOne: (sql, params, done) => done(null, null) });
  await api.get('/api/clients/12345').auth(token, { type: 'bearer' }).expect(404);
  await api.get('/api/clients/67890').auth(token, { type: 'bearer' }).expect(404);
  await api.post('/api/clients').auth(token, { type: 'bearer' }).send({}).expect(400);
  await api.get('/unknown-resource').expect(404);

  const metrics = await api.get('/metrics').expect('Content-Type', /text\/plain/).expect(200);
  expect(metrics.text).toMatch(/^process_cpu_seconds_total /m);
  expect(metrics.text).toMatch(/^# TYPE http_request_duration_seconds histogram$/m);
  expect(metrics.text).toContain('http_request_duration_seconds_count{method="GET",route="/api/clients/:id",status="404"} 2');
  expect(metrics.text).toContain('http_request_duration_seconds_count{method="POST",route="/api/clients/",status="400"} 1');
  expect(metrics.text).toContain('http_request_duration_seconds_count{method="GET",route="unmatched",status="404"} 1');
  expect(metrics.text).not.toMatch(/12345|67890|unknown-resource/);
});

test('exposes metrics without authentication even when the same IP is rate limited', async () => {
  const api = request(app);
  for (let i = 0; i < 101; i++) {
    const response = await api.get('/api/auth/me');
    if (response.status === 429) {
      await api.get('/metrics').expect(200);
      return;
    }
  }
  throw new Error('API did not apply its usual rate limit');
});
