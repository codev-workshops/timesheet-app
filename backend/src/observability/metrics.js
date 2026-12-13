const client = require('prom-client');

const register = new client.Registry();
register.setDefaultLabels({ service: process.env.OTEL_SERVICE_NAME || 'timesheet-backend' });
client.collectDefaultMetrics({ register });

const labelNames = ['method', 'route', 'status_code'];

const httpRequestsTotal = new client.Counter({
  name: 'http_requests_total',
  help: 'Total number of HTTP requests',
  labelNames,
  registers: [register]
});

const httpRequestErrorsTotal = new client.Counter({
  name: 'http_request_errors_total',
  help: 'Total number of HTTP requests that returned a 5xx status',
  labelNames,
  registers: [register]
});

const httpRequestDurationSeconds = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request latency in seconds',
  labelNames,
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
  registers: [register]
});

module.exports = {
  register,
  httpRequestsTotal,
  httpRequestErrorsTotal,
  httpRequestDurationSeconds
};
