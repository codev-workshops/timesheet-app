import type { Client, Project, WorkEntry } from '../types/api';

export const makeClient = (overrides: Partial<Client> = {}): Client => ({
  id: 1,
  name: 'Acme Corp',
  description: 'Main client',
  department: 'Engineering',
  email: 'contact@acme.test',
  archived_at: null,
  created_at: '2024-01-15T10:00:00Z',
  updated_at: '2024-01-15T10:00:00Z',
  ...overrides,
});

export const makeWorkEntry = (overrides: Partial<WorkEntry> = {}): WorkEntry => ({
  id: 1,
  client_id: 1,
  client_name: 'Acme Corp',
  hours: 2.5,
  description: 'Feature work',
  date: '2024-02-01',
  created_at: '2024-02-01T10:00:00Z',
  updated_at: '2024-02-01T10:00:00Z',
  ...overrides,
});

export const makeProject = (overrides: Partial<Project> = {}): Project => ({
  id: 1,
  name: 'Website Redesign',
  description: 'New marketing site',
  client_id: 1,
  client_name: 'Acme Corp',
  start_date: '2024-03-01',
  status: 'active',
  created_at: '2024-03-01T10:00:00Z',
  updated_at: '2024-03-01T10:00:00Z',
  ...overrides,
});

export const apiError = (error?: string, details?: string[]) => ({
  response: { data: { error, details } },
});
