// Thin HTTP client for the timesheet-app API. Every request is tagged with a
// templated `name` (e.g. "GET /api/clients/:id") so metrics group by endpoint.
import http from 'k6/http';
import { check, sleep } from 'k6';
import { BASE_URL, THINK_TIME } from './config.js';

export const ENDPOINTS = {
  login: 'POST /api/auth/login',
  me: 'GET /api/auth/me',
  meUnauthenticated: 'GET /api/auth/me (no header)',
  listClients: 'GET /api/clients',
  getClient: 'GET /api/clients/:id',
  createClient: 'POST /api/clients',
  updateClient: 'PUT /api/clients/:id',
  archiveClient: 'DELETE /api/clients/:id',
  restoreClient: 'POST /api/clients/:id/restore',
  listWorkEntries: 'GET /api/work-entries',
  getWorkEntry: 'GET /api/work-entries/:id',
  createWorkEntry: 'POST /api/work-entries',
  updateWorkEntry: 'PUT /api/work-entries/:id',
  duplicateWorkEntry: 'POST /api/work-entries/:id/duplicate',
  deleteWorkEntry: 'DELETE /api/work-entries/:id',
  report: 'GET /api/reports/client/:clientId',
  exportCsv: 'GET /api/reports/export/csv/:clientId',
  exportPdf: 'GET /api/reports/export/pdf/:clientId',
};

export function userEmail(prefix, id) {
  return `k6-${prefix}-${id}@loadtest.example.com`;
}

function params(email, name, extra = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (email) {
    headers['x-user-email'] = email;
  }
  return {
    headers,
    tags: { name, phase: extra.phase || 'test' },
    ...(extra.responseCallback ? { responseCallback: extra.responseCallback } : {}),
  };
}

export function get(path, email, name, extra) {
  return http.get(`${BASE_URL}${path}`, params(email, name, extra));
}

export function post(path, body, email, name, extra) {
  return http.post(`${BASE_URL}${path}`, JSON.stringify(body ?? {}), params(email, name, extra));
}

export function put(path, body, email, name, extra) {
  return http.put(`${BASE_URL}${path}`, JSON.stringify(body), params(email, name, extra));
}

export function del(path, email, name, extra) {
  return http.del(`${BASE_URL}${path}`, null, params(email, name, extra));
}

export function json(res, selector) {
  try {
    return res.json(selector);
  } catch {
    return undefined;
  }
}

export function checkStatus(res, expected, label) {
  return check(res, { [`${label} -> ${expected}`]: (r) => r.status === expected });
}

export function think() {
  sleep(THINK_TIME.min + Math.random() * (THINK_TIME.max - THINK_TIME.min));
}

export function randomInt(min, max) {
  return min + Math.floor(Math.random() * (max - min + 1));
}

// YYYY-MM-DD for a day `daysAgo` before today (UTC).
export function isoDate(daysAgo = 0) {
  const d = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}
