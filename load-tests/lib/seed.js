// setup(): seeds shared clients and a pool of report users with a month of
// work entries, so report/export endpoints render realistic data volumes.
import http from 'k6/http';
import exec from 'k6/execution';
import { BASE_URL, REPORT_USERS, ENTRIES_PER_REPORT_USER } from './config.js';
import { ENDPOINTS, userEmail, post, json, isoDate } from './api.js';

const SEED = { phase: 'setup' };

function createClient(email, name) {
  const res = post('/api/clients', {
    name,
    description: 'Seeded by the k6 load test suite',
    department: 'Load Testing',
    email: 'billing@loadtest.example.com',
  }, email, ENDPOINTS.createClient, SEED);
  const id = json(res, 'client.id');
  if (res.status !== 201 || !id) {
    exec.test.abort(`Seeding failed: POST /api/clients returned ${res.status} ${res.body}. ` +
      'Is the backend running and are RATE_LIMIT_MAX/LOGIN_RATE_LIMIT_MAX raised?');
  }
  return id;
}

export function seed() {
  const health = http.get(`${BASE_URL}/health`, { tags: { name: 'GET /health', phase: 'setup' } });
  if (health.status !== 200) {
    exec.test.abort(`Backend not reachable at ${BASE_URL} (GET /health -> ${health.status})`);
  }

  const runId = Date.now();
  const admin = userEmail('seed', runId);
  const workClientId = createClient(admin, `k6 Work Client ${runId}`);
  const reportClientId = createClient(admin, `k6 Report Client ${runId}`);

  const reportUsers = [];
  for (let u = 0; u < REPORT_USERS; u++) {
    const email = userEmail(`report-${runId}`, u);
    // Provision the user before the parallel batch: concurrent first requests for a
    // new email race in the auth middleware's SELECT-then-INSERT and return 500.
    const login = post('/api/auth/login', { email }, null, ENDPOINTS.login, SEED);
    if (login.status !== 201 && login.status !== 200) {
      exec.test.abort(`Seeding failed: login returned ${login.status} ${login.body}`);
    }
    const requests = [];
    for (let i = 0; i < ENTRIES_PER_REPORT_USER; i++) {
      requests.push({
        method: 'POST',
        url: `${BASE_URL}/api/work-entries`,
        body: JSON.stringify({
          clientId: reportClientId,
          hours: [1, 1.5, 2, 2.5, 3, 4][i % 6],
          description: `Seeded task ${i}: code review, standup and feature work`,
          date: isoDate(Math.floor(i / 3)),
        }),
        params: {
          headers: { 'Content-Type': 'application/json', 'x-user-email': email },
          tags: { name: ENDPOINTS.createWorkEntry, phase: 'setup' },
        },
      });
    }
    const failed = http.batch(requests).filter((r) => r.status !== 201);
    if (failed.length > 0) {
      exec.test.abort(`Seeding work entries failed: ${failed[0].status} ${failed[0].body}`);
    }
    reportUsers.push(email);
  }

  return { runId, workClientId, reportClientId, reportUsers };
}
