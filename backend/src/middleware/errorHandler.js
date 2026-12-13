const logger = require('../observability/logger');

// Picks known fields only: body-parser errors carry the raw request body (e.g. credentials) in err.body.
function summarizeError(err) {
  return {
    name: err.name,
    message: err.message,
    status: err.status,
    code: err.code,
    type: err.type,
    stack: err.stack
  };
}

function errorHandler(err, req, res, next) {
  if (err.isJoi) {
    logger.warn('Request validation failed', { details: err.details.map(detail => detail.message) });
  } else {
    logger.log((err.status || 500) >= 500 ? 'error' : 'warn', 'Request failed', { error: summarizeError(err) });
  }

  // Joi validation errors
  if (err.isJoi) {
    return res.status(400).json({
      error: 'Validation error',
      details: err.details.map(detail => detail.message)
    });
  }

  // SQLite errors
  if (err.code && err.code.startsWith('SQLITE_')) {
    return res.status(500).json({
      error: 'Database error',
      message: 'An error occurred while processing your request'
    });
  }

  // Default error
  res.status(err.status || 500).json({
    error: err.message || 'Internal server error'
  });
}

module.exports = {
  errorHandler
};
