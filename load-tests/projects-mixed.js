import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3001';
const USER_EMAIL = __ENV.USER_EMAIL || 'loadtest-mixed@example.com';
const RUN_PREFIX = `k6-mixed-${Date.now()}`;

const headers = {
  'Content-Type': 'application/json',
  'x-user-email': USER_EMAIL,
};

const STATUSES = ['active', 'completed', 'on-hold'];

export const options = {
  scenarios: {
    projects_mixed: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '1m', target: 10 },  // ramp up 0 -> 10 VUs
        { duration: '5m', target: 10 },  // sustain 10 VUs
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
    JSON.stringify({ name: `${RUN_PREFIX}-client`, description: 'Seeded for k6 mixed profile' }),
    { headers }
  );
  check(clientRes, { 'setup: client created': (r) => r.status === 201 });
  const clientId = clientRes.json('client.id');

  const seedProjectIds = [];
  for (let i = 1; i <= 5; i++) {
    const projRes = http.post(
      `${BASE_URL}/api/projects`,
      JSON.stringify({
        name: `${RUN_PREFIX}-seed-${i}`,
        description: `Baseline project ${i}`,
        clientId,
        startDate: '2025-01-10',
        status: 'active',
      }),
      { headers }
    );
    if (projRes.status === 201) {
      seedProjectIds.push(projRes.json('project.id'));
    }
  }

  return { clientId, seedProjectIds, runPrefix: RUN_PREFIX };
}

export default function (data) {
  const roll = Math.random();

  if (roll < 0.80) {
    // 80% GET /api/projects (list)
    const res = http.get(`${BASE_URL}/api/projects`, { headers });
    check(res, {
      'GET /api/projects status 200': (r) => r.status === 200,
    });
  } else if (roll < 0.90) {
    // 10% GET /api/projects/:id
    if (data.seedProjectIds.length > 0) {
      const id = data.seedProjectIds[Math.floor(Math.random() * data.seedProjectIds.length)];
      const res = http.get(`${BASE_URL}/api/projects/${id}`, { headers });
      check(res, {
        'GET /api/projects/:id status 200': (r) => r.status === 200,
      });
    }
  } else if (roll < 0.95) {
    // 5% POST /api/projects
    const res = http.post(
      `${BASE_URL}/api/projects`,
      JSON.stringify({
        name: `${data.runPrefix}-vu${__VU}-iter${__ITER}`,
        description: 'Mixed profile created project',
        clientId: data.clientId,
        startDate: '2025-03-01',
        status: 'active',
      }),
      { headers }
    );
    check(res, {
      'POST /api/projects status 201': (r) => r.status === 201,
    });
  } else {
    // 5% PUT / DELETE
    if (Math.random() < 0.5 && data.seedProjectIds.length > 0) {
      const id = data.seedProjectIds[Math.floor(Math.random() * data.seedProjectIds.length)];
      const status = STATUSES[Math.floor(Math.random() * STATUSES.length)];
      const res = http.put(
        `${BASE_URL}/api/projects/${id}`,
        JSON.stringify({ status }),
        { headers }
      );
      check(res, {
        'PUT /api/projects/:id status 200': (r) => r.status === 200,
      });
    } else {
      // Create a transient project and delete it so seed IDs remain intact
      const createRes = http.post(
        `${BASE_URL}/api/projects`,
        JSON.stringify({
          name: `${data.runPrefix}-ephemeral-vu${__VU}-${__ITER}`,
          clientId: data.clientId,
          status: 'active',
        }),
        { headers }
      );
      if (createRes.status === 201) {
        const createdId = createRes.json('project.id');
        const delRes = http.del(`${BASE_URL}/api/projects/${createdId}`, null, { headers });
        check(delRes, {
          'DELETE /api/projects/:id status 200': (r) => r.status === 200,
        });
      }
    }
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
