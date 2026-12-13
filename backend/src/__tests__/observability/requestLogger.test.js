const request = require('supertest');
const express = require('express');
const logger = require('../../observability/logger');
const { correlationId } = require('../../middleware/correlationId');
const { requestLogger, levelForStatus } = require('../../middleware/requestLogger');

describe('requestLogger middleware', () => {
  const app = express();
  app.use(correlationId);
  app.use(requestLogger);
  app.get('/health', (req, res) => res.json({ status: 'OK' }));
  app.get('/ok', (req, res) => res.json({ ok: true }));
  app.get('/boom', (req, res) => res.status(500).json({ error: 'boom' }));

  beforeEach(() => {
    jest.spyOn(logger, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('logs one structured entry per request with correlation ID and duration', async () => {
    await request(app).get('/ok?x=1').set('x-correlation-id', 'log-test');

    expect(logger.log).toHaveBeenCalledWith('info', 'HTTP request completed', expect.objectContaining({
      correlationId: 'log-test',
      method: 'GET',
      url: '/ok?x=1',
      route: '/ok',
      statusCode: 200,
      durationMs: expect.any(Number)
    }));
  });

  test('logs 5xx responses at error level', async () => {
    await request(app).get('/boom');

    expect(logger.log).toHaveBeenCalledWith('error', 'HTTP request completed', expect.objectContaining({ statusCode: 500 }));
  });

  test('logs health checks at debug level', async () => {
    await request(app).get('/health');

    expect(logger.log).toHaveBeenCalledWith('debug', 'HTTP request completed', expect.any(Object));
  });

  test('levelForStatus maps status codes to log levels', () => {
    expect(levelForStatus(200)).toBe('info');
    expect(levelForStatus(404)).toBe('warn');
    expect(levelForStatus(503)).toBe('error');
  });
});
