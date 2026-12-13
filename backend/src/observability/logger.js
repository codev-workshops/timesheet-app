const winston = require('winston');
const { trace, isSpanContextValid } = require('@opentelemetry/api');
const { getCorrelationId } = require('./requestContext');

const SERVICE_NAME = process.env.OTEL_SERVICE_NAME || 'timesheet-backend';

const requestContextFormat = winston.format((info) => {
  const correlationId = info.correlationId || getCorrelationId();
  if (correlationId) {
    info.correlationId = correlationId;
  }

  const spanContext = trace.getActiveSpan()?.spanContext();
  if (spanContext && isSpanContextValid(spanContext)) {
    info.traceId = spanContext.traceId;
    info.spanId = spanContext.spanId;
  }

  return info;
});

const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || 'info',
  silent: process.env.NODE_ENV === 'test' && !process.env.LOG_LEVEL,
  defaultMeta: { service: SERVICE_NAME },
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.errors({ stack: true }),
    requestContextFormat(),
    winston.format.json()
  ),
  transports: [new winston.transports.Console()]
});

module.exports = logger;
