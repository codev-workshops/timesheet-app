const jwt = require('jsonwebtoken');
const { randomBytes } = require('node:crypto');
const { config } = require('../../config');
const { authenticateUser, issueToken } = require('../../middleware/auth');

describe('Authentication Middleware', () => {
  let req, res, next;

  beforeEach(() => {
    req = { headers: {} };
    res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
    next = jest.fn();
  });

  function expectUnauthorized(message) {
    authenticateUser(req, res, next);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(res.json).toHaveBeenCalledWith({ error: message });
    expect(next).not.toHaveBeenCalled();
  }

  test('rejects an email header without a Bearer token', () => {
    req.headers['x-user-email'] = 'test@example.com';
    expectUnauthorized('Bearer token required');
  });

  test('rejects non-Bearer authorization', () => {
    req.headers.authorization = 'Basic dGVzdA==';
    expectUnauthorized('Bearer token required');
  });

  test('uses the signed subject rather than any supplied email header', () => {
    req.headers['x-user-email'] = 'someone-else@example.com';
    req.headers.authorization = `Bearer ${issueToken('test@mail.example.com')}`;

    authenticateUser(req, res, next);

    expect(req.userEmail).toBe('test@mail.example.com');
    expect(next).toHaveBeenCalledTimes(1);
    expect(res.status).not.toHaveBeenCalled();
  });

  test('rejects a token signed with another key', () => {
    const token = jwt.sign({ sub: 'test@example.com' }, randomBytes(32), { expiresIn: '24h' });
    req.headers.authorization = `Bearer ${token}`;
    expectUnauthorized('Invalid or expired token');
  });

  test('rejects an expired token', () => {
    const token = jwt.sign({ sub: 'test@example.com' }, config.jwtSecret, { expiresIn: -1 });
    req.headers.authorization = `Bearer ${token}`;
    expectUnauthorized('Invalid or expired token');
  });

  test('rejects a token without expiration', () => {
    const token = jwt.sign({ sub: 'test@example.com' }, config.jwtSecret);
    req.headers.authorization = `Bearer ${token}`;
    expectUnauthorized('Invalid or expired token');
  });

  test.each(['notanemail', 'test@', 'test@domain'])('rejects invalid email subject %s', (subject) => {
    req.headers.authorization = `Bearer ${issueToken(subject)}`;
    expectUnauthorized('Invalid or expired token');
  });
});
