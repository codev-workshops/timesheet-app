import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3001';
const USER_EMAIL = __ENV.USER_EMAIL || 'loadtest-read@example.com';

const headers = {
  'Content-Type': 'application/json',
  'x-user-email': USER_EMAIL,
};

export const options = {
  scenarios: {
    projects_read: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '1m', target: 20 },  // ramp up 0 -> 20 VUs
        { duration: '3m', target: 20 },  // sustain 20 VUs
        { duration: '1m', target: 50 },  // spike ramp 20 -> 50 VUs
        { duration: '2m', target: 50 },  // sustain 50 VUs
        { duration: '1m', target: 0 },   // ramp down to 0
      ],
      gracefulRampDown: '30s',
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
    JSON.stringify({ name: 'LoadTest Read Client', description: 'Seeded for k6 read profile' }),
    { headers }
  );
  check(clientRes, { 'setup: client created': (r) => r.status === 201 });
  const clientId = clientRes.json('client.id');

  const projectIds = [];
  for (let i = 1; i <= 5; i++) {
    const projRes = http.post(
      `${BASE_URL}/api/projects`,
      JSON.stringify({
        name: `LoadTest Read Project ${i}`,
        description: `Seeded project ${i}`,
        clientId,
        startDate: '2025-01-15',
        status: i % 3 === 0 ? 'on-hold' : 'active',
      }),
      { headers }
    );
    if (projRes.status === 201) {
      projectIds.push(projRes.json('project.id'));
    }
  }

  return { clientId, projectIds };
}

export default function (data) {
  const listRes = http.get(`${BASE_URL}/api/projects`, { headers });
  check(listRes, {
    'GET /api/projects status 200': (r) => r.status === 200,
    'GET /api/projects returns projects array': (r) => Array.isArray(r.json('projects')),
  });

  if (data.projectIds.length > 0) {
    const projectId = data.projectIds[Math.floor(Math.random() * data.projectIds.length)];
    const detailRes = http.get(`${BASE_URL}/api/projects/${projectId}`, { headers });
    check(detailRes, {
      'GET /api/projects/:id status 200': (r) => r.status === 200,
      'GET /api/projects/:id returns project': (r) => r.json('project.id') === projectId,
    });
  }

  sleep(0.5);
}

export function teardown(data) {
  for (const id of data.projectIds) {
    http.del(`${BASE_URL}/api/projects/${id}`, null, { headers });
  }
  if (data.clientId) {
    http.del(`${BASE_URL}/api/clients/${data.clientId}`, null, { headers });
  }
}
