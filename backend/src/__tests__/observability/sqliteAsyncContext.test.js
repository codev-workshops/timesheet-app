const { preserveSqliteAsyncContext } = require('../../observability/sqliteAsyncContext');
const { runWithRequestContext, getCorrelationId } = require('../../observability/requestContext');

describe('preserveSqliteAsyncContext', () => {
  function FakeDatabase() {}
  // Simulates a native callback that fires outside the caller's async context.
  FakeDatabase.prototype.get = function (sql, params, callback) {
    runWithRequestContext(undefined, () => {
      setImmediate(() => callback.call({ lastID: 7 }, null, { sql }));
    });
    return this;
  };

  beforeAll(() => preserveSqliteAsyncContext(FakeDatabase));

  test('runs query callbacks in the caller async context and keeps `this`', (done) => {
    const db = new FakeDatabase();
    runWithRequestContext({ correlationId: 'db-ctx' }, () => {
      db.get('SELECT 1', [], function (err, row) {
        expect(getCorrelationId()).toBe('db-ctx');
        expect(this.lastID).toBe(7);
        expect(row).toEqual({ sql: 'SELECT 1' });
        done();
      });
    });
  });

  test('is idempotent', () => {
    const patched = FakeDatabase.prototype.get;
    preserveSqliteAsyncContext(FakeDatabase);
    expect(FakeDatabase.prototype.get).toBe(patched);
  });

  test('ignores missing constructors', () => {
    expect(() => preserveSqliteAsyncContext(undefined)).not.toThrow();
  });
});
