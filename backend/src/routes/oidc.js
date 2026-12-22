const express = require('express');
const jwt = require('jsonwebtoken');
const { config } = require('../config');
const { getPool } = require('../database/init');
const { logger } = require('../logger');
const { issueToken } = require('../middleware/auth');
const { emailSchema } = require('../validation/schemas');

const oidcRouter = express.Router();
const redirectUri = config.oidc && new URL(config.oidc.redirectUri);
const cookieOptions = { httpOnly: true, secure: redirectUri?.protocol === 'https:', sameSite: 'lax', path: '/' };
const prefix = cookieOptions.secure ? '__Host-' : '';
const transaction = prefix + 'timesheet-oidc';
const session = prefix + 'timesheet-oidc-session';
let provider;

async function discoverProvider() {
  const client = await import('openid-client');
  const issuer = new URL(config.oidc.issuerUrl);
  const execute = [client.enableNonRepudiationChecks];
  if (issuer.protocol === 'http:') execute.push(client.allowInsecureRequests);
  const configuration = await client.discovery(issuer, config.oidc.clientId,
    config.oidc.clientSecret, client.ClientSecretBasic(), { execute, timeout: 5 });
  return { client, configuration };
}

function getProvider() {
  provider ??= discoverProvider().catch((err) => {
    provider = undefined;
    throw err;
  });
  return provider;
}

function writeCookie(res, name, payload, seconds) {
  const value = jwt.sign(payload, config.jwtSecret, {
    algorithm: 'HS256', audience: name, expiresIn: seconds
  });
  res.cookie(name, value, { ...cookieOptions, maxAge: seconds * 1000 });
}

async function readCookie(req, name) {
  const { parseCookie } = await import('cookie');
  return jwt.verify(parseCookie(req.headers.cookie ?? '')[name], config.jwtSecret, {
    algorithms: ['HS256'], audience: name
  });
}

oidcRouter.use((req, res, next) => {
  if (config.authMode !== 'oidc') return res.status(404).json({ error: 'Route not found' });
  res.locals.metricsPrefix = '/api/auth/oidc';
  res.set('Cache-Control', 'no-store');
  next();
});

oidcRouter.get('/start', async (req, res) => {
  try {
    const { client, configuration } = await getProvider();
    const verifier = client.randomPKCECodeVerifier();
    const state = client.randomState();
    const nonce = client.randomNonce();
    const url = client.buildAuthorizationUrl(configuration, {
      redirect_uri: redirectUri.href,
      scope: 'openid email',
      response_type: 'code',
      code_challenge: await client.calculatePKCECodeChallenge(verifier),
      code_challenge_method: 'S256',
      state,
      nonce
    });
    writeCookie(res, transaction, { verifier, state, nonce }, 600);
    res.redirect(url.href);
  } catch {
    (req.log ?? logger).warn('Could not start OIDC login');
    res.status(502).json({ error: 'SSO is unavailable' });
  }
});

oidcRouter.get('/callback', async (req, res) => {
  res.clearCookie(transaction, cookieOptions);
  res.clearCookie(session, cookieOptions);
  try {
    const { verifier, state, nonce } = await readCookie(req, transaction);
    const callback = new URL(redirectUri);
    callback.search = new URL(req.originalUrl, redirectUri).search;
    const { client, configuration } = await getProvider();
    const tokens = await client.authorizationCodeGrant(configuration, callback, {
      pkceCodeVerifier: verifier,
      expectedState: state,
      expectedNonce: nonce
    });
    const claims = tokens.claims();
    const { error, value } = emailSchema.validate({ email: claims?.email });
    if (claims?.email_verified !== true || error) {
      return res.redirect(303, '/login?oidc=failed');
    }
    writeCookie(res, session, { email: value.email }, 60);
    res.redirect(303, '/login?oidc=complete');
  } catch (err) {
    (req.log ?? logger).warn({ errorCode: err.code }, 'Rejected OIDC callback');
    res.redirect(303, '/login?oidc=failed');
  }
});

oidcRouter.post('/session', async (req, res, next) => {
  if (req.get('Origin') !== redirectUri.origin) return res.sendStatus(403);
  res.clearCookie(session, cookieOptions);
  let email;
  try {
    ({ email } = await readCookie(req, session));
  } catch {
    return res.status(401).json({ error: 'SSO session expired' });
  }
  try {
    const db = getPool();
    await db.query('INSERT INTO users (email) VALUES ($1) ON CONFLICT (email) DO NOTHING', [email]);
    const { rows: [user] } = await db.query('SELECT email, created_at FROM users WHERE email = $1', [email]);
    res.json({
      message: 'Login successful',
      token: issueToken(user.email, 'oidc'),
      user: { email: user.email, createdAt: user.created_at }
    });
  } catch (err) {
    next(err);
  }
});

module.exports = { oidcRouter };
