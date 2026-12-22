const { randomBytes } = require('node:crypto');

process.env.JWT_SECRET = randomBytes(32).toString('hex');

jest.mock('pg', () => ({
  Pool: jest.fn(() => ({
    query: jest.fn(),
    on: jest.fn(),
    end: jest.fn().mockResolvedValue(undefined)
  }))
}));
