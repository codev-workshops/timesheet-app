import http from 'k6/http';
import { check } from 'k6';
import { Trend } from 'k6/metrics';

export const BASE_URL = __ENV.BASE_URL || 'http://localhost:3001';
export const SLO_P95_MS = Number(__ENV.SLO_P95_MS || 500);

// Per-endpoint latency trends (ms)
export const authDuration = new Trend('endpoint_auth_duration', true);
export const clientsDuration = new Trend('endpoint_clients_duration', true);
export const workEntriesDuration = new Trend('endpoint_work_entries_duration', true);
export const reportsDuration = new Trend('endpoint_reports_duration', true);
export const reportsJsonDuration = new Trend('endpoint_reports_json_duration', true);
export const reportsCsvDuration = new Trend('endpoint_reports_csv_duration', true);
export const reportsPdfDuration = new Trend('endpoint_reports_pdf_duration', true);

export function authHeaders(email) {
  return {
    'Content-Type': 'application/json',
    'x-user-email': email,
  };
}

export function requestParams(headers, tags = {}) {
  return {
    headers,
    tags,
  };
}

/**
 * Build k6 thresholds enforcing the p95 latency SLO globally and per endpoint tag.
 * @param {string[]} endpoints - Endpoint tag values (e.g., ['auth', 'clients', 'work_entries', 'reports'])
 * @param {Record<string, string[]>} extra - Additional threshold rules
 */
export function buildThresholds(endpoints = [], extra = {}) {
  const p95Rule = [`p(95)<${SLO_P95_MS}`];
  const thresholds = {
    http_req_duration: p95Rule,
    http_req_failed: ['rate<0.01'],
  };

  for (const endpoint of endpoints) {
    thresholds[`http_req_duration{endpoint:${endpoint}}`] = p95Rule;
  }

  return Object.assign(thresholds, extra);
}

/**
 * Login (or auto-create) a user via POST /api/auth/login and return headers with x-user-email.
 */
export function login(email, tags = { phase: 'setup' }) {
  const res = http.post(
    `${BASE_URL}/api/auth/login`,
    JSON.stringify({ email }),
    {
      headers: { 'Content-Type': 'application/json' },
      tags,
    }
  );

  check(res, {
    'login succeeded (200/201)': (r) => r.status === 200 || r.status === 201,
  });

  return authHeaders(email);
}

/**
 * Seed a client for load-test scenarios (intended for setup()).
 */
export function seedClient(headers, name, extra = {}) {
  const payload = Object.assign(
    {
      name,
      description: 'Seeded client for k6 load testing',
      department: 'Engineering',
      email: 'client@example.com',
    },
    extra
  );

  const res = http.post(
    `${BASE_URL}/api/clients`,
    JSON.stringify(payload),
    {
      headers,
      tags: { phase: 'setup' },
    }
  );

  const ok = check(res, {
    'seed client status is 201': (r) => r.status === 201,
  });

  if (!ok) {
    throw new Error(`Failed to seed client: status=${res.status} body=${res.body}`);
  }

  return res.json('client');
}

/**
 * Seed N work entries for a given client (intended for setup()).
 */
export function seedWorkEntries(headers, clientId, count = 30) {
  const ids = [];

  for (let i = 0; i < count; i++) {
    const day = String((i % 28) + 1).padStart(2, '0');
    const hours = Number((1 + (i % 7) + 0.5).toFixed(2));
    const payload = {
      clientId,
      hours,
      description: `Seeded work entry #${i + 1} for load testing`,
      date: `2026-11-${day}`,
    };

    const res = http.post(
      `${BASE_URL}/api/work-entries`,
      JSON.stringify(payload),
      {
        headers,
        tags: { phase: 'setup' },
      }
    );

    const ok = check(res, {
      'seed work entry status is 201': (r) => r.status === 201,
    });

    if (!ok) {
      throw new Error(`Failed to seed work entry #${i + 1}: status=${res.status} body=${res.body}`);
    }

    ids.push(res.json('workEntry.id'));
  }

  return ids;
}
