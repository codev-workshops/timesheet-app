const { createServer } = require('node:http');
const { readFileSync } = require('node:fs');
const { timingSafeEqual } = require('node:crypto');
const express = require('../node_modules/express');
const { createApp } = require('../src/server');
const { initializeDatabase } = require('../src/database/init');
const { createPredictionsHandler } = require('../src/routes/predictions');
const { cookieName, credential, tenants } = require('./live-fixture.cjs');

const identities = new Map(tenants.map(email => [email, Buffer.from(credential(email))]));

function verifiedEmail(req) {
  const email = req.get('x-user-email');
  const expected = identities.get(email);
  const cookies = (req.get('cookie') || '').split(';').map(cookie => cookie.trim());
  const proofs = cookies.filter(cookie => cookie.startsWith(`${cookieName}=`));
  if (!expected || proofs.length !== 1) return null;
  const supplied = Buffer.from(proofs[0].slice(cookieName.length + 1));
  return supplied.length === expected.length && timingSafeEqual(supplied, expected) ? email : null;
}

function scenario() {
  return readFileSync('/app/cod20-control/mode', 'utf8');
}

function verifiedPredictionIdentity(req, res, next) {
  req.userEmail = verifiedEmail(req);
  if (!req.userEmail) return res.status(401).json({ error: 'Unauthorized' });
  if (req.path === '/accuracy' && scenario() === 'accuracy-error') {
    return res.status(503).json({ error: 'Prediction unavailable' });
  }
  next();
}

const env = {
  ML_PREDICTIONS_ENABLED: 'true',
  ML_PREDICTIONS_SYNTHETIC_ALLOWLIST: tenants.join(','),
  ML_SERVICE_URL: process.env.ML_SERVICE_URL,
  ML_SERVICE_JWT_SECRET: process.env.ML_SERVICE_JWT_SECRET,
};
const handlers = new Map(Object.entries({
  normal: {},
  'bad-url': { ML_SERVICE_URL: 'http://127.0.0.1:1' },
  delayed: { ML_SERVICE_URL: 'http://127.0.0.1:3009', ML_SERVICE_TIMEOUT_MS: '350' },
  'missing-url': { ML_SERVICE_URL: undefined },
  'missing-secret': { ML_SERVICE_JWT_SECRET: undefined },
  off: { ML_PREDICTIONS_ENABLED: 'false' },
  'low-limit': { ML_PREDICTION_RATE_LIMIT_USER: '2', ML_PREDICTION_RATE_LIMIT_WINDOW_MS: '4000' },
  'default-user': {},
  'default-ip': {},
  load: { ML_PREDICTION_RATE_LIMIT_IP: '100000', ML_PREDICTION_RATE_LIMIT_USER: '100000' },
}).map(([name, override]) => [name, createPredictionsHandler({
  env: { ...env, ...override },
  identityVerifier: verifiedEmail,
})]));

const delayServer = createServer((req, res) => {
  req.resume();
  const timer = setTimeout(() => {
    res.writeHead(503, { 'Content-Type': 'application/json' });
    res.end('{"error":"Synthetic upstream detail"}');
  }, 1200);
  res.on('close', () => clearTimeout(timer));
});

initializeDatabase().then(() => {
  delayServer.listen(3009, '127.0.0.1');
  let activeMode;
  const app = createApp({
    verifiedPredictionIdentity,
    predictionsHandler: (req, res) => {
      const selected = scenario();
      const handler = handlers.get(selected) || handlers.get('normal');
      if (selected !== activeMode) {
        activeMode = selected;
        handler.resetRateLimits();
      }
      return handler(req, res);
    },
    globalRateLimitWindowMs: 10_000,
  });
  const fixture = express();
  fixture.post('/api/auth/login', express.json({ limit: '1kb' }), (req, res, next) => {
    if (!verifiedEmail(req) || req.body?.email !== req.get('x-user-email')) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    next();
  });
  fixture.use(['/api/clients', '/api/reports', '/api/auth/me'], (req, res, next) => {
    if (!verifiedEmail(req)) return res.status(401).json({ error: 'Unauthorized' });
    next();
  });
  fixture.use(app);
  fixture.listen(3001, '0.0.0.0', () => console.log('COD-20 synthetic SQLite fixture ready'));
}).catch(() => {
  console.error('Could not start COD-20 synthetic SQLite fixture');
  process.exitCode = 1;
});
