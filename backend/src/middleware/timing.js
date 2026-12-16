/**
 * Request timing middleware.
 * Records start time with process.hrtime.bigint(), sets X-Response-Time header
 * before response headers are flushed, and logs method, route, status, and duration on finish.
 */
function requestTiming(req, res, next) {
  const startNs = process.hrtime.bigint();
  const originalWriteHead = res.writeHead;
  let headerSet = false;

  res.writeHead = function writeHeadWithTiming(...args) {
    if (!headerSet && !res.headersSent) {
      headerSet = true;
      const durationMs = Number(process.hrtime.bigint() - startNs) / 1e6;
      res.setHeader('X-Response-Time', `${durationMs.toFixed(3)}ms`);
    }
    return originalWriteHead.apply(this, args);
  };

  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - startNs) / 1e6;
    const route = req.route ? `${req.baseUrl}${req.route.path}` : (req.originalUrl || req.url);
    if (process.env.DISABLE_TIMING_LOGS !== 'true') {
      console.log(`[TIMING] ${req.method} ${route} ${res.statusCode} - ${durationMs.toFixed(3)}ms`);
    }
  });

  next();
}

module.exports = {
  requestTiming
};
