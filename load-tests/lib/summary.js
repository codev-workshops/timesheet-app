// handleSummary(): prints the standard k6 summary and writes results/<name>-<profile>.{json,md}
// with a per-endpoint latency/error table used for the baseline document.
import { textSummary } from 'https://jslib.k6.io/k6-summary/0.1.0/index.js';
import { PROFILE_NAME, P95_MS, MAX_ERROR_RATE } from './config.js';

const fmt = (v) => (v === undefined ? '-' : v.toFixed(2));

function endpointRows(metrics) {
  const rows = [];
  for (const [key, metric] of Object.entries(metrics)) {
    const match = key.match(/^http_req_duration\{phase:test,name:(.+)\}$/);
    if (!match) continue;
    const name = match[1];
    const failed = metrics[`http_req_failed{phase:test,name:${name}}`];
    const v = metric.values;
    rows.push({
      name,
      count: v.count,
      med: v.med,
      p90: v['p(90)'],
      p95: v['p(95)'],
      p99: v['p(99)'],
      max: v.max,
      errorRate: failed ? failed.values.rate : 0,
      ok: Object.values(metric.thresholds || {}).every((t) => t.ok) &&
        (!failed || Object.values(failed.thresholds || {}).every((t) => t.ok)),
    });
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

function markdown(data, testName) {
  const m = data.metrics;
  // Metrics are missing when setup() aborts before any scenario runs.
  const values = (name) => (m[name] ? m[name].values : {});
  const duration = values('http_req_duration{phase:test}');
  const failed = values('http_req_failed{phase:test}');
  const pct = (v) => (v === undefined ? '-' : `${(v * 100).toFixed(3)}%`);
  const lines = [
    `# ${testName} — ${PROFILE_NAME} profile`,
    '',
    `Generated ${new Date().toISOString()}. Thresholds: p95 < ${P95_MS} ms, error rate < ${MAX_ERROR_RATE * 100}%.`,
    '',
    '| Metric | Value |',
    '| --- | --- |',
    `| Requests (test phase) | ${duration.count ?? 0} |`,
    `| Throughput (all requests, incl. setup) | ${fmt(values('http_reqs').rate)} req/s |`,
    `| Peak VUs | ${values('vus_max').max ?? 0} |`,
    `| Iterations | ${values('iterations').count ?? 0} |`,
    `| p50 / p90 / p95 / p99 latency | ${fmt(duration.med)} / ${fmt(duration['p(90)'])} / ${fmt(duration['p(95)'])} / ${fmt(duration['p(99)'])} ms |`,
    `| Max latency | ${fmt(duration.max)} ms |`,
    `| Error rate | ${pct(failed.rate)} |`,
    `| Checks passed | ${pct(values('checks').rate)} |`,
    '',
    '| Endpoint | Requests | p50 (ms) | p90 (ms) | p95 (ms) | p99 (ms) | Max (ms) | Errors | Thresholds |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
  ];
  for (const r of endpointRows(m)) {
    lines.push(`| \`${r.name}\` | ${r.count} | ${fmt(r.med)} | ${fmt(r.p90)} | ${fmt(r.p95)} | ${fmt(r.p99)} | ${fmt(r.max)} | ${(r.errorRate * 100).toFixed(2)}% | ${r.ok ? 'pass' : 'FAIL'} |`);
  }
  return `${lines.join('\n')}\n`;
}

export function summaryHandler(testName) {
  return (data) => {
    const base = `${__ENV.RESULTS_DIR || 'results'}/${testName}-${PROFILE_NAME}`;
    return {
      stdout: textSummary(data, { indent: ' ', enableColors: true }),
      [`${base}.json`]: JSON.stringify(data, null, 2),
      [`${base}.md`]: markdown(data, testName),
    };
  };
}
