export const BASE_URL = __ENV.BASE_URL || 'http://localhost:3001';
export const LOAD_PROFILE = (__ENV.LOAD_PROFILE || 'load').toLowerCase();

export const PROFILES = {
  smoke: [
    { duration: '5s', target: 2 },
    { duration: '10s', target: 2 },
    { duration: '5s', target: 0 },
  ],
  load: [
    { duration: '20s', target: 20 }, // ramp-up
    { duration: '40s', target: 20 }, // sustained load
    { duration: '15s', target: 0 },  // ramp-down
  ],
  stress: [
    { duration: '15s', target: 25 },
    { duration: '20s', target: 50 },
    { duration: '20s', target: 100 },
    { duration: '20s', target: 100 },
    { duration: '15s', target: 0 },
  ],
};

export function getStages(profileName = LOAD_PROFILE) {
  return PROFILES[profileName] || PROFILES.load;
}

export const DEFAULT_THRESHOLDS = {
  http_req_duration: ['p(95)<500'],
  http_req_failed: ['rate<0.01'],
  checks: ['rate>0.99'],
};
