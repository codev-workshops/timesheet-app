// Client CRUD: list, create, read, update, archive and restore a shared
// client, then archive it again so the active client list stays bounded.
import { check, group } from 'k6';
import { ENDPOINTS, userEmail, get, post, put, del, json, checkStatus, think } from '../lib/api.js';
import { buildThresholds, rampingScenario, SUMMARY_TREND_STATS } from '../lib/config.js';
import { summaryHandler } from '../lib/summary.js';

export const CLIENT_ENDPOINTS = [
  ENDPOINTS.listClients, ENDPOINTS.createClient, ENDPOINTS.getClient,
  ENDPOINTS.updateClient, ENDPOINTS.archiveClient, ENDPOINTS.restoreClient,
];
export const CLIENT_PEAK_VUS = 5;

export function clientCrud() {
  const email = userEmail('clients', __VU);
  let clientId;

  group('list clients', () => {
    const res = get('/api/clients', email, ENDPOINTS.listClients);
    checkStatus(res, 200, 'list clients');
    check(res, { 'clients is an array': (r) => Array.isArray(json(r, 'clients')) });
  });
  think();

  group('create client', () => {
    const res = post('/api/clients', {
      name: `k6 Client ${__VU}-${__ITER}`,
      description: 'Created by the k6 client CRUD scenario',
      department: 'Engineering',
      email: `contact-${__VU}@loadtest.example.com`,
    }, email, ENDPOINTS.createClient);
    checkStatus(res, 201, 'create client');
    clientId = json(res, 'client.id');
    check(clientId, { 'created client has id': (id) => Boolean(id) });
  });
  if (!clientId) return;
  think();

  group('read client', () => {
    const res = get(`/api/clients/${clientId}`, email, ENDPOINTS.getClient);
    checkStatus(res, 200, 'get client');
    check(res, { 'client id matches': (r) => json(r, 'client.id') === clientId });
  });

  group('update client', () => {
    const res = put(`/api/clients/${clientId}`, {
      description: `Updated at iteration ${__ITER}`,
      department: 'Consulting',
    }, email, ENDPOINTS.updateClient);
    checkStatus(res, 200, 'update client');
    check(res, { 'department updated': (r) => json(r, 'client.department') === 'Consulting' });
  });
  think();

  group('archive and restore client', () => {
    let res = del(`/api/clients/${clientId}`, email, ENDPOINTS.archiveClient);
    checkStatus(res, 200, 'archive client');
    check(res, { 'client archived': (r) => Boolean(json(r, 'client.archived_at')) });

    res = post(`/api/clients/${clientId}/restore`, null, email, ENDPOINTS.restoreClient);
    checkStatus(res, 200, 'restore client');
    check(res, { 'client restored': (r) => json(r, 'client.archived_at') === null });

    res = del(`/api/clients/${clientId}`, email, ENDPOINTS.archiveClient);
    checkStatus(res, 200, 'archive client');
  });
  think();
}

export const options = {
  scenarios: { clients: rampingScenario('clientCrud', CLIENT_PEAK_VUS) },
  thresholds: buildThresholds(CLIENT_ENDPOINTS),
  summaryTrendStats: SUMMARY_TREND_STATS,
};

export const handleSummary = summaryHandler('clients');
