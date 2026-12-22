const express = require('express');
const pinoHttp = require('pino-http');
const request = require('supertest');
const { createLogger } = require('../logger');

test('production HTTP logs are JSON and redact authorization and cookies', async () => {
  const lines = [];
  const logger = createLogger({ logLevel: 'info', nodeEnv: 'production' }, {
    write: (line) => lines.push(line)
  });
  const app = express();
  app.use(pinoHttp({ logger }));
  app.get('/', (req, res) => res.cookie('session', 'response-value').send('ok'));

  logger.debug('hidden debug message');
  await request(app).get('/')
    .set('Authorization', 'Bearer example-token')
    .set('Cookie', 'session=request-value')
    .expect(200);

  expect(lines).toHaveLength(1);
  expect(JSON.parse(lines[0])).toMatchObject({
    req: { headers: { authorization: '[Redacted]', cookie: '[Redacted]' } },
    res: { headers: { 'set-cookie': '[Redacted]' }, statusCode: 200 }
  });
  expect(lines[0]).not.toMatch(/example-token|request-value|response-value/);
});
