const { PassThrough } = require('stream');
const winston = require('winston');
const logger = require('../../observability/logger');
const { runWithRequestContext } = require('../../observability/requestContext');

describe('logger', () => {
  let lines;
  let transport;

  beforeEach(() => {
    lines = [];
    const stream = new PassThrough();
    stream.on('data', (chunk) => lines.push(JSON.parse(chunk.toString())));
    transport = new winston.transports.Stream({ stream });
    logger.transports.forEach((t) => { t.silent = true; });
    logger.add(transport);
    logger.silent = false;
  });

  afterEach(() => {
    logger.remove(transport);
    logger.transports.forEach((t) => { t.silent = false; });
    logger.silent = true;
  });

  const flush = () => new Promise((resolve) => setImmediate(resolve));

  test('writes structured JSON with timestamp, level and service', async () => {
    logger.info('hello', { foo: 'bar' });
    await flush();

    expect(lines[0]).toMatchObject({ level: 'info', message: 'hello', foo: 'bar', service: 'timesheet-backend' });
    expect(lines[0].timestamp).toBeDefined();
  });

  test('adds the correlation ID from the request context', async () => {
    runWithRequestContext({ correlationId: 'corr-1' }, () => logger.info('in request'));
    await flush();

    expect(lines[0].correlationId).toBe('corr-1');
  });

  test('omits correlationId outside a request', async () => {
    logger.info('startup');
    await flush();

    expect(lines[0]).not.toHaveProperty('correlationId');
  });

  test('serializes errors with message and stack', async () => {
    const err = Object.assign(new Error('no such table'), { code: 'SQLITE_ERROR' });
    logger.error('Database error:', err);
    await flush();

    expect(lines[0]).toMatchObject({ level: 'error', message: 'Database error: no such table', code: 'SQLITE_ERROR' });
    expect(lines[0].stack).toContain('Error: no such table');
  });
});
