const { errorHandler } = require('../../middleware/errorHandler');
const logger = require('../../observability/logger');

describe('Error Handler Middleware', () => {
  let req, res, next;

  beforeEach(() => {
    req = {};
    res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn()
    };
    next = jest.fn();
    
    jest.spyOn(logger, 'log').mockImplementation(() => {});
    jest.spyOn(logger, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('Joi Validation Errors', () => {
    test('should handle Joi validation error', () => {
      const joiError = {
        isJoi: true,
        details: [
          { message: 'Field is required' },
          { message: 'Invalid format' }
        ]
      };

      errorHandler(joiError, req, res, next);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({
        error: 'Validation error',
        details: ['Field is required', 'Invalid format']
      });
    });

    test('should handle single Joi validation error', () => {
      const joiError = {
        isJoi: true,
        details: [{ message: 'Name is required' }]
      };

      errorHandler(joiError, req, res, next);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({
        error: 'Validation error',
        details: ['Name is required']
      });
    });
  });

  describe('SQLite Errors', () => {
    test('should handle SQLITE_CONSTRAINT error', () => {
      const sqliteError = {
        code: 'SQLITE_CONSTRAINT',
        message: 'UNIQUE constraint failed'
      };

      errorHandler(sqliteError, req, res, next);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({
        error: 'Database error',
        message: 'An error occurred while processing your request'
      });
    });

    test('should handle SQLITE_ERROR', () => {
      const sqliteError = {
        code: 'SQLITE_ERROR',
        message: 'SQL error'
      };

      errorHandler(sqliteError, req, res, next);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({
        error: 'Database error',
        message: 'An error occurred while processing your request'
      });
    });
  });

  describe('Generic Errors', () => {
    test('should handle error with custom status', () => {
      const customError = {
        status: 403,
        message: 'Forbidden access'
      };

      errorHandler(customError, req, res, next);

      expect(res.status).toHaveBeenCalledWith(403);
      expect(res.json).toHaveBeenCalledWith({
        error: 'Forbidden access'
      });
    });

    test('should default to 500 status if not specified', () => {
      const genericError = {
        message: 'Something went wrong'
      };

      errorHandler(genericError, req, res, next);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({
        error: 'Something went wrong'
      });
    });

    test('should use default message if none provided', () => {
      const emptyError = {};

      errorHandler(emptyError, req, res, next);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({
        error: 'Internal server error'
      });
    });
  });

  describe('Logging', () => {
    test('should log server errors at error level', () => {
      const error = new Error('Test error');

      errorHandler(error, req, res, next);

      expect(logger.log).toHaveBeenCalledWith('error', 'Request failed', {
        error: expect.objectContaining({ name: 'Error', message: 'Test error', stack: error.stack })
      });
    });

    test('should log client errors at warn level', () => {
      const error = new Error('Not found');
      error.status = 404;

      errorHandler(error, req, res, next);

      expect(logger.log).toHaveBeenCalledWith('warn', 'Request failed', {
        error: expect.objectContaining({ message: 'Not found', status: 404 })
      });
    });

    test('should not log the raw request body attached to body-parser errors', () => {
      const error = new SyntaxError('Unexpected token');
      error.status = 400;
      error.type = 'entity.parse.failed';
      error.body = '{"password":"secret"';

      errorHandler(error, req, res, next);

      const [, , meta] = logger.log.mock.calls[0];
      expect(meta.error).not.toHaveProperty('body');
      expect(JSON.stringify(meta)).not.toContain('secret');
    });

    test('should log only validation messages for Joi errors, not the request payload', () => {
      const joiError = {
        isJoi: true,
        details: [{ message: 'Name is required' }],
        _original: { password: 'secret' }
      };

      errorHandler(joiError, req, res, next);

      expect(logger.warn).toHaveBeenCalledWith('Request validation failed', { details: ['Name is required'] });
    });
  });
});
