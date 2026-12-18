import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3001';
const USER_EMAIL = __ENV.USER_EMAIL || 'loadtest-write@example.com';
const RUN_PREFIX = `k6-write-${Date.now()}`;

const headers = {
  'Content-Type': 'application/json',
  'x-user-email': USER_EMAIL,
};

const STATUSES = ['active', 'completed', 'on-hold'];

export const options = {
  scenarios: {
    projects_write: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '30s', target: 5 },  // ramp up 0 -> 5 VUs
        { duration: '2m', target: 5 },   // sustain 5 VUs
        { duration: '30s', target: 0 },  // ramp down to 0
      ],
      gracefulRampDown: '15s',
    },
  },
  thresholds: {
    http_req_duration: ['p(95)<500'],
    http_req_failed: ['rate<0.01'],
  },
};

export function setup() {
  const clientRes = http.post(
    `${BASE_URL}/api/clients`,
    JSON.stringify({ name: `${RUN_PREFIX}-client`, description: 'Seeded for k6 write profile' }),
    { headers }
  );
  check(clientRes, { 'setup: client created': (r) => r.status === 201 });
  return { clientId: clientRes.json('client.id'), runPrefix: RUN_PREFIX };
}

export default function (data) {
  const createPayload = JSON.stringify({
    name: `${data.runPrefix}-vu${__VU}-iter${__ITER}`,
    description: 'Created during k6 write load test',
    clientId: data.clientId,
    startDate: '2025-02-01',
    status: 'active',
  });

  const createRes = http.post(`${BASE_URL}/api/projects`, createPayload, { headers });
  const created = check(createRes, {
    'POST /api/projects status 201': (r) => r.status === 201,
    'POST /api/projects returns project id': (r) => Boolean(r.json('project.id')),
  });

  if (created) {
    const projectId = createRes.json('project.id');
    const nextStatus = STATUSES[__ITER % STATUSES.length];
    const updatePayload = JSON.stringify({
      name: `${data.runPrefix}-vu${__VU}-iter${__ITER}-updated`,
      status: nextStatus,
      description: 'Updated during k6 write load test',
    });

    const updateRes = http.put(`${BASE_URL}/api/projects/${projectId}`, updatePayload, { headers });
    check(updateRes, {
      'PUT /api/projects/:id status 200': (r) => r.status === 200,
      'PUT /api/projects/:id reflects status': (r) => r.json('project.status') === nextStatus,
    });
  }

  sleep(0.5);
}

export function teardown(data) {
  const listRes = http.get(`${BASE_URL}/api/projects`, { headers });
  if (listRes.status === 200) {
    const projects = listRes.json('projects') || [];
    for (const project of projects) {
      if (project.name && project.name.startsWith(data.runPrefix)) {
        http.del(`${BASE_URL}/api/projects/${project.id}`, null, { headers });
      }
    }
  }
  if (data.clientId) {
    http.del(`${BASE_URL}/api/clients/${data.clientId}`, null, { headers });
  }
}
