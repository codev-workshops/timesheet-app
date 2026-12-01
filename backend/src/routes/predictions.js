const crypto = require('crypto');
const express = require('express');
const jwt = require('jsonwebtoken');
const { getDatabase } = require('../database/init');
const { rejectUnverifiedPrediction, requireVerifiedUser } = require('../middleware/auth');
const { predictionAccuracyQuerySchema, predictionDurationSchema } = require('../validation/schemas');

const ROUTE_LABEL = 'POST /api/predictions/duration';
const MAX_BODY_BYTES = 16 * 1024;
const DEFAULT_TIMEOUT_MS = 1500;
const DEFAULT_RATE_LIMIT_IP = 120;
const DEFAULT_RATE_LIMIT_USER = 60;
const DEFAULT_RATE_LIMIT_WINDOW_MS = 60000;
const SERVICE_JWT_AUD = 'timesheet-ml';
const SERVICE_JWT_ISS = 'timesheet-backend';
const SERVICE_JWT_TTL_S = 60;
const MIN_JWT_SECRET_BYTES = 32;

const EMAIL_REGEX = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/;
const POSITIVE_INT_REGEX = /^[1-9]\d*$/;
const EXPECTED_UPSTREAM_KEYS = [
  'predicted_hours',
  'lower',
  'upper',
  'interval_level',
  'confidence',
  'model_version'
];

function parsePositiveIntConfig(raw, fallback) {
  if (raw === undefined) {
    return fallback;
  }
  if (typeof raw !== 'string' || !POSITIVE_INT_REGEX.test(raw)) {
    return null;
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) {
    return null;
  }
  return value;
}

function parseServiceOrigin(raw) {
  if (typeof raw !== 'string' || raw.length === 0) {
    return null;
  }
  // Reject all whitespace (spaces, tabs, CR/LF), C0/DEL control chars, and non-ASCII
  // before WHATWG URL parsing, which otherwise silently strips ASCII tabs/newlines
  // and applies IDNA/punycode normalization.
  if (!/^[\x21-\x7E]+$/.test(raw)) {
    return null;
  }
  if (
    raw.includes('?') ||
    raw.includes('#') ||
    raw.includes('\\') ||
    raw.includes('@') ||
    raw.includes('%')
  ) {
    return null;
  }
  const schemeSep = raw.indexOf('://');
  if (schemeSep === -1) {
    return null;
  }
  const afterScheme = raw.slice(schemeSep + 3);
  const firstSlash = afterScheme.indexOf('/');
  if (firstSlash !== -1 && firstSlash !== afterScheme.length - 1) {
    return null;
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return null;
  }
  if (parsed.search !== '' || parsed.hash !== '') {
    return null;
  }
  if (parsed.pathname !== '' && parsed.pathname !== '/') {
    return null;
  }
  // Canonical origin round-trip check closes all remaining WHATWG URL normalizations
  // (e.g. empty port "host:", leading-zero port ":08000", octal/hex/integer/shorthand IPv4).
  const withoutTrailingSlash = raw.endsWith('/') ? raw.slice(0, -1) : raw;
  const lowerRaw = withoutTrailingSlash.toLowerCase();
  const defaultPort = parsed.protocol === 'http:' ? ':80' : ':443';
  const expectedWithDefaultPort = parsed.port === '' ? `${parsed.origin}${defaultPort}` : parsed.origin;
  if (lowerRaw !== parsed.origin && lowerRaw !== expectedWithDefaultPort) {
    return null;
  }
  return parsed.origin;
}

function parseAllowlist(raw) {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return null;
  }
  const entries = raw.split(',');
  const allowlist = new Set();
  for (const entry of entries) {
    const normalized = entry.trim().toLowerCase();
    if (!normalized || !EMAIL_REGEX.test(normalized)) {
      return null;
    }
    allowlist.add(normalized);
  }
  return allowlist.size > 0 ? allowlist : null;
}

function parseTrustedProxies(raw) {
  const proxies = new Set();
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return proxies;
  }
  for (const entry of raw.split(',')) {
    const normalized = normalizeIp(entry.trim());
    if (normalized) {
      proxies.add(normalized);
    }
  }
  return proxies;
}

function parseConfig(env) {
  if (!env || env.ML_PREDICTIONS_ENABLED !== 'true') {
    return { ok: false };
  }

  const allowlist = parseAllowlist(env.ML_PREDICTIONS_SYNTHETIC_ALLOWLIST);
  if (!allowlist) {
    return { ok: false };
  }

  const serviceOrigin = parseServiceOrigin(env.ML_SERVICE_URL);
  if (!serviceOrigin) {
    return { ok: false };
  }

  const jwtSecret = env.ML_SERVICE_JWT_SECRET;
  if (typeof jwtSecret !== 'string' || Buffer.byteLength(jwtSecret, 'utf8') < MIN_JWT_SECRET_BYTES) {
    return { ok: false };
  }

  const timeoutMs = parsePositiveIntConfig(env.ML_SERVICE_TIMEOUT_MS, DEFAULT_TIMEOUT_MS);
  const rateLimitIp = parsePositiveIntConfig(env.ML_PREDICTION_RATE_LIMIT_IP, DEFAULT_RATE_LIMIT_IP);
  const rateLimitUser = parsePositiveIntConfig(env.ML_PREDICTION_RATE_LIMIT_USER, DEFAULT_RATE_LIMIT_USER);
  const rateLimitWindowMs = parsePositiveIntConfig(
    env.ML_PREDICTION_RATE_LIMIT_WINDOW_MS,
    DEFAULT_RATE_LIMIT_WINDOW_MS
  );

  if (
    timeoutMs === null ||
    rateLimitIp === null ||
    rateLimitUser === null ||
    rateLimitWindowMs === null
  ) {
    return { ok: false };
  }

  return {
    ok: true,
    allowlist,
    serviceOrigin,
    jwtSecret,
    timeoutMs,
    rateLimitIp,
    rateLimitUser,
    rateLimitWindowMs,
    trustedProxies: parseTrustedProxies(env.ML_PREDICTION_TRUSTED_PROXIES)
  };
}

function normalizeIp(address) {
  if (typeof address !== 'string' || address.trim().length === 0) {
    return '';
  }
  const trimmed = address.trim();
  if (trimmed.startsWith('::ffff:')) {
    return trimmed.slice(7);
  }
  return trimmed;
}

function resolveClientIp(req, trustedProxies) {
  const peer = normalizeIp(req.socket?.remoteAddress || req.connection?.remoteAddress || 'unknown') || 'unknown';
  if (trustedProxies && trustedProxies.size > 0 && trustedProxies.has(peer)) {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim().length > 0) {
      const parts = forwarded
        .split(',')
        .map((part) => normalizeIp(part))
        .filter(Boolean);
      if (parts.length > 0) {
        return parts[parts.length - 1];
      }
    }
  }
  return peer;
}

class FixedWindowLimiter {
  constructor() {
    this.buckets = new Map();
  }

  consume(key, max, windowMs, nowMs) {
    if (this.buckets.size > 10000) {
      for (const [k, entry] of this.buckets.entries()) {
        if (nowMs >= entry.resetAt) {
          this.buckets.delete(k);
        }
      }
    }

    const existing = this.buckets.get(key);
    if (!existing || nowMs >= existing.resetAt) {
      this.buckets.set(key, { count: 1, resetAt: nowMs + windowMs });
      return { allowed: true };
    }

    if (existing.count < max) {
      existing.count += 1;
      return { allowed: true };
    }

    const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1000));
    return { allowed: false, retryAfterSeconds };
  }

  reset() {
    this.buckets.clear();
  }
}

function normalizeVerifiedEmail(value) {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim().toLowerCase();
  if (!trimmed || !EMAIL_REGEX.test(trimmed)) {
    return null;
  }
  return trimmed;
}

async function resolveVerifiedIdentity(req, identityVerifier) {
  if (typeof identityVerifier !== 'function') {
    return null;
  }

  const preExisting = req.userEmail;
  let result;
  try {
    result = await identityVerifier(req);
  } catch {
    return null;
  }

  const candidates = [];

  if (preExisting !== undefined) {
    if (Array.isArray(preExisting)) {
      return null;
    }
    const normalized = normalizeVerifiedEmail(preExisting);
    if (!normalized) {
      return null;
    }
    candidates.push(normalized);
  }

  if (req.userEmail !== undefined) {
    if (Array.isArray(req.userEmail)) {
      return null;
    }
    const normalized = normalizeVerifiedEmail(req.userEmail);
    if (!normalized) {
      return null;
    }
    candidates.push(normalized);
  }

  if (result !== undefined && result !== null) {
    if (Array.isArray(result)) {
      return null;
    }
    if (typeof result === 'object') {
      if (Array.isArray(result.emails)) {
        if (result.emails.length !== 1) {
          return null;
        }
        const normalized = normalizeVerifiedEmail(result.emails[0]);
        if (!normalized) {
          return null;
        }
        candidates.push(normalized);
      } else if ('email' in result) {
        const normalized = normalizeVerifiedEmail(result.email);
        if (!normalized) {
          return null;
        }
        candidates.push(normalized);
      } else {
        return null;
      }
    } else if (typeof result === 'string') {
      const normalized = normalizeVerifiedEmail(result);
      if (!normalized) {
        return null;
      }
      candidates.push(normalized);
    } else {
      return null;
    }
  }

  if (candidates.length === 0) {
    return null;
  }

  const first = candidates[0];
  for (const candidate of candidates) {
    if (candidate !== first) {
      return null;
    }
  }

  req.userEmail = first;
  return first;
}

function isJsonContentType(contentTypeHeader) {
  if (typeof contentTypeHeader !== 'string') {
    return false;
  }
  const parts = contentTypeHeader.split(';');
  if (parts[0].trim().toLowerCase() !== 'application/json') {
    return false;
  }
  for (const rawParam of parts.slice(1)) {
    const param = rawParam.trim();
    if (!param) {
      return false;
    }
    const eqIdx = param.indexOf('=');
    if (eqIdx === -1) {
      return false;
    }
    const name = param.slice(0, eqIdx).trim().toLowerCase();
    const val = param.slice(eqIdx + 1).trim();
    if (name !== 'charset' || val.length === 0) {
      return false;
    }
  }
  return true;
}

function readBoundedBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const contentLengthHeader = req.headers['content-length'];
    if (contentLengthHeader !== undefined) {
      const declared = Number(contentLengthHeader);
      if (Number.isFinite(declared) && declared > maxBytes) {
        req.resume();
        const err = new Error('Payload too large');
        err.code = 'PAYLOAD_TOO_LARGE';
        reject(err);
        return;
      }
    }

    const chunks = [];
    let totalBytes = 0;
    let settled = false;

    function cleanup() {
      req.removeListener('data', onData);
      req.removeListener('end', onEnd);
      req.removeListener('error', onError);
      req.removeListener('aborted', onAborted);
    }

    function onData(chunk) {
      if (settled) {
        return;
      }
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > maxBytes) {
        settled = true;
        cleanup();
        req.resume();
        const err = new Error('Payload too large');
        err.code = 'PAYLOAD_TOO_LARGE';
        reject(err);
        return;
      }
      chunks.push(buf);
    }

    function onEnd() {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve(Buffer.concat(chunks, totalBytes).toString('utf8'));
    }

    function onError() {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      const err = new Error('Stream error');
      err.code = 'STREAM_ERROR';
      reject(err);
    }

    function onAborted() {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      const err = new Error('Request aborted');
      err.code = 'STREAM_ERROR';
      reject(err);
    }

    req.on('data', onData);
    req.on('end', onEnd);
    req.on('error', onError);
    req.on('aborted', onAborted);
  });
}

function isQuarterHourInRange(value) {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0.25 &&
    value <= 24 &&
    Number.isInteger(value * 4)
  );
}

function validateUpstreamPrediction(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return null;
  }
  const keys = Object.keys(body);
  if (keys.length !== EXPECTED_UPSTREAM_KEYS.length) {
    return null;
  }
  for (const key of EXPECTED_UPSTREAM_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(body, key)) {
      return null;
    }
  }

  const {
    predicted_hours: predictedHours,
    lower,
    upper,
    interval_level: intervalLevel,
    confidence,
    model_version: modelVersion
  } = body;

  if (
    !isQuarterHourInRange(predictedHours) ||
    !isQuarterHourInRange(lower) ||
    !isQuarterHourInRange(upper)
  ) {
    return null;
  }
  if (lower > predictedHours || predictedHours > upper) {
    return null;
  }
  if (typeof intervalLevel !== 'number' || !Number.isFinite(intervalLevel) || intervalLevel !== 0.9) {
    return null;
  }
  if (confidence !== null) {
    return null;
  }
  if (typeof modelVersion !== 'string' || modelVersion.trim().length === 0) {
    return null;
  }

  return {
    predictedHours,
    lowerHours: lower,
    upperHours: upper,
    intervalLevel,
    confidence: null,
    modelVersion
  };
}

function parseRetryAfterSeconds(headerValue) {
  if (typeof headerValue !== 'string') {
    return null;
  }
  const trimmed = headerValue.trim();
  if (!POSITIVE_INT_REGEX.test(trimmed)) {
    return null;
  }
  const seconds = Number(trimmed);
  if (!Number.isSafeInteger(seconds) || seconds < 1) {
    return null;
  }
  return trimmed;
}

function mintServiceJwt({ userEmail, clientId, secret, nowMs }) {
  const nowSec = Math.floor(nowMs / 1000);
  const claims = {
    sub: userEmail,
    aud: SERVICE_JWT_AUD,
    iss: SERVICE_JWT_ISS,
    iat: nowSec,
    exp: nowSec + SERVICE_JWT_TTL_S
  };
  if (clientId !== null) {
    claims.cid = clientId;
  }
  return jwt.sign(claims, secret, {
    algorithm: 'HS256'
  });
}

function checkClientOwnership(db, clientId, userEmail) {
  return new Promise((resolve, reject) => {
    db.get(
      'SELECT id FROM clients WHERE id = ? AND user_email = ?',
      [clientId, userEmail],
      (err, row) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(Boolean(row));
      }
    );
  });
}

function defaultLogger(event) {
  console.info(JSON.stringify(event));
}

function createPredictionsHandler(options = {}) {
  const ipLimiter = options.ipLimiter || new FixedWindowLimiter();
  const userLimiter = options.userLimiter || new FixedWindowLimiter();
  const getEnv = typeof options.getEnv === 'function'
    ? options.getEnv
    : () => options.env || process.env;
  const getDb = typeof options.getDb === 'function' ? options.getDb : getDatabase;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const clock = typeof options.clock === 'function' ? options.clock : () => Date.now();
  const logger = typeof options.logger === 'function' ? options.logger : defaultLogger;
  const identityVerifier = options.identityVerifier;

  function emitTelemetry(requestId, startMs, status, modelVersion) {
    try {
      const nowMs = clock();
      logger({
        timestamp: new Date(nowMs).toISOString(),
        requestId,
        route: ROUTE_LABEL,
        status,
        latencyMs: Math.max(0, nowMs - startMs),
        modelVersion: modelVersion ?? null
      });
    } catch {
      // Never leak logger errors into HTTP responses.
    }
  }

  function sendJson(res, requestId, startMs, status, body, modelVersion = null, extraHeaders = null) {
    if (extraHeaders) {
      for (const [key, value] of Object.entries(extraHeaders)) {
        res.setHeader(key, value);
      }
    }
    emitTelemetry(requestId, startMs, status, modelVersion);
    if (!res.headersSent) {
      res.status(status).json(body);
    }
  }

  async function handler(req, res) {
    const startMs = clock();
    const requestId = crypto.randomUUID();

    try {
      if (req.method !== 'POST') {
        sendJson(res, requestId, startMs, 405, { error: 'Method not allowed' }, null, {
          Allow: 'POST'
        });
        return;
      }

      const config = parseConfig(getEnv());
      if (!config.ok) {
        sendJson(res, requestId, startMs, 503, { error: 'Prediction unavailable' });
        return;
      }

      const clientIp = resolveClientIp(req, config.trustedProxies);
      const ipLimitResult = ipLimiter.consume(
        clientIp,
        config.rateLimitIp,
        config.rateLimitWindowMs,
        clock()
      );
      if (!ipLimitResult.allowed) {
        sendJson(res, requestId, startMs, 429, { error: 'Rate limit exceeded' }, null, {
          'Retry-After': String(ipLimitResult.retryAfterSeconds)
        });
        return;
      }

      const verifiedEmail = await resolveVerifiedIdentity(req, identityVerifier);
      if (!verifiedEmail) {
        sendJson(res, requestId, startMs, 401, { error: 'Unauthorized' });
        return;
      }

      if (!config.allowlist.has(verifiedEmail)) {
        sendJson(res, requestId, startMs, 403, { error: 'Forbidden' });
        return;
      }

      const userLimitResult = userLimiter.consume(
        verifiedEmail,
        config.rateLimitUser,
        config.rateLimitWindowMs,
        clock()
      );
      if (!userLimitResult.allowed) {
        sendJson(res, requestId, startMs, 429, { error: 'Rate limit exceeded' }, null, {
          'Retry-After': String(userLimitResult.retryAfterSeconds)
        });
        return;
      }

      const rawUrl = typeof req.originalUrl === 'string' ? req.originalUrl : req.url || '';
      if (rawUrl.includes('?')) {
        sendJson(res, requestId, startMs, 400, { error: 'Query parameters are not allowed' });
        return;
      }

      if (!isJsonContentType(req.headers['content-type'])) {
        sendJson(res, requestId, startMs, 415, { error: 'Unsupported media type' });
        return;
      }

      let rawBody;
      try {
        rawBody = await readBoundedBody(req, MAX_BODY_BYTES);
      } catch (err) {
        if (err && err.code === 'PAYLOAD_TOO_LARGE') {
          sendJson(res, requestId, startMs, 413, { error: 'Payload too large' });
          return;
        }
        sendJson(res, requestId, startMs, 400, { error: 'Invalid request body' });
        return;
      }

      let parsedBody;
      try {
        parsedBody = JSON.parse(rawBody);
      } catch {
        sendJson(res, requestId, startMs, 400, { error: 'Invalid JSON' });
        return;
      }

      if (parsedBody === null || typeof parsedBody !== 'object' || Array.isArray(parsedBody)) {
        sendJson(res, requestId, startMs, 400, { error: 'Validation error' });
        return;
      }

      const { error: validationError } = predictionDurationSchema.validate(parsedBody, {
        convert: false,
        abortEarly: true
      });
      if (validationError) {
        sendJson(res, requestId, startMs, 400, { error: 'Validation error' });
        return;
      }

      const description = parsedBody.description.trim();
      const clientId = parsedBody.clientId === undefined ? null : parsedBody.clientId;
      const date = parsedBody.date === undefined ? null : parsedBody.date;

      if (clientId !== null) {
        const db = getDb();
        const owned = await checkClientOwnership(db, clientId, verifiedEmail);
        if (!owned) {
          sendJson(res, requestId, startMs, 404, { error: 'Client not found' });
          return;
        }
      }

      const outboundBody = { description };
      if (clientId !== null) {
        outboundBody.client_id = clientId;
      }
      if (date !== null) {
        outboundBody.date = date;
      }

      const token = mintServiceJwt({
        userEmail: verifiedEmail,
        clientId,
        secret: config.jwtSecret,
        nowMs: clock()
      });

      const controller = new AbortController();
      const timeoutHandle = setTimeout(() => {
        controller.abort();
      }, config.timeoutMs);

      let upstreamResponse;
      let upstreamText;
      try {
        upstreamResponse = await fetchImpl(`${config.serviceOrigin}/predict`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json',
            authorization: `Bearer ${token}`
          },
          body: JSON.stringify(outboundBody),
          redirect: 'manual',
          signal: controller.signal
        });

        if (upstreamResponse.status === 200) {
          upstreamText = await upstreamResponse.text();
        } else if (upstreamResponse.body && typeof upstreamResponse.body.cancel === 'function') {
          await upstreamResponse.body.cancel().catch(() => {});
        }
      } catch {
        sendJson(res, requestId, startMs, 503, { error: 'Prediction unavailable' });
        return;
      } finally {
        clearTimeout(timeoutHandle);
      }

      if (upstreamResponse.status === 429) {
        const retryAfter = parseRetryAfterSeconds(upstreamResponse.headers?.get?.('retry-after'));
        if (!retryAfter) {
          sendJson(res, requestId, startMs, 503, { error: 'Prediction unavailable' });
          return;
        }
        sendJson(res, requestId, startMs, 429, { error: 'Rate limit exceeded' }, null, {
          'Retry-After': retryAfter
        });
        return;
      }

      if (upstreamResponse.status !== 200) {
        sendJson(res, requestId, startMs, 503, { error: 'Prediction unavailable' });
        return;
      }

      let upstreamJson;
      try {
        upstreamJson = JSON.parse(upstreamText);
      } catch {
        sendJson(res, requestId, startMs, 503, { error: 'Prediction unavailable' });
        return;
      }

      const mapped = validateUpstreamPrediction(upstreamJson);
      if (!mapped) {
        sendJson(res, requestId, startMs, 503, { error: 'Prediction unavailable' });
        return;
      }

      sendJson(res, requestId, startMs, 200, mapped, mapped.modelVersion);
    } catch {
      sendJson(res, requestId, startMs, 500, { error: 'Internal server error' });
    }
  }

  handler.resetRateLimits = () => {
    ipLimiter.reset();
    userLimiter.reset();
  };

  return handler;
}

function accuracyMetrics({ count, sumError, withinCount }) {
  return {
    count,
    mae: count ? Math.round(sumError * 100 / count) / 10000 : null,
    withinHalfHourRate: count ? Math.round(withinCount * 10000 / count) / 10000 : null
  };
}

function createPredictionAccuracyRouter(verifiedIdentity) {
  const router = express.Router();
  router.get('/accuracy', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  if (!verifiedIdentity) {
    router.get('/accuracy', rejectUnverifiedPrediction);
    return router;
  }

  router.get('/accuracy', verifiedIdentity, requireVerifiedUser, (req, res, next) => {
    const url = req.originalUrl;
    const query = new URLSearchParams(url.includes('?') ? url.slice(url.indexOf('?') + 1) : '');
    const { value, error } = predictionAccuracyQuerySchema.validate([...query]);
    if (error) return next(error);

    const modelVersion = value[0]?.[1] ?? null;
    const params = [req.userEmail];
    if (modelVersion !== null) params.push(modelVersion);

    getDatabase().all(
      `WITH errors AS (
         SELECT we.client_id,
                ABS(CAST(ROUND(we.hours * 100) AS INTEGER) -
                    CAST(ROUND(we.predicted_hours * 100) AS INTEGER)) AS error
         FROM work_entries we
         JOIN clients c ON c.id = we.client_id AND c.user_email = we.user_email
         WHERE we.user_email = ? AND we.predicted_hours IS NOT NULL
         ${modelVersion === null ? '' : 'AND we.prediction_model_version = ?'}
       )
       SELECT client_id AS clientId, COUNT(*) AS count, SUM(error) AS sumError,
              SUM(CASE WHEN error <= 50 THEN 1 ELSE 0 END) AS withinCount
       FROM errors GROUP BY client_id ORDER BY client_id`,
      params,
      (err, groups) => {
        if (err) return next(err);

        const totals = { count: 0, sumError: 0, withinCount: 0 };
        const byClient = groups.map(group => {
          totals.count += group.count;
          totals.sumError += group.sumError;
          totals.withinCount += group.withinCount;
          return { clientId: group.clientId, ...accuracyMetrics(group) };
        });
        res.set('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ ...accuracyMetrics(totals), toleranceHours: 0.5, modelVersion, byClient }));
      }
    );
  });
  return router;
}

const defaultPredictionsHandler = createPredictionsHandler();

module.exports = defaultPredictionsHandler;
module.exports.createPredictionsHandler = createPredictionsHandler;
module.exports.createPredictionAccuracyRouter = createPredictionAccuracyRouter;
module.exports.FixedWindowLimiter = FixedWindowLimiter;
module.exports.parseConfig = parseConfig;
module.exports.validateUpstreamPrediction = validateUpstreamPrediction;
module.exports.parseRetryAfterSeconds = parseRetryAfterSeconds;
module.exports.isJsonContentType = isJsonContentType;
module.exports.ROUTE_LABEL = ROUTE_LABEL;
module.exports.MAX_BODY_BYTES = MAX_BODY_BYTES;
