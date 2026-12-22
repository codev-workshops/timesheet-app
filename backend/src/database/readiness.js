const { getPool } = require('./init');

const timeoutMs = 1000;
let pending;

async function isDatabaseReady() {
  pending ??= Promise.resolve()
    .then(() => getPool().query({ text: 'SELECT 1', query_timeout: timeoutMs }))
    .then(() => true, () => false)
    .finally(() => { pending = undefined; });

  let timer;
  try {
    return await Promise.race([
      pending,
      new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs, false); })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { isDatabaseReady };
