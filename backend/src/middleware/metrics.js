const { collectDefaultMetrics, Histogram, Registry } = require('prom-client');

const register = new Registry();
collectDefaultMetrics({ register });

const requestDuration = new Histogram({
  name: 'http_request_duration_seconds',
  help: 'Duration in seconds of completed HTTP requests',
  labelNames: ['method', 'route', 'status'],
  registers: [register]
});

function trackRequestDuration(req, res, next) {
  const endTimer = requestDuration.startTimer();
  res.once('finish', () => {
    const path = req.route?.path;
    let route = 'unmatched';
    if (typeof path === 'string' && path !== '*') {
      route = (res.locals.metricsPrefix ?? '') + path;
    }
    endTimer({ method: req.method, route, status: String(res.statusCode) });
  });
  next();
}

async function serveMetrics(req, res, next) {
  try {
    res.set('Content-Type', register.contentType).send(await register.metrics());
  } catch (err) {
    next(err);
  }
}

module.exports = { trackRequestDuration, serveMetrics };
