import http from 'k6/http';
import { check, sleep } from 'k6';
import {
  BASE_URL,
  authHeaders,
  login,
  seedClient,
  requestParams,
  buildThresholds,
  workEntriesDuration,
} from '../lib/common.js';

export const options = {
  vus: 2,
  duration: '30s',
  thresholds: buildThresholds(['work_entries']),
};

export function setupWorkEntries() {
  const email = 'work-entries-seed@example.com';
  const headers = login(email);
  const client = seedClient(headers, 'LoadTest WorkEntries Client');
  return {
    workEntriesUser: email,
    workEntriesClientId: client.id,
  };
}

export function setup() {
  return setupWorkEntries();
}

export function workEntriesFlow(data) {
  const email = data.workEntriesUser;
  const clientId = data.workEntriesClientId;
  const headers = authHeaders(email);
  const tag = (name) => requestParams(headers, { endpoint: 'work_entries', name });

  // 1. Create work entry
  const createPayload = {
    clientId,
    hours: 3.5,
    description: `Work entry VU${__VU}-${__ITER}`,
    date: '2026-12-18',
  };
  const createRes = http.post(
    `${BASE_URL}/api/work-entries`,
    JSON.stringify(createPayload),
    tag('POST /api/work-entries')
  );
  workEntriesDuration.add(createRes.timings.duration);

  const created = check(createRes, {
    'POST /api/work-entries returns 201': (r) => r.status === 201,
    'POST /api/work-entries returns entry id': (r) => Boolean(r.json('workEntry.id')),
  });

  if (!created) {
    sleep(0.3);
    return;
  }

  const entryId = createRes.json('workEntry.id');

  // 2. List work entries filtered by clientId
  const listRes = http.get(
    `${BASE_URL}/api/work-entries?clientId=${clientId}`,
    tag('GET /api/work-entries?clientId')
  );
  workEntriesDuration.add(listRes.timings.duration);
  check(listRes, {
    'GET /api/work-entries?clientId returns 200': (r) => r.status === 200,
    'GET /api/work-entries?clientId returns array': (r) => Array.isArray(r.json('workEntries')),
  });

  // 3. Get single work entry
  const getRes = http.get(
    `${BASE_URL}/api/work-entries/${entryId}`,
    tag('GET /api/work-entries/:id')
  );
  workEntriesDuration.add(getRes.timings.duration);
  check(getRes, {
    'GET /api/work-entries/:id returns 200': (r) => r.status === 200,
    'GET /api/work-entries/:id matches created id': (r) => r.json('workEntry.id') === entryId,
  });

  // 4. Update work entry
  const updateRes = http.put(
    `${BASE_URL}/api/work-entries/${entryId}`,
    JSON.stringify({
      hours: 4.25,
      description: `Work entry VU${__VU}-${__ITER} updated`,
    }),
    tag('PUT /api/work-entries/:id')
  );
  workEntriesDuration.add(updateRes.timings.duration);
  check(updateRes, {
    'PUT /api/work-entries/:id returns 200': (r) => r.status === 200,
  });

  // 5. Delete work entry
  const deleteRes = http.del(
    `${BASE_URL}/api/work-entries/${entryId}`,
    null,
    tag('DELETE /api/work-entries/:id')
  );
  workEntriesDuration.add(deleteRes.timings.duration);
  check(deleteRes, {
    'DELETE /api/work-entries/:id returns 200': (r) => r.status === 200,
  });

  sleep(0.3);
}

export default function (data) {
  workEntriesFlow(data);
}
