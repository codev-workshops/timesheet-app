// Report generation: view a client's hourly report, then export it as CSV
// and PDF. Uses the report users seeded in setup() with a month of entries.
import { check, group } from 'k6';
import { ENDPOINTS, get, json, checkStatus, think } from '../lib/api.js';
import { buildThresholds, rampingScenario, ENTRIES_PER_REPORT_USER, SUMMARY_TREND_STATS } from '../lib/config.js';
import { seed } from '../lib/seed.js';
import { summaryHandler } from '../lib/summary.js';

export const REPORT_ENDPOINTS = [ENDPOINTS.report, ENDPOINTS.exportCsv, ENDPOINTS.exportPdf];
export const REPORT_PEAK_VUS = 5;

export function reportFlow(data) {
  const email = data.reportUsers[__VU % data.reportUsers.length];
  const clientId = data.reportClientId;

  group('view report', () => {
    const res = get(`/api/reports/client/${clientId}`, email, ENDPOINTS.report);
    checkStatus(res, 200, 'report');
    check(res, {
      'report has all seeded entries': (r) => json(r, 'entryCount') === ENTRIES_PER_REPORT_USER,
      'report has total hours': (r) => typeof json(r, 'totalHours') === 'number',
    });
  });
  think();

  group('export CSV', () => {
    const res = get(`/api/reports/export/csv/${clientId}`, email, ENDPOINTS.exportCsv);
    checkStatus(res, 200, 'export csv');
    check(res, {
      'csv content type': (r) => (r.headers['Content-Type'] || '').startsWith('text/csv'),
      'csv has header and rows': (r) => typeof r.body === 'string' &&
        r.body.startsWith('Date,Hours,Description,Created At') &&
        r.body.trim().split('\n').length === ENTRIES_PER_REPORT_USER + 1,
    });
  });
  think();

  group('export PDF', () => {
    const res = get(`/api/reports/export/pdf/${clientId}`, email, ENDPOINTS.exportPdf);
    checkStatus(res, 200, 'export pdf');
    check(res, {
      'pdf content type': (r) => r.headers['Content-Type'] === 'application/pdf',
      'pdf body is a PDF': (r) => typeof r.body === 'string' && r.body.startsWith('%PDF'),
    });
  });
  think();
}

export function setup() {
  return seed();
}

export const options = {
  scenarios: { reports: rampingScenario('reportFlow', REPORT_PEAK_VUS) },
  thresholds: buildThresholds(REPORT_ENDPOINTS),
  summaryTrendStats: SUMMARY_TREND_STATS,
};

export const handleSummary = summaryHandler('reports');
