function errorHandler(err, req, res, next) {
  console.error('Error:', err);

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
      error: 'Database error'
    });
  }

  // Known 4xx errors (e.g., malformed JSON body from express.json)
  if (Number.isInteger(err.status) && err.status >= 400 && err.status < 500) {
    return res.status(err.status).json({
      error: err.message || 'Bad request'
    });
  }

  // Default 500 error — never leak internal err.message
  return res.status(500).json({
    error: 'Internal server error'
  });
}

module.exports = {
  errorHandler
};
