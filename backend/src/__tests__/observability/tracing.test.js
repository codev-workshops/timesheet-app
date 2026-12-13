const { startTracing, isTraceExportConfigured } = require('../../tracing');

describe('tracing', () => {
  test('does not start when OTEL_SDK_DISABLED=true', () => {
    expect(startTracing({ OTEL_SDK_DISABLED: 'true' })).toBeNull();
  });

  test('exports traces only when an exporter or OTLP endpoint is configured', () => {
    expect(isTraceExportConfigured({})).toBe(false);
    expect(isTraceExportConfigured({ OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector:4318' })).toBe(true);
    expect(isTraceExportConfigured({ OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: 'http://collector:4318/v1/traces' })).toBe(true);
    expect(isTraceExportConfigured({ OTEL_TRACES_EXPORTER: 'console' })).toBe(true);
  });
});
