const request = require('supertest');
const { startApp } = require('./start-app');

test('shares the per-IP quota across two API replicas through Redis', async () => {
  const app = await startApp({ replicas: 2, sharedRateLimit: true });
  try {
    const [first, second] = app.urls.map((url) => request(url));
    for (let i = 0; i < 50; i++) {
      await first.get('/api/auth/me').expect(401);
      await second.get('/api/auth/me').expect(401);
    }
    await second.get('/api/auth/me').expect(429);
    await first.get('/api/auth/me').expect(429);
    await second.get('/healthz').expect(200);
  } finally {
    await app.stop();
  }
});
