const morgan = require('morgan');

const combinedFormat = morgan.compile(morgan.combined);

function requestPath(req) {
  return (req.originalUrl || req.url || '').split('?', 1)[0].replace(/^https?:\/\/[^/]+/i, '');
}

function isPredictionRelated(req) {
  return /^\/api\/(?:predictions|work-entries)(?:\/|$)/i.test(requestPath(req));
}

function accessLogFormat(tokens, req, res) {
  if (isPredictionRelated(req)) {
    return `${req.method} ${requestPath(req)} ${tokens.status(req, res) || '-'}`;
  }
  return combinedFormat(tokens, req, res);
}

function logPrivateError(req, status) {
  console.error('Error:', status, req.method, requestPath(req));
}

module.exports = { accessLogFormat, isPredictionRelated, logPrivateError };
