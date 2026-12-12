// Full suite: runs all four user flows concurrently as one mixed workload
// (auth 5, clients 5, work entries 10, reports 5 peak VUs at the load profile).
import { buildThresholds, rampingScenario, SUMMARY_TREND_STATS } from './lib/config.js';
import { seed } from './lib/seed.js';
import { summaryHandler } from './lib/summary.js';
import { authFlow, AUTH_ENDPOINTS, AUTH_PEAK_VUS } from './scenarios/auth.js';
import { clientCrud, CLIENT_ENDPOINTS, CLIENT_PEAK_VUS } from './scenarios/clients.js';
import { workEntryFlow, WORK_ENTRY_ENDPOINTS, WORK_ENTRY_PEAK_VUS } from './scenarios/workEntries.js';
import { reportFlow, REPORT_ENDPOINTS, REPORT_PEAK_VUS } from './scenarios/reports.js';

export { authFlow, clientCrud, workEntryFlow, reportFlow };

export const options = {
  scenarios: {
    auth: rampingScenario('authFlow', AUTH_PEAK_VUS),
    clients: rampingScenario('clientCrud', CLIENT_PEAK_VUS),
    workEntries: rampingScenario('workEntryFlow', WORK_ENTRY_PEAK_VUS),
    reports: rampingScenario('reportFlow', REPORT_PEAK_VUS),
  },
  thresholds: buildThresholds([
    ...AUTH_ENDPOINTS, ...CLIENT_ENDPOINTS, ...WORK_ENTRY_ENDPOINTS, ...REPORT_ENDPOINTS,
  ]),
  summaryTrendStats: SUMMARY_TREND_STATS,
};

export function setup() {
  return seed();
}

export const handleSummary = summaryHandler('suite');
