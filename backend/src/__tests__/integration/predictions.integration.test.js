// Runs against a live stack (docker compose --profile full): real backend -> real ml-service.
// Skipped unless INTEGRATION_BACKEND_URL is set, e.g. INTEGRATION_BACKEND_URL=http://localhost:3001
const request = require('supertest');

const BACKEND_URL = process.env.INTEGRATION_BACKEND_URL;
const USER = process.env.INTEGRATION_USER_EMAIL || 'demo@example.com';
const describeLive = BACKEND_URL ? describe : describe.skip;

describeLive('predict-duration against the live ML service', () => {
  test('returns a model prediction within (0, 24]', async () => {
    const clients = await request(BACKEND_URL).get('/api/clients').set('x-user-email', USER);
    expect(clients.status).toBe(200);
    expect(clients.body.clients.length).toBeGreaterThan(0);

    const res = await request(BACKEND_URL)
      .post('/api/work-entries/predict-duration')
      .set('x-user-email', USER)
      .send({
        clientId: clients.body.clients[0].id,
        description: 'Implement CSV export feature for billing portal',
        date: '2025-07-01'
      });

    expect(res.status).toBe(200);
    expect(res.body.source).toBe('model');
    expect(res.body.predictedHours).toBeGreaterThan(0);
    expect(res.body.predictedHours).toBeLessThanOrEqual(24);
  });
});
