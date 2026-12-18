import http from 'k6/http';
import { check, sleep } from 'k6';
import {
  BASE_URL,
  authHeaders,
  requestParams,
  buildThresholds,
  authDuration,
} from '../lib/common.js';

export const options = {
  vus: 2,
  duration: '30s',
  thresholds: buildThresholds(['auth']),
};

export function authFlow() {
  const email = `auth-vu-${__VU}@example.com`;

  const loginRes = http.post(
    `${BASE_URL}/api/auth/login`,
    JSON.stringify({ email }),
    requestParams(
      { 'Content-Type': 'application/json' },
      { endpoint: 'auth', name: 'POST /api/auth/login' }
    )
  );
  authDuration.add(loginRes.timings.duration);

  check(loginRes, {
    'POST /api/auth/login returns 200 or 201': (r) => r.status === 200 || r.status === 201,
    'POST /api/auth/login returns matching user': (r) => r.json('user.email') === email,
  });

  const meRes = http.get(
    `${BASE_URL}/api/auth/me`,
    requestParams(authHeaders(email), { endpoint: 'auth', name: 'GET /api/auth/me' })
  );
  authDuration.add(meRes.timings.duration);

  check(meRes, {
    'GET /api/auth/me returns 200': (r) => r.status === 200,
    'GET /api/auth/me returns matching user': (r) => r.json('user.email') === email,
  });

  sleep(0.3);
}

export default function () {
  authFlow();
}
