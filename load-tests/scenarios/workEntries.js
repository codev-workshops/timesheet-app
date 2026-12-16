// Work entry creation: log time against a shared client, then list, read,
// edit and duplicate it. The duplicate is deleted; the original is kept, so
// each user's timesheet grows during the run as it would in real use.
import { check, group } from 'k6';
import { ENDPOINTS, userEmail, get, post, put, del, json, checkStatus, think, randomInt, isoDate } from '../lib/api.js';
import { buildThresholds, rampingScenario, SUMMARY_TREND_STATS } from '../lib/config.js';
import { seed } from '../lib/seed.js';
import { summaryHandler } from '../lib/summary.js';

export const WORK_ENTRY_ENDPOINTS = [
  ENDPOINTS.createWorkEntry, ENDPOINTS.listWorkEntries, ENDPOINTS.getWorkEntry,
  ENDPOINTS.updateWorkEntry, ENDPOINTS.duplicateWorkEntry, ENDPOINTS.deleteWorkEntry,
];
export const WORK_ENTRY_PEAK_VUS = 10;

export function workEntryFlow(data) {
  const email = userEmail(`worker-${data.runId}`, __VU);
  const clientId = data.workClientId;
  let entryId;

  group('create work entry', () => {
    const res = post('/api/work-entries', {
      clientId,
      hours: randomInt(1, 16) / 2,
      description: `Feature work, iteration ${__ITER}`,
      date: isoDate(randomInt(0, 27)),
    }, email, ENDPOINTS.createWorkEntry);
    checkStatus(res, 201, 'create work entry');
    entryId = json(res, 'workEntry.id');
    check(entryId, { 'created work entry has id': (id) => Boolean(id) });
  });
  if (!entryId) return;
  think();

  group('list work entries', () => {
    let res = get('/api/work-entries', email, ENDPOINTS.listWorkEntries);
    checkStatus(res, 200, 'list work entries');
    check(res, { 'new entry is listed': (r) => (json(r, 'workEntries') || []).some((e) => e.id === entryId) });

    res = get(`/api/work-entries?clientId=${clientId}`, email, ENDPOINTS.listWorkEntries);
    checkStatus(res, 200, 'list work entries by client');
  });

  group('read and edit work entry', () => {
    let res = get(`/api/work-entries/${entryId}`, email, ENDPOINTS.getWorkEntry);
    checkStatus(res, 200, 'get work entry');

    res = put(`/api/work-entries/${entryId}`, {
      hours: randomInt(1, 16) / 2,
      description: `Edited: feature work, iteration ${__ITER}`,
    }, email, ENDPOINTS.updateWorkEntry);
    checkStatus(res, 200, 'update work entry');
  });
  think();

  group('duplicate and delete work entry', () => {
    let res = post(`/api/work-entries/${entryId}/duplicate`, { date: isoDate(0) }, email, ENDPOINTS.duplicateWorkEntry);
    checkStatus(res, 201, 'duplicate work entry');
    const duplicateId = json(res, 'workEntry.id');
    if (!check(duplicateId, { 'duplicated work entry has id': (id) => Boolean(id) })) return;

    res = del(`/api/work-entries/${duplicateId}`, email, ENDPOINTS.deleteWorkEntry);
    checkStatus(res, 200, 'delete work entry');
  });
  think();
}

export function setup() {
  return seed();
}

export const options = {
  scenarios: { workEntries: rampingScenario('workEntryFlow', WORK_ENTRY_PEAK_VUS) },
  thresholds: buildThresholds(WORK_ENTRY_ENDPOINTS),
  summaryTrendStats: SUMMARY_TREND_STATS,
};

export const handleSummary = summaryHandler('work-entries');
