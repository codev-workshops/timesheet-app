// Authentication flow: login (lazily provisions the user), fetch the current
// user, and confirm that a request without the identity header is rejected.
import http from 'k6/http';
import { check, group } from 'k6';
import { ENDPOINTS, userEmail, post, get, json, checkStatus, think } from '../lib/api.js';
import { buildThresholds, rampingScenario, SUMMARY_TREND_STATS } from '../lib/config.js';
import { summaryHandler } from '../lib/summary.js';

export const AUTH_ENDPOINTS = [ENDPOINTS.login, ENDPOINTS.me, ENDPOINTS.meUnauthenticated];
export const AUTH_PEAK_VUS = 5;

export function authFlow() {
  // Each VU re-logs in with a stable identity; the first login creates the user (201),
  // later ones return 200. A share of iterations uses a brand-new email (sign-up).
  const isNewUser = Math.random() < 0.2;
  const email = isNewUser
    ? userEmail('auth-new', `${__VU}-${__ITER}-${Date.now()}`)
    : userEmail('auth', __VU);

  group('login', () => {
    const res = post('/api/auth/login', { email }, null, ENDPOINTS.login);
    check(res, {
      'login -> 200/201': (r) => r.status === 200 || r.status === 201,
      'login returns user email': (r) => json(r, 'user.email') === email,
    });
  });
  think();

  group('current user', () => {
    const res = get('/api/auth/me', email, ENDPOINTS.me);
    checkStatus(res, 200, 'me');
    check(res, { 'me returns user email': (r) => json(r, 'user.email') === email });
  });

  group('missing identity header', () => {
    const res = get('/api/auth/me', null, ENDPOINTS.meUnauthenticated, {
      responseCallback: http.expectedStatuses(401),
    });
    checkStatus(res, 401, 'me without header');
  });
  think();
}

export const options = {
  scenarios: { auth: rampingScenario('authFlow', AUTH_PEAK_VUS) },
  thresholds: buildThresholds(AUTH_ENDPOINTS),
  summaryTrendStats: SUMMARY_TREND_STATS,
};

export const handleSummary = summaryHandler('auth');
