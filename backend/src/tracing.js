// Must be required before express/http so their modules can be patched.
const { NodeSDK, tracing } = require('@opentelemetry/sdk-node');
const { HttpInstrumentation } = require('@opentelemetry/instrumentation-http');
const { ExpressInstrumentation } = require('@opentelemetry/instrumentation-express');

const IGNORED_PATHS = new Set(['/health', '/metrics']);

function isTraceExportConfigured(env) {
  return Boolean(
    env.OTEL_TRACES_EXPORTER ||
    env.OTEL_EXPORTER_OTLP_ENDPOINT ||
    env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT
  );
}

function startTracing(env = process.env) {
  if (env.OTEL_SDK_DISABLED === 'true') {
    return null;
  }

  // Metrics are served by prom-client on /metrics; logs go to stdout via Winston.
  env.OTEL_METRICS_EXPORTER = env.OTEL_METRICS_EXPORTER || 'none';
  env.OTEL_LOGS_EXPORTER = env.OTEL_LOGS_EXPORTER || 'none';

  // Without an exporter, spans are still recorded so trace/span IDs appear in logs.
  const exporterConfig = isTraceExportConfigured(env)
    ? {}
    : { spanProcessors: [new tracing.NoopSpanProcessor()] };

  const sdk = new NodeSDK({
    serviceName: env.OTEL_SERVICE_NAME || 'timesheet-backend',
    ...exporterConfig,
    instrumentations: [
      new HttpInstrumentation({
        ignoreIncomingRequestHook: (req) => IGNORED_PATHS.has((req.url || '').split('?')[0])
      }),
      new ExpressInstrumentation()
    ]
  });

  sdk.start();

  const shutdown = () => {
    sdk.shutdown().finally(() => process.exit(0));
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);

  return sdk;
}

module.exports = { startTracing, isTraceExportConfigured };
