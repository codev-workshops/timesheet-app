// Shared configuration: target URL, load profiles and performance thresholds.
// Every value can be overridden with `k6 run -e NAME=value`.

export const BASE_URL = (__ENV.BASE_URL || 'http://localhost:3001').replace(/\/$/, '');

function envNumber(name, fallback) {
  const value = Number(__ENV[name]);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

// Load profile shapes. Each scenario declares its peak VUs for the `load`
// profile; `vuScale` multiplies that peak for the other profiles.
export const PROFILES = {
  // Quick sanity check that every flow works end to end.
  smoke: { rampUp: '10s', sustain: '30s', rampDown: '10s', vuScale: 0.2 },
  // Expected busy-hour traffic: the baseline profile.
  load: { rampUp: '1m', sustain: '3m', rampDown: '1m', vuScale: 1 },
  // Twice the expected peak, held longer, to find where thresholds break.
  stress: { rampUp: '2m', sustain: '5m', rampDown: '1m', vuScale: 2 },
};

export const PROFILE_NAME = __ENV.PROFILE || 'load';
if (!PROFILES[PROFILE_NAME]) {
  throw new Error(`Unknown PROFILE "${PROFILE_NAME}"; use one of ${Object.keys(PROFILES).join(', ')}`);
}

const profile = PROFILES[PROFILE_NAME];
export const PROFILE = {
  rampUp: __ENV.RAMP_UP || profile.rampUp,
  sustain: __ENV.SUSTAIN || profile.sustain,
  rampDown: __ENV.RAMP_DOWN || profile.rampDown,
  vuScale: envNumber('VU_SCALE', profile.vuScale),
};

// Seconds of think time between user actions.
export const THINK_TIME = {
  min: envNumber('THINK_MIN', 1),
  max: envNumber('THINK_MAX', 3),
};

// Number of report users seeded in setup() and their work entries per user
// (~3 entries a working day for a month).
export const REPORT_USERS = Math.max(1, Math.round(envNumber('REPORT_USERS', 10)));
export const ENTRIES_PER_REPORT_USER = Math.round(envNumber('ENTRIES_PER_REPORT_USER', 60));

// ramping-vus scenario: ramp-up -> sustained load -> ramp-down.
export function rampingScenario(exec, peakVUs) {
  const target = Math.max(1, Math.round(peakVUs * PROFILE.vuScale));
  return {
    executor: 'ramping-vus',
    exec,
    startVUs: 0,
    stages: [
      { duration: PROFILE.rampUp, target },
      { duration: PROFILE.sustain, target },
      { duration: PROFILE.rampDown, target: 0 },
    ],
    gracefulRampDown: '30s',
    tags: { flow: exec },
  };
}

export const P95_MS = envNumber('P95_MS', 500);
export const MAX_ERROR_RATE = envNumber('MAX_ERROR_RATE', 0.01);

// Global SLOs plus p95 and error-rate thresholds per endpoint, so every
// endpoint is enforced individually and shows up in the end-of-test summary.
// Requests made in setup() carry phase:setup and are excluded.
export function buildThresholds(endpoints) {
  const thresholds = {
    'http_req_duration{phase:test}': [`p(95)<${P95_MS}`],
    'http_req_failed{phase:test}': [`rate<${MAX_ERROR_RATE}`],
    checks: ['rate>0.99'],
  };
  for (const endpoint of endpoints) {
    thresholds[`http_req_duration{phase:test,name:${endpoint}}`] = [`p(95)<${P95_MS}`];
    thresholds[`http_req_failed{phase:test,name:${endpoint}}`] = [`rate<${MAX_ERROR_RATE}`];
  }
  return thresholds;
}

export const SUMMARY_TREND_STATS = ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)', 'count'];
