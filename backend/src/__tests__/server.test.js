const request = require('supertest');
const { app, startServer } = require('../server');
const { getPool, initializeDatabase, closeDatabase } = require('../database/init');

jest.mock('../database/init');

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

test.each(['/healthz', '/health'])('%s stays live without checking PostgreSQL', async (path) => {
  const response = await request(app).get(path).expect(200);
  expect(response.body).toMatchObject({ status: 'OK', timestamp: expect.any(String) });
  expect(getPool).not.toHaveBeenCalled();
});

test('readiness checks the pool with SELECT 1', async () => {
  const query = jest.fn().mockResolvedValue({ rows: [{ '?column?': 1 }] });
  getPool.mockReturnValueOnce({ query });
  await request(app).get('/readyz').expect(200, { status: 'OK' });
  expect(query).toHaveBeenCalledWith({ text: 'SELECT 1', query_timeout: 1000 });
});

test('readiness returns 503 when PostgreSQL rejects the query', async () => {
  getPool.mockReturnValueOnce({ query: jest.fn().mockRejectedValue(new Error('Database unavailable')) });
  await request(app).get('/readyz').expect(503, { status: 'unavailable' });
});

test('readiness returns 503 within its deadline even while waiting for the pool', async () => {
  let resolveQuery;
  const query = jest.fn(() => new Promise((resolve) => { resolveQuery = resolve; }));
  getPool.mockReturnValueOnce({ query });
  try {
    await Promise.all([
      request(app).get('/readyz').timeout({ response: 2000 }).expect(503),
      request(app).get('/readyz').timeout({ response: 2000 }).expect(503)
    ]);
    expect(query).toHaveBeenCalledTimes(1);
  } finally {
    resolveQuery?.();
  }
});

test.each(['SIGTERM', 'SIGINT'])('%s drains the HTTP server before closing the database', async (signal) => {
  const server = { close: jest.fn() };
  const listen = jest.spyOn(app, 'listen').mockReturnValueOnce(server);
  const signals = new Map();
  const on = process.on.bind(process);
  jest.spyOn(process, 'on').mockImplementation((name, ...args) => {
    if (name !== 'SIGTERM' && name !== 'SIGINT') return on(name, ...args);
    signals.set(name, args[0]);
    return process;
  });

  let finishInitialization;
  initializeDatabase.mockImplementationOnce(() => new Promise((resolve) => {
    finishInitialization = resolve;
  }));
  const starting = startServer();
  expect(listen).not.toHaveBeenCalled();
  finishInitialization();
  expect(await starting).toBe(server);

  signals.get(signal)();
  expect(server.close).toHaveBeenCalledTimes(1);
  expect(closeDatabase).not.toHaveBeenCalled();
  signals.get(signal === 'SIGTERM' ? 'SIGINT' : 'SIGTERM')();
  expect(server.close).toHaveBeenCalledTimes(1);

  await request(app).get('/readyz').expect(503, { status: 'unavailable' });
  await request(app).get('/healthz').expect(200);
  expect(getPool).not.toHaveBeenCalled();

  await server.close.mock.calls[0][0]();
  expect(closeDatabase).toHaveBeenCalledTimes(1);
});
