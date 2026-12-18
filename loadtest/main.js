import { SLO_P95_MS, buildThresholds } from './lib/common.js';
import { authFlow } from './scenarios/auth.js';
import { clientsFlow } from './scenarios/clients.js';
import { setupWorkEntries, workEntriesFlow } from './scenarios/work_entries.js';
import { setupReports, reportsFlow } from './scenarios/reports.js';

export { authFlow, clientsFlow, workEntriesFlow, reportsFlow };

const PROFILE = (__ENV.PROFILE || 'smoke').toLowerCase();
const SOAK_DURATION = __ENV.SOAK_DURATION || '30m';

// Traffic mix weights across the 4 essential flows (sum = 1.0)
const WEIGHTS = {
  auth: 0.2,
  clients: 0.25,
  work_entries: 0.3,
  reports: 0.25,
};

function scaleStages(totalStages, weight) {
  return totalStages.map((s) => ({
    duration: s.duration,
    target: s.target === 0 ? 0 : Math.max(1, Math.round(s.target * weight)),
  }));
}

function rampingScenarios(totalStages) {
  return {
    auth: {
      executor: 'ramping-vus',
      exec: 'authFlow',
      startVUs: 0,
      stages: scaleStages(totalStages, WEIGHTS.auth),
      gracefulRampDown: '10s',
    },
    clients: {
      executor: 'ramping-vus',
      exec: 'clientsFlow',
      startVUs: 0,
      stages: scaleStages(totalStages, WEIGHTS.clients),
      gracefulRampDown: '10s',
    },
    work_entries: {
      executor: 'ramping-vus',
      exec: 'workEntriesFlow',
      startVUs: 0,
      stages: scaleStages(totalStages, WEIGHTS.work_entries),
      gracefulRampDown: '10s',
    },
    reports: {
      executor: 'ramping-vus',
      exec: 'reportsFlow',
      startVUs: 0,
      stages: scaleStages(totalStages, WEIGHTS.reports),
      gracefulRampDown: '10s',
    },
  };
}

const PROFILES = {
  // 2 concurrent VUs over 30s total — exercises all 4 flows as a quick sanity check
  smoke: {
    auth: {
      executor: 'constant-vus',
      exec: 'authFlow',
      vus: 1,
      duration: '15s',
      startTime: '0s',
    },
    clients: {
      executor: 'constant-vus',
      exec: 'clientsFlow',
      vus: 1,
      duration: '15s',
      startTime: '0s',
    },
    work_entries: {
      executor: 'constant-vus',
      exec: 'workEntriesFlow',
      vus: 1,
      duration: '15s',
      startTime: '15s',
    },
    reports: {
      executor: 'constant-vus',
      exec: 'reportsFlow',
      vus: 1,
      duration: '15s',
      startTime: '15s',
    },
  },

  // Realistic baseline: ramp to ~20 VUs over 1m, hold 3m, ramp down 15s
  load: rampingScenarios([
    { duration: '1m', target: 20 },
    { duration: '3m', target: 20 },
    { duration: '15s', target: 0 },
  ]),

  // Ramp beyond capacity (50 -> 100 -> 200 VUs) to find breaking point
  stress: rampingScenarios([
    { duration: '1m', target: 50 },
    { duration: '1m', target: 50 },
    { duration: '1m', target: 100 },
    { duration: '1m', target: 100 },
    { duration: '1m', target: 200 },
    { duration: '1m', target: 200 },
    { duration: '30s', target: 0 },
  ]),

  // Sudden 0 -> 100 VU burst and recovery
  spike: rampingScenarios([
    { duration: '15s', target: 8 },
    { duration: '10s', target: 100 },
    { duration: '30s', target: 100 },
    { duration: '10s', target: 8 },
    { duration: '15s', target: 8 },
    { duration: '10s', target: 0 },
  ]),

  // Extended moderate load to surface memory leaks or degradation over time
  soak: rampingScenarios([
    { duration: '1m', target: 16 },
    { duration: SOAK_DURATION, target: 16 },
    { duration: '30s', target: 0 },
  ]),
};

if (!PROFILES[PROFILE]) {
  throw new Error(
    `Unknown PROFILE="${PROFILE}". Valid profiles: ${Object.keys(PROFILES).join(', ')}`
  );
}

export const options = {
  scenarios: PROFILES[PROFILE],
  thresholds: buildThresholds(['auth', 'clients', 'work_entries', 'reports'], {
    'http_req_duration{endpoint:reports,report_type:json}': [`p(95)<${SLO_P95_MS}`],
    'http_req_duration{endpoint:reports,report_type:csv}': [`p(95)<${SLO_P95_MS}`],
    'http_req_duration{endpoint:reports,report_type:pdf}': [`p(95)<${SLO_P95_MS}`],
  }),
};

export function setup() {
  const workEntriesData = setupWorkEntries();
  const reportsData = setupReports();
  return Object.assign({}, workEntriesData, reportsData);
}
