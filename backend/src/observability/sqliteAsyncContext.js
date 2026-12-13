const { AsyncResource } = require('async_hooks');

const CALLBACK_METHODS = ['run', 'get', 'all', 'each', 'exec', 'map', 'prepare'];

// sqlite3's native callbacks drop AsyncLocalStorage context, which would strip
// correlation and trace IDs from logs written inside query callbacks.
function preserveSqliteAsyncContext(Database) {
  const proto = Database && Database.prototype;
  if (!proto || proto.__asyncContextPreserved) {
    return;
  }

  for (const method of CALLBACK_METHODS) {
    const original = proto[method];
    if (typeof original !== 'function') {
      continue;
    }
    proto[method] = function (...args) {
      const boundArgs = args.map((arg) => (typeof arg === 'function' ? AsyncResource.bind(arg) : arg));
      return original.apply(this, boundArgs);
    };
  }

  Object.defineProperty(proto, '__asyncContextPreserved', { value: true });
}

module.exports = { preserveSqliteAsyncContext };
