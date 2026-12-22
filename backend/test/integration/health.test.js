const request = require('supertest');
const { startApp } = require('./start-app');

test('readiness fails after PostgreSQL stops, while liveness stays healthy', async () => {
  const app = await startApp();
  const api = request(app.url);
  try {
    await api.get('/readyz').expect(200);
    await app.stopPostgres();
    await api.get('/readyz').timeout({ response: 2000 }).expect(503);
    await api.get('/healthz').expect(200);
  } finally {
    await app.stop();
  }
});
