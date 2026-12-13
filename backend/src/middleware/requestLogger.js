const logger = require('../observability/logger');
const { getRouteLabel } = require('./routeBase');

const QUIET_PATHS = new Set(['/health', '/metrics']);

function levelForStatus(statusCode) {
  if (statusCode >= 500) return 'error';
  if (statusCode >= 400) return 'warn';
  return 'info';
}

function requestLogger(req, res, next) {
  const start = process.hrtime.bigint();

  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - start) / 1e6;
    const level = QUIET_PATHS.has(req.path) ? 'debug' : levelForStatus(res.statusCode);

    logger.log(level, 'HTTP request completed', {
      correlationId: req.correlationId,
      method: req.method,
      url: req.originalUrl,
      route: getRouteLabel(req),
      statusCode: res.statusCode,
      durationMs: Math.round(durationMs * 1000) / 1000,
      contentLength: res.get('content-length'),
      userAgent: req.get('user-agent'),
      ip: req.ip
    });
  });

  next();
}

module.exports = { requestLogger, levelForStatus };
