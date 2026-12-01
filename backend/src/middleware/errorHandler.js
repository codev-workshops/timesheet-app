const { isPredictionRelated, logPrivateError } = require('./requestLogging');

function errorHandler(err, req, res, _next) {
  const isDatabaseError = err.code && err.code.startsWith('SQLITE_');
  if (isPredictionRelated(req)) {
    logPrivateError(req, err.isJoi ? 400 : isDatabaseError ? 500 : err.status || 500);
  } else {
    console.error('Error:', err);
  }

  // Joi validation errors
  if (err.isJoi) {
    return res.status(400).json({
      error: 'Validation error',
      details: err.details.map(detail => detail.message)
    });
  }

  // SQLite errors
  if (isDatabaseError) {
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
