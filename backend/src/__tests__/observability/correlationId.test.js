const request = require('supertest');
const express = require('express');
const { correlationId, restoreRequestContext } = require('../../middleware/correlationId');
const { getCorrelationId } = require('../../observability/requestContext');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function buildApp() {
  const app = express();
  app.use(correlationId);
  app.use(express.json());
  app.use(restoreRequestContext);
  app.all('/context', (req, res) => {
    setImmediate(() => {
      res.json({ fromRequest: req.correlationId, fromContext: getCorrelationId() });
    });
  });
  return app;
}

describe('correlationId middleware', () => {
  const app = buildApp();

  test('generates a UUID and returns it in the response header', async () => {
    const res = await request(app).get('/context');

    expect(res.headers['x-correlation-id']).toMatch(UUID_PATTERN);
    expect(res.body.fromRequest).toBe(res.headers['x-correlation-id']);
  });

  test('reuses a valid incoming x-correlation-id', async () => {
    const res = await request(app).get('/context').set('x-correlation-id', 'abc-123');

    expect(res.headers['x-correlation-id']).toBe('abc-123');
    expect(res.body.fromContext).toBe('abc-123');
  });

  test('falls back to x-request-id', async () => {
    const res = await request(app).get('/context').set('x-request-id', 'req.42');

    expect(res.headers['x-correlation-id']).toBe('req.42');
  });

  test('replaces invalid incoming IDs to prevent log injection', async () => {
    const res = await request(app).get('/context').set('x-correlation-id', 'bad id\twith spaces');

    expect(res.headers['x-correlation-id']).toMatch(UUID_PATTERN);
  });

  test('keeps the correlation ID in async context after body parsing', async () => {
    const res = await request(app)
      .post('/context')
      .set('x-correlation-id', 'post-body-id')
      .send({ name: 'Acme' });

    expect(res.body.fromContext).toBe('post-body-id');
  });

  test('restoreRequestContext is a no-op without a correlation ID', () => {
    const next = jest.fn();
    restoreRequestContext({}, {}, next);
    expect(next).toHaveBeenCalled();
  });
});
