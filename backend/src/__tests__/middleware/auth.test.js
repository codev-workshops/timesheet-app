const { authenticateUser, isValidEmail } = require('../../middleware/auth');
const { getDatabase } = require('../../database/init');

jest.mock('../../database/init');

describe('Authentication Middleware', () => {
  let req, res, next, mockDb;

  beforeEach(() => {
    req = {
      headers: {}
    };
    res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn()
    };
    next = jest.fn();
    
    mockDb = {
      get: jest.fn(),
      run: jest.fn()
    };
    
    getDatabase.mockReturnValue(mockDb);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('Email Header Validation', () => {
    test('should return 401 if x-user-email header is missing', () => {
      authenticateUser(req, res, next);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.json).toHaveBeenCalledWith({
        error: 'User email required in x-user-email header'
      });
      expect(next).not.toHaveBeenCalled();
    });

    test('should return 400 if email format is invalid', () => {
      req.headers['x-user-email'] = 'invalid-email';

      authenticateUser(req, res, next);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({
        error: 'Invalid email format'
      });
      expect(next).not.toHaveBeenCalled();
    });

    test('should accept valid email format', () => {
      req.headers['x-user-email'] = 'test@example.com';
      
      mockDb.get.mockImplementation((query, params, callback) => {
        callback(null, { email: 'test@example.com' });
      });

      authenticateUser(req, res, next);

      expect(mockDb.get).toHaveBeenCalled();
    });
  });

  describe('Existing User Authentication', () => {
    test('should authenticate existing user and call next()', (done) => {
      req.headers['x-user-email'] = 'existing@example.com';
      
      mockDb.get.mockImplementation((query, params, callback) => {
        callback(null, { email: 'existing@example.com' });
      });

      authenticateUser(req, res, next);

      setImmediate(() => {
        expect(req.userEmail).toBe('existing@example.com');
        expect(next).toHaveBeenCalled();
        expect(res.status).not.toHaveBeenCalled();
        done();
      });
    });

    test('should handle database error when checking user', (done) => {
      req.headers['x-user-email'] = 'test@example.com';
      
      mockDb.get.mockImplementation((query, params, callback) => {
        callback(new Error('Database error'), null);
      });

      authenticateUser(req, res, next);

      setImmediate(() => {
        expect(res.status).toHaveBeenCalledWith(500);
        expect(res.json).toHaveBeenCalledWith({
          error: 'Internal server error'
        });
        expect(next).not.toHaveBeenCalled();
        done();
      });
    });
  });

  describe('New User Creation', () => {
    test('should create new user if not exists and call next()', (done) => {
      req.headers['x-user-email'] = 'newuser@example.com';
      
      mockDb.get.mockImplementation((query, params, callback) => {
        callback(null, null); // User doesn't exist
      });
      
      mockDb.run.mockImplementation((query, params, callback) => {
        callback(null);
      });

      authenticateUser(req, res, next);

      setImmediate(() => {
        expect(mockDb.run).toHaveBeenCalledWith(
          'INSERT INTO users (email) VALUES (?)',
          ['newuser@example.com'],
          expect.any(Function)
        );
        expect(req.userEmail).toBe('newuser@example.com');
        expect(next).toHaveBeenCalled();
        done();
      });
    });

    test('should handle error when creating new user', (done) => {
      req.headers['x-user-email'] = 'newuser@example.com';
      
      mockDb.get.mockImplementation((query, params, callback) => {
        callback(null, null);
      });
      
      mockDb.run.mockImplementation((query, params, callback) => {
        callback(new Error('Insert failed'));
      });

      authenticateUser(req, res, next);

      setImmediate(() => {
        expect(res.status).toHaveBeenCalledWith(500);
        expect(res.json).toHaveBeenCalledWith({
          error: 'Failed to create user'
        });
        expect(next).not.toHaveBeenCalled();
        done();
      });
    });
  });

  describe('Email Format Edge Cases', () => {
    test('should reject email without @', () => {
      req.headers['x-user-email'] = 'notanemail';
      authenticateUser(req, res, next);
      expect(res.status).toHaveBeenCalledWith(400);
    });

    test('should reject email without domain', () => {
      req.headers['x-user-email'] = 'test@';
      authenticateUser(req, res, next);
      expect(res.status).toHaveBeenCalledWith(400);
    });

    test('should reject email without TLD', () => {
      req.headers['x-user-email'] = 'test@domain';
      authenticateUser(req, res, next);
      expect(res.status).toHaveBeenCalledWith(400);
    });

    test('should accept email with subdomain', () => {
      req.headers['x-user-email'] = 'test@mail.example.com';
      
      mockDb.get.mockImplementation((query, params, callback) => {
        callback(null, { email: 'test@mail.example.com' });
      });

      authenticateUser(req, res, next);
      expect(mockDb.get).toHaveBeenCalled();
    });
  });
  describe('Malformed Header Handling', () => {
    test('should return 401 for an empty x-user-email header without querying the database', () => {
      req.headers['x-user-email'] = '';

      authenticateUser(req, res, next);

      expect(res.status).toHaveBeenCalledWith(401);
      expect(res.json).toHaveBeenCalledWith({ error: 'User email required in x-user-email header' });
      expect(mockDb.get).not.toHaveBeenCalled();
      expect(next).not.toHaveBeenCalled();
    });

    test.each([
      ['whitespace inside the address', 'test user@example.com'],
      ['multiple @ signs', 'test@@example.com'],
      ['a Bearer token instead of an email', 'Bearer abc.def.ghi'],
      ['only whitespace', '   ']
    ])('should return 400 for %s without querying the database', (label, header) => {
      req.headers['x-user-email'] = header;

      authenticateUser(req, res, next);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ error: 'Invalid email format' });
      expect(mockDb.get).not.toHaveBeenCalled();
      expect(req.userEmail).toBeUndefined();
      expect(next).not.toHaveBeenCalled();
    });

    test('should look up the user by the exact header value', (done) => {
      req.headers['x-user-email'] = 'Mixed.Case@Example.com';
      mockDb.get.mockImplementation((query, params, callback) => {
        callback(null, { email: 'Mixed.Case@Example.com' });
      });

      authenticateUser(req, res, () => {
        expect(mockDb.get).toHaveBeenCalledWith(
          'SELECT email FROM users WHERE email = ?',
          ['Mixed.Case@Example.com'],
          expect.any(Function)
        );
        expect(mockDb.run).not.toHaveBeenCalled();
        expect(req.userEmail).toBe('Mixed.Case@Example.com');
        done();
      });
    });
  });

  describe('isValidEmail', () => {
    const legacyRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    test.each([
      'test@example.com',
      'a@b.c',
      'Mixed.Case@Example.com',
      'test@mail.example.com',
      'test@',
      '@example.com',
      'test@domain',
      'test@.com',
      'test@domain.',
      'test@@example.com',
      'te@st@example.com',
      'test user@example.com',
      'test@exa\tmple.com',
      'Bearer abc.def.ghi',
      '   ',
      ''
    ])('matches the original email regex for %p', (value) => {
      expect(isValidEmail(value)).toBe(legacyRegex.test(value));
    });

    test('rejects non-string values', () => {
      expect(isValidEmail(undefined)).toBe(false);
      expect(isValidEmail(['a@b.c'])).toBe(false);
    });

    test('rejects addresses longer than 254 characters', () => {
      const local = 'a'.repeat(64);
      expect(isValidEmail(`${local}@${'b'.repeat(254 - 64 - 5)}.com`)).toBe(true);
      expect(isValidEmail(`${local}@${'b'.repeat(254 - 64 - 4)}.com`)).toBe(false);
    });

    test('handles a ~16 KB crafted header quickly', () => {
      const crafted = 'a@' + 'a.'.repeat(8000) + '\u0000';
      const start = Date.now();
      expect(isValidEmail(crafted)).toBe(false);
      expect(Date.now() - start).toBeLessThan(50);
    });
  });
});
