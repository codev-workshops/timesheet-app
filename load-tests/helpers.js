import http from 'k6/http';
import { check } from 'k6';
import { BASE_URL } from './config.js';

export function vuEmail(vuId, prefix = 'vu') {
  return `${prefix}-${vuId}@example.com`;
}

export function authHeaders(email) {
  return {
    'Content-Type': 'application/json',
    'x-user-email': email,
  };
}

export function login(email) {
  const res = http.post(
    `${BASE_URL}/api/auth/login`,
    JSON.stringify({ email }),
    {
      headers: { 'Content-Type': 'application/json' },
      tags: { endpoint: 'auth_login' },
    }
  );
  check(res, {
    'login status is 200 or 201': (r) => r.status === 200 || r.status === 201,
    'login returns user email': (r) => r.json('user.email') === email,
  });
  return res;
}

export function getCurrentUser(email) {
  const res = http.get(`${BASE_URL}/api/auth/me`, {
    headers: authHeaders(email),
    tags: { endpoint: 'auth_me' },
  });
  check(res, {
    'auth/me status is 200': (r) => r.status === 200,
    'auth/me returns user email': (r) => r.json('user.email') === email,
  });
  return res;
}

export function createClient(email, nameSuffix) {
  const payload = {
    name: `Client ${nameSuffix}`,
    description: `Load test client ${nameSuffix}`,
    department: 'Engineering',
    email: `contact-${nameSuffix.toLowerCase().replace(/[^a-z0-9]/g, '')}@example.com`,
  };
  const res = http.post(`${BASE_URL}/api/clients`, JSON.stringify(payload), {
    headers: authHeaders(email),
    tags: { endpoint: 'clients_create' },
  });
  check(res, {
    'create client status is 201': (r) => r.status === 201,
    'create client returns id': (r) => Boolean(r.json('client.id')),
  });
  return { res, client: res.status === 201 ? res.json('client') : null };
}

export function listClients(email) {
  const res = http.get(`${BASE_URL}/api/clients`, {
    headers: authHeaders(email),
    tags: { endpoint: 'clients_list' },
  });
  check(res, {
    'list clients status is 200': (r) => r.status === 200,
    'list clients returns array': (r) => Array.isArray(r.json('clients')),
  });
  return res;
}

export function getClient(email, clientId) {
  const res = http.get(`${BASE_URL}/api/clients/${clientId}`, {
    headers: authHeaders(email),
    tags: { endpoint: 'clients_get' },
  });
  check(res, {
    'get client status is 200': (r) => r.status === 200,
    'get client id matches': (r) => r.json('client.id') === clientId,
  });
  return res;
}

export function updateClient(email, clientId, updates) {
  const res = http.put(
    `${BASE_URL}/api/clients/${clientId}`,
    JSON.stringify(updates),
    {
      headers: authHeaders(email),
      tags: { endpoint: 'clients_update' },
    }
  );
  check(res, {
    'update client status is 200': (r) => r.status === 200,
    'update client returns client': (r) => r.json('client.id') === clientId,
  });
  return res;
}

export function deleteClient(email, clientId) {
  const res = http.del(`${BASE_URL}/api/clients/${clientId}`, null, {
    headers: authHeaders(email),
    tags: { endpoint: 'clients_delete' },
  });
  check(res, {
    'delete client status is 200': (r) => r.status === 200,
  });
  return res;
}

export function createWorkEntry(email, clientId, dayOffset = 0) {
  const date = new Date(Date.now() - dayOffset * 86400000)
    .toISOString()
    .slice(0, 10);
  const hours = Number((1 + ((dayOffset % 7) * 0.5 + 0.5)).toFixed(2));
  const payload = {
    clientId,
    hours,
    description: `Load test work entry (day -${dayOffset})`,
    date,
  };
  const res = http.post(`${BASE_URL}/api/work-entries`, JSON.stringify(payload), {
    headers: authHeaders(email),
    tags: { endpoint: 'work_entries_create' },
  });
  check(res, {
    'create work entry status is 201': (r) => r.status === 201,
    'create work entry returns id': (r) => Boolean(r.json('workEntry.id')),
  });
  return { res, workEntry: res.status === 201 ? res.json('workEntry') : null };
}

export function listWorkEntries(email, clientId = null) {
  const url = clientId
    ? `${BASE_URL}/api/work-entries?clientId=${clientId}`
    : `${BASE_URL}/api/work-entries`;
  const res = http.get(url, {
    headers: authHeaders(email),
    tags: { endpoint: 'work_entries_list' },
  });
  check(res, {
    'list work entries status is 200': (r) => r.status === 200,
    'list work entries returns array': (r) => Array.isArray(r.json('workEntries')),
  });
  return res;
}

export function getClientReport(email, clientId) {
  const res = http.get(`${BASE_URL}/api/reports/client/${clientId}`, {
    headers: authHeaders(email),
    tags: { endpoint: 'reports_json' },
  });
  check(res, {
    'client report status is 200': (r) => r.status === 200,
    'client report has totalHours': (r) => typeof r.json('totalHours') === 'number',
  });
  return res;
}

export function exportClientCsv(email, clientId) {
  const res = http.get(`${BASE_URL}/api/reports/export/csv/${clientId}`, {
    headers: authHeaders(email),
    tags: { endpoint: 'reports_csv' },
  });
  check(res, {
    'csv export status is 200': (r) => r.status === 200,
    'csv export has header row': (r) =>
      typeof r.body === 'string' && r.body.includes('Date,Hours,Description'),
  });
  return res;
}

export function exportClientPdf(email, clientId) {
  const res = http.get(`${BASE_URL}/api/reports/export/pdf/${clientId}`, {
    headers: authHeaders(email),
    responseType: 'binary',
    tags: { endpoint: 'reports_pdf' },
  });
  check(res, {
    'pdf export status is 200': (r) => r.status === 200,
    'pdf export content-type is application/pdf': (r) =>
      String(r.headers['Content-Type'] || '').includes('application/pdf'),
    'pdf export has body': (r) => r.body && r.body.byteLength > 100,
  });
  return res;
}
