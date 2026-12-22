const { logger } = require('../logger');

function errorHandler(err, req, res, next) {
  (req.log ?? logger).error({ err }, 'Request error');

  // Joi validation errors
  if (err.isJoi) {
    return res.status(400).json({
      error: 'Validation error',
      details: err.details.map(detail => detail.message)
    });
  }

  if (err.severity && /^[0-9A-Z]{5}$/.test(err.code)) {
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
