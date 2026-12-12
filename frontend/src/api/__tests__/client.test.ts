import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const instance = {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
    interceptors: {
      request: { use: vi.fn() },
      response: { use: vi.fn() },
    },
  };
  return { instance, create: vi.fn(() => instance) };
});

vi.mock('axios', () => ({ default: { create: mocks.create } }));

import apiClient, { apiClient as namedClient } from '../client';

const { instance } = mocks;
const [requestFulfilled, requestRejected] = instance.interceptors.request.use.mock.calls[0];
const [responseFulfilled, responseRejected] = instance.interceptors.response.use.mock.calls[0];

describe('apiClient', () => {
  beforeEach(() => {
    localStorage.clear();
    for (const method of [instance.get, instance.post, instance.put, instance.delete]) {
      method.mockReset();
      method.mockResolvedValue({ data: { ok: true } });
    }
  });

  it('creates a JSON axios instance relative to the current origin', () => {
    expect(namedClient).toBe(apiClient);
    expect(mocks.create).toHaveBeenCalledWith({
      baseURL: '',
      timeout: 10000,
      headers: { 'Content-Type': 'application/json' },
    });
  });

  describe('request interceptor', () => {
    it('adds the stored email as the x-user-email header', () => {
      localStorage.setItem('userEmail', 'alice@example.com');
      const config = requestFulfilled({ headers: {} });
      expect(config.headers['x-user-email']).toBe('alice@example.com');
    });

    it('leaves headers untouched when no email is stored', () => {
      const config = requestFulfilled({ headers: {} });
      expect(config.headers).not.toHaveProperty('x-user-email');
    });

    it('propagates request errors', async () => {
      const error = new Error('bad request config');
      await expect(requestRejected(error)).rejects.toBe(error);
    });
  });

  describe('response interceptor', () => {
    beforeEach(() => {
      // jsdom cannot navigate, so stand in a plain object for window.location
      vi.stubGlobal('location', { href: 'http://localhost:3000/dashboard' });
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('passes successful responses through', () => {
      const response = { data: 'x' };
      expect(responseFulfilled(response)).toBe(response);
    });

    it('clears the stored email on 401 and rejects', async () => {
      localStorage.setItem('userEmail', 'alice@example.com');
      const error = { response: { status: 401 } };
      await expect(responseRejected(error)).rejects.toBe(error);
      expect(localStorage.getItem('userEmail')).toBeNull();
      expect(window.location.href).toBe('/login');
    });

    it('keeps the stored email on other errors', async () => {
      localStorage.setItem('userEmail', 'alice@example.com');
      const error = { response: { status: 500 } };
      await expect(responseRejected(error)).rejects.toBe(error);
      expect(localStorage.getItem('userEmail')).toBe('alice@example.com');
      expect(window.location.href).toBe('http://localhost:3000/dashboard');
    });

    it('handles errors without a response', async () => {
      const error = new Error('network down');
      await expect(responseRejected(error)).rejects.toBe(error);
    });
  });

  it.each([
    ['login', () => apiClient.login('a@b.test'), 'post', ['/api/auth/login', { email: 'a@b.test' }]],
    ['getCurrentUser', () => apiClient.getCurrentUser(), 'get', ['/api/auth/me']],
    ['getClients', () => apiClient.getClients(), 'get', ['/api/clients', { params: {} }]],
    ['getClients (archived)', () => apiClient.getClients(true), 'get', ['/api/clients', { params: { includeArchived: 'true' } }]],
    ['getClient', () => apiClient.getClient(3), 'get', ['/api/clients/3']],
    ['createClient', () => apiClient.createClient({ name: 'New' }), 'post', ['/api/clients', { name: 'New' }]],
    ['updateClient', () => apiClient.updateClient(3, { name: 'Renamed' }), 'put', ['/api/clients/3', { name: 'Renamed' }]],
    ['archiveClient', () => apiClient.archiveClient(3), 'delete', ['/api/clients/3']],
    ['archiveAllClients', () => apiClient.archiveAllClients(), 'delete', ['/api/clients']],
    ['restoreClient', () => apiClient.restoreClient(3), 'post', ['/api/clients/3/restore']],
    ['getWorkEntries', () => apiClient.getWorkEntries(), 'get', ['/api/work-entries', { params: {} }]],
    ['getWorkEntries (client)', () => apiClient.getWorkEntries(4), 'get', ['/api/work-entries', { params: { clientId: 4 } }]],
    ['getWorkEntry', () => apiClient.getWorkEntry(5), 'get', ['/api/work-entries/5']],
    [
      'createWorkEntry',
      () => apiClient.createWorkEntry({ clientId: 1, hours: 2, date: '2024-01-01' }),
      'post',
      ['/api/work-entries', { clientId: 1, hours: 2, date: '2024-01-01' }],
    ],
    ['updateWorkEntry', () => apiClient.updateWorkEntry(5, { hours: 3 }), 'put', ['/api/work-entries/5', { hours: 3 }]],
    ['deleteWorkEntry', () => apiClient.deleteWorkEntry(5), 'delete', ['/api/work-entries/5']],
    ['categorizeWorkEntry', () => apiClient.categorizeWorkEntry(5), 'post', ['/api/work-entries/5/categorize', undefined, { timeout: 30000 }]],
    ['getProjects', () => apiClient.getProjects(), 'get', ['/api/projects']],
    [
      'createProject',
      () => apiClient.createProject({ name: 'P', clientId: 1, startDate: '2024-01-01' }),
      'post',
      ['/api/projects', { name: 'P', clientId: 1, startDate: '2024-01-01' }],
    ],
    ['updateProject', () => apiClient.updateProject(6, { status: 'completed' }), 'put', ['/api/projects/6', { status: 'completed' }]],
    ['deleteProject', () => apiClient.deleteProject(6), 'delete', ['/api/projects/6']],
    ['getClientReport', () => apiClient.getClientReport(7), 'get', ['/api/reports/client/7']],
    ['exportClientReportCsv', () => apiClient.exportClientReportCsv(7), 'get', ['/api/reports/export/csv/7', { responseType: 'blob' }]],
    ['exportClientReportPdf', () => apiClient.exportClientReportPdf(7), 'get', ['/api/reports/export/pdf/7', { responseType: 'blob' }]],
    ['healthCheck', () => apiClient.healthCheck(), 'get', ['/health']],
  ] as const)('%s calls the expected endpoint and returns response data', async (_name, call, method, args) => {
    await expect(call()).resolves.toEqual({ ok: true });
    expect(instance[method]).toHaveBeenCalledWith(...args);
  });
});
