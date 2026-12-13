const crypto = require('crypto');
const { trace } = require('@opentelemetry/api');
const { runWithRequestContext } = require('../observability/requestContext');

const CORRELATION_ID_HEADER = 'x-correlation-id';
const VALID_CORRELATION_ID = /^[A-Za-z0-9._:-]{1,128}$/;

function resolveCorrelationId(req) {
  const incoming = req.get(CORRELATION_ID_HEADER) || req.get('x-request-id');
  return incoming && VALID_CORRELATION_ID.test(incoming) ? incoming : crypto.randomUUID();
}

function correlationId(req, res, next) {
  const id = resolveCorrelationId(req);
  req.correlationId = id;
  res.setHeader(CORRELATION_ID_HEADER, id);
  trace.getActiveSpan()?.setAttribute('correlation_id', id);
  runWithRequestContext({ correlationId: id }, next);
}

// Body parsers resume on stream events, which loses the async context; re-enter it.
function restoreRequestContext(req, res, next) {
  if (!req.correlationId) {
    return next();
  }
  runWithRequestContext({ correlationId: req.correlationId }, next);
}

module.exports = {
  CORRELATION_ID_HEADER,
  correlationId,
  restoreRequestContext
};
