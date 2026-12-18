import http from 'k6/http';
import { check, sleep } from 'k6';
import {
  BASE_URL,
  SLO_P95_MS,
  authHeaders,
  login,
  seedClient,
  seedWorkEntries,
  requestParams,
  buildThresholds,
  reportsDuration,
  reportsJsonDuration,
  reportsCsvDuration,
  reportsPdfDuration,
} from '../lib/common.js';

const REPORT_SEED_ENTRIES = Number(__ENV.REPORT_SEED_ENTRIES || 30);

export const options = {
  vus: 2,
  duration: '30s',
  thresholds: buildThresholds(['reports'], {
    'http_req_duration{endpoint:reports,report_type:json}': [`p(95)<${SLO_P95_MS}`],
    'http_req_duration{endpoint:reports,report_type:csv}': [`p(95)<${SLO_P95_MS}`],
    'http_req_duration{endpoint:reports,report_type:pdf}': [`p(95)<${SLO_P95_MS}`],
  }),
};

export function setupReports() {
  const email = 'reports-seed@example.com';
  const headers = login(email);
  const client = seedClient(headers, 'LoadTest Reports Client');
  seedWorkEntries(headers, client.id, REPORT_SEED_ENTRIES);
  return {
    reportsUser: email,
    reportsClientId: client.id,
    reportsEntryCount: REPORT_SEED_ENTRIES,
  };
}

export function setup() {
  return setupReports();
}

export function reportsFlow(data) {
  const headers = authHeaders(data.reportsUser);
  const clientId = data.reportsClientId;

  // 1. JSON hourly report
  const jsonRes = http.get(
    `${BASE_URL}/api/reports/client/${clientId}`,
    requestParams(headers, {
      endpoint: 'reports',
      report_type: 'json',
      name: 'GET /api/reports/client/:clientId',
    })
  );
  reportsDuration.add(jsonRes.timings.duration);
  reportsJsonDuration.add(jsonRes.timings.duration);
  check(jsonRes, {
    'GET /api/reports/client/:clientId returns 200': (r) => r.status === 200,
    'JSON report has expected entryCount': (r) => r.json('entryCount') >= data.reportsEntryCount,
    'JSON report has positive totalHours': (r) => r.json('totalHours') > 0,
  });

  // 2. CSV export
  const csvRes = http.get(
    `${BASE_URL}/api/reports/export/csv/${clientId}`,
    requestParams(headers, {
      endpoint: 'reports',
      report_type: 'csv',
      name: 'GET /api/reports/export/csv/:clientId',
    })
  );
  reportsDuration.add(csvRes.timings.duration);
  reportsCsvDuration.add(csvRes.timings.duration);
  check(csvRes, {
    'GET /api/reports/export/csv/:clientId returns 200': (r) => r.status === 200,
    'CSV export contains header row': (r) => typeof r.body === 'string' && r.body.includes('Date,Hours,Description'),
  });

  // 3. PDF export
  const pdfRes = http.get(
    `${BASE_URL}/api/reports/export/pdf/${clientId}`,
    requestParams(headers, {
      endpoint: 'reports',
      report_type: 'pdf',
      name: 'GET /api/reports/export/pdf/:clientId',
    })
  );
  reportsDuration.add(pdfRes.timings.duration);
  reportsPdfDuration.add(pdfRes.timings.duration);
  check(pdfRes, {
    'GET /api/reports/export/pdf/:clientId returns 200': (r) => r.status === 200,
    'PDF export has application/pdf content-type': (r) =>
      String(r.headers['Content-Type'] || '').includes('application/pdf'),
    'PDF export body is non-empty': (r) => r.body && r.body.length > 0,
  });

  sleep(0.5);
}

export default function (data) {
  reportsFlow(data);
}
