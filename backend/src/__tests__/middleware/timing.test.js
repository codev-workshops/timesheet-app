const request = require('supertest');
const express = require('express');
const { requestTiming } = require('../../middleware/timing');

describe('Request Timing Middleware', () => {
  let app;
  let consoleLogSpy;

  beforeEach(() => {
    consoleLogSpy = jest.spyOn(console, 'log').mockImplementation();
    app = express();
    app.use(requestTiming);

    app.get('/ok', (req, res) => {
      res.status(200).json({ ok: true });
    });

    app.get('/error', (req, res, next) => {
      next(new Error('Simulated failure'));
    });

    app.get('/stream', (req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.write('chunk1');
      res.end('chunk2');
    });

    app.use((err, req, res, next) => {
      res.status(500).json({ error: err.message });
    });

    app.use('*', (req, res) => {
      res.status(404).json({ error: 'Route not found' });
    });
  });

  afterEach(() => {
    consoleLogSpy.mockRestore();
  });

  test('sets X-Response-Time header formatted as <ms>ms on 200 responses', async () => {
    const res = await request(app).get('/ok');

    expect(res.status).toBe(200);
    expect(res.headers['x-response-time']).toMatch(/^\d+\.\d{3}ms$/);
    expect(consoleLogSpy).toHaveBeenCalledWith(
      expect.stringMatching(/^\[TIMING\] GET \/ok 200 - \d+\.\d{3}ms$/)
    );
  });

  test('sets X-Response-Time header on 500 error responses', async () => {
    const res = await request(app).get('/error');

    expect(res.status).toBe(500);
    expect(res.headers['x-response-time']).toMatch(/^\d+\.\d{3}ms$/);
    expect(consoleLogSpy).toHaveBeenCalledWith(
      expect.stringMatching(/^\[TIMING\] GET \/error 500 - \d+\.\d{3}ms$/)
    );
  });

  test('sets X-Response-Time header on 404 responses', async () => {
    const res = await request(app).get('/does-not-exist');

    expect(res.status).toBe(404);
    expect(res.headers['x-response-time']).toMatch(/^\d+\.\d{3}ms$/);
    expect(consoleLogSpy).toHaveBeenCalledWith(
      expect.stringMatching(/^\[TIMING\] GET \/does-not-exist 404 - \d+\.\d{3}ms$/)
    );
  });

  test('sets X-Response-Time header on streamed writeHead responses', async () => {
    const res = await request(app).get('/stream');

    expect(res.status).toBe(200);
    expect(res.text).toBe('chunk1chunk2');
    expect(res.headers['x-response-time']).toMatch(/^\d+\.\d{3}ms$/);
  });
});
