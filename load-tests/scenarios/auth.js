import { sleep } from 'k6';
import { Trend } from 'k6/metrics';
import { DEFAULT_THRESHOLDS, getStages } from '../config.js';
import { getCurrentUser, login, vuEmail } from '../helpers.js';

const authLoginDuration = new Trend('auth_login_duration', true);
const authMeDuration = new Trend('auth_me_duration', true);

export const options = {
  stages: getStages(),
  thresholds: {
    ...DEFAULT_THRESHOLDS,
    auth_login_duration: ['p(95)<500'],
    auth_me_duration: ['p(95)<500'],
  },
};

export default function () {
  const email = vuEmail(__VU, 'auth-vu');

  const loginRes = login(email);
  authLoginDuration.add(loginRes.timings.duration);
  sleep(0.2);

  const meRes = getCurrentUser(email);
  authMeDuration.add(meRes.timings.duration);
  sleep(0.3);
}
