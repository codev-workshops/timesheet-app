import http from 'k6/http';
import { check, sleep } from 'k6';
import {
  BASE_URL,
  authHeaders,
  requestParams,
  buildThresholds,
  clientsDuration,
} from '../lib/common.js';

export const options = {
  vus: 2,
  duration: '30s',
  thresholds: buildThresholds(['clients']),
};

export function clientsFlow() {
  const email = `clients-vu-${__VU}@example.com`;
  const headers = authHeaders(email);
  const tag = (name) => requestParams(headers, { endpoint: 'clients', name });

  // 1. Create client
  const createPayload = {
    name: `Client VU${__VU}-${__ITER}`,
    description: 'Created during k6 clients scenario',
    department: 'Engineering',
    email: `contact-${__VU}@example.com`,
  };
  const createRes = http.post(
    `${BASE_URL}/api/clients`,
    JSON.stringify(createPayload),
    tag('POST /api/clients')
  );
  clientsDuration.add(createRes.timings.duration);

  const created = check(createRes, {
    'POST /api/clients returns 201': (r) => r.status === 201,
    'POST /api/clients returns client id': (r) => Boolean(r.json('client.id')),
  });

  if (!created) {
    sleep(0.3);
    return;
  }

  const clientId = createRes.json('client.id');

  // 2. List clients
  const listRes = http.get(`${BASE_URL}/api/clients`, tag('GET /api/clients'));
  clientsDuration.add(listRes.timings.duration);
  check(listRes, {
    'GET /api/clients returns 200': (r) => r.status === 200,
    'GET /api/clients returns array': (r) => Array.isArray(r.json('clients')),
  });

  // 3. Get single client
  const getRes = http.get(`${BASE_URL}/api/clients/${clientId}`, tag('GET /api/clients/:id'));
  clientsDuration.add(getRes.timings.duration);
  check(getRes, {
    'GET /api/clients/:id returns 200': (r) => r.status === 200,
    'GET /api/clients/:id matches created id': (r) => r.json('client.id') === clientId,
  });

  // 4. Update client
  const updateRes = http.put(
    `${BASE_URL}/api/clients/${clientId}`,
    JSON.stringify({
      name: `Client VU${__VU}-${__ITER} Updated`,
      description: 'Updated during k6 clients scenario',
    }),
    tag('PUT /api/clients/:id')
  );
  clientsDuration.add(updateRes.timings.duration);
  check(updateRes, {
    'PUT /api/clients/:id returns 200': (r) => r.status === 200,
  });

  // 5. Delete client
  const deleteRes = http.del(`${BASE_URL}/api/clients/${clientId}`, null, tag('DELETE /api/clients/:id'));
  clientsDuration.add(deleteRes.timings.duration);
  check(deleteRes, {
    'DELETE /api/clients/:id returns 200': (r) => r.status === 200,
  });

  sleep(0.3);
}

export default function () {
  clientsFlow();
}
