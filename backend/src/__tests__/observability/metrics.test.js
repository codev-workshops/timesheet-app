const request = require('supertest');
const express = require('express');
const { httpMetrics, metricsHandler, METRICS_PATH } = require('../../middleware/metrics');
const { recordRouteBase } = require('../../middleware/routeBase');
const { register } = require('../../observability/metrics');

function buildApp() {
  const app = express();
  app.use(httpMetrics);
  app.get(METRICS_PATH, metricsHandler);

  const router = express.Router();
  router.get('/', (req, res) => res.json({ ok: true }));
  router.get('/:id', (req, res) => res.json({ id: req.params.id }));
  router.post('/', (req, res, next) => next(Object.assign(new Error('bad'), { status: 400 })));
  router.get('/:id/fail', () => {
    throw new Error('boom');
  });
  app.use('/api/items', recordRouteBase, router);

  app.use((err, req, res, next) => res.status(err.status || 500).json({ error: err.message }));
  app.use('*', (req, res) => res.status(404).json({ error: 'Route not found' }));
  return app;
}

async function metricValue(name, labels) {
  const metric = (await register.getMetricsAsJSON()).find((m) => m.name === name);
  const match = metric.values.find((v) =>
    Object.entries(labels).every(([key, value]) => v.labels[key] === value)
  );
  return match ? match.value : 0;
}

describe('HTTP metrics', () => {
  const app = buildApp();

  beforeEach(() => {
    register.resetMetrics();
    delete process.env.METRICS_AUTH_TOKEN;
  });

  test('counts requests by method, templated route and status code', async () => {
    await request(app).get('/api/items');
    await request(app).get('/api/items/1');
    await request(app).get('/api/items/2');

    expect(await metricValue('http_requests_total', { method: 'GET', route: '/api/items', status_code: '200' })).toBe(1);
    expect(await metricValue('http_requests_total', { method: 'GET', route: '/api/items/:id', status_code: '200' })).toBe(2);
  });

  test('keeps the mount path when a router forwards an error', async () => {
    await request(app).post('/api/items').send({});

    expect(await metricValue('http_requests_total', { method: 'POST', route: '/api/items', status_code: '400' })).toBe(1);
  });

  test('counts only 5xx responses as errors', async () => {
    await request(app).get('/api/items/1/fail');
    await request(app).post('/api/items').send({});

    expect(await metricValue('http_request_errors_total', { route: '/api/items/:id/fail', status_code: '500' })).toBe(1);
    expect(await metricValue('http_request_errors_total', { status_code: '400' })).toBe(0);
  });

  test('labels unknown routes as unmatched to bound cardinality', async () => {
    await request(app).get('/does/not/exist/123');

    expect(await metricValue('http_requests_total', { route: 'unmatched', status_code: '404' })).toBe(1);
  });

  test('records request latency in a histogram', async () => {
    await request(app).get('/api/items');

    expect(await metricValue('http_request_duration_seconds', { route: '/api/items', le: '+Inf' })).toBe(1);
  });

  test('exposes Prometheus text format on /metrics without counting scrapes', async () => {
    await request(app).get('/api/items');
    const res = await request(app).get(METRICS_PATH);

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/plain');
    expect(res.text).toContain('# TYPE http_requests_total counter');
    expect(res.text).toContain('# TYPE http_request_duration_seconds histogram');
    expect(res.text).toContain('process_cpu_user_seconds_total');
    expect(res.text).not.toContain('route="/metrics"');
  });

  test('requires a bearer token when METRICS_AUTH_TOKEN is set', async () => {
    process.env.METRICS_AUTH_TOKEN = 's3cret';

    expect((await request(app).get(METRICS_PATH)).status).toBe(401);
    expect((await request(app).get(METRICS_PATH).set('Authorization', 'Bearer wrong!')).status).toBe(401);
    expect((await request(app).get(METRICS_PATH).set('Authorization', 'Basic s3cret')).status).toBe(401);
    expect((await request(app).get(METRICS_PATH).set('Authorization', 'Bearer s3cret')).status).toBe(200);
    expect((await request(app).get(METRICS_PATH).set('Authorization', 'bearer s3cret')).status).toBe(200);
  });
});
