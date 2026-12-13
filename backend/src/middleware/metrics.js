const crypto = require('crypto');
const {
  register,
  httpRequestsTotal,
  httpRequestErrorsTotal,
  httpRequestDurationSeconds
} = require('../observability/metrics');
const { getRouteLabel } = require('./routeBase');

const METRICS_PATH = '/metrics';

function httpMetrics(req, res, next) {
  if (req.path === METRICS_PATH) {
    return next();
  }

  const endTimer = httpRequestDurationSeconds.startTimer();

  res.on('finish', () => {
    const labels = {
      method: req.method,
      route: getRouteLabel(req),
      status_code: String(res.statusCode)
    };
    endTimer(labels);
    httpRequestsTotal.inc(labels);
    if (res.statusCode >= 500) {
      httpRequestErrorsTotal.inc(labels);
    }
  });

  next();
}

function isAuthorized(req, token) {
  if (!token) {
    return true;
  }
  const match = /^bearer\s+(.+)$/i.exec(req.get('authorization') || '');
  if (!match) {
    return false;
  }
  const expected = Buffer.from(token);
  const actual = Buffer.from(match[1].trim());
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

async function metricsHandler(req, res, next) {
  if (!isAuthorized(req, process.env.METRICS_AUTH_TOKEN)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  try {
    res.set('Content-Type', register.contentType);
    res.end(await register.metrics());
  } catch (error) {
    next(error);
  }
}

module.exports = { METRICS_PATH, httpMetrics, metricsHandler };
