import { screen } from '@testing-library/react';
import { axe } from 'jest-axe';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Layout from '../components/Layout';
import ClientsPage from '../pages/ClientsPage';
import DashboardPage from '../pages/DashboardPage';
import LoginPage from '../pages/LoginPage';
import ProjectsPage from '../pages/ProjectsPage';
import ReportsPage from '../pages/ReportsPage';
import WorkEntriesPage from '../pages/WorkEntriesPage';
import { makeClient, makeProject, makeWorkEntry } from '../test/fixtures';
import { renderWithProviders } from '../test/utils';

const api = vi.hoisted(() => ({
  getClients: vi.fn(),
  getProjects: vi.fn(),
  getWorkEntries: vi.fn(),
  getClientReport: vi.fn(),
  createClient: vi.fn(),
  updateClient: vi.fn(),
  archiveClient: vi.fn(),
  archiveAllClients: vi.fn(),
  restoreClient: vi.fn(),
  createProject: vi.fn(),
  updateProject: vi.fn(),
  deleteProject: vi.fn(),
  createWorkEntry: vi.fn(),
  updateWorkEntry: vi.fn(),
  deleteWorkEntry: vi.fn(),
  categorizeWorkEntry: vi.fn(),
  exportClientReportCsv: vi.fn(),
  exportClientReportPdf: vi.fn(),
}));

vi.mock('../api/client', () => ({ default: api, apiClient: api }));
vi.mock('@mui/x-date-pickers/DatePicker', async () => {
  const { MockDatePicker } = await import('../test/datePickerMock');
  return { DatePicker: MockDatePicker };
});

const client = makeClient({ id: 1, name: 'Acme Corp' });
const archivedClient = makeClient({ id: 2, name: 'Old Corp', archived_at: '2024-05-01T00:00:00Z' });
const activeProject = makeProject({ id: 10, name: 'Website Redesign', status: 'active' });
const onHoldProject = makeProject({ id: 11, name: 'Legacy Migration', status: 'on-hold', description: null });
const workEntry = makeWorkEntry({
  id: 20,
  client_id: 1,
  client_name: 'Acme Corp',
  hours: 4.5,
  description: 'Implemented API endpoints',
  category: 'Development',
  summary: 'Built REST API',
});

describe('Accessibility (jest-axe)', () => {
  beforeEach(() => {
    api.getClients.mockReset().mockResolvedValue({ clients: [client, archivedClient] });
    api.getProjects.mockReset().mockResolvedValue({ projects: [activeProject, onHoldProject] });
    api.getWorkEntries.mockReset().mockResolvedValue({ workEntries: [workEntry] });
    api.getClientReport.mockReset().mockResolvedValue({
      client,
      totalHours: 4.5,
      entryCount: 1,
      workEntries: [workEntry],
    });
  });

  it('LoginPage has no axe violations', async () => {
    const { container } = renderWithProviders(<LoginPage />, {
      route: '/login',
      auth: { isAuthenticated: false, user: null },
    });
    expect(await axe(container)).toHaveNoViolations();
  });

  it('Layout has no axe violations', async () => {
    const { container } = renderWithProviders(
      <Layout>
        <div>Page body content</div>
      </Layout>,
      { route: '/dashboard' },
    );
    expect(await axe(container)).toHaveNoViolations();
  });

  it('DashboardPage has no axe violations', async () => {
    const { container } = renderWithProviders(<DashboardPage />, { route: '/dashboard' });
    await screen.findByText('Implemented API endpoints');
    expect(await axe(container)).toHaveNoViolations();
  });

  it('ClientsPage has no axe violations', async () => {
    const { container } = renderWithProviders(<ClientsPage />, { route: '/clients' });
    await screen.findByText('Acme Corp');
    expect(await axe(container)).toHaveNoViolations();
  });

  it('ProjectsPage has no axe violations', async () => {
    const { container } = renderWithProviders(<ProjectsPage />, { route: '/projects' });
    await screen.findByText('Website Redesign');
    expect(await axe(container)).toHaveNoViolations();
  });

  it('WorkEntriesPage has no axe violations', async () => {
    const { container } = renderWithProviders(<WorkEntriesPage />, { route: '/work-entries' });
    await screen.findByText('Implemented API endpoints');
    expect(await axe(container)).toHaveNoViolations();
  });

  it('ReportsPage has no axe violations', async () => {
    const { container } = renderWithProviders(<ReportsPage />, { route: '/reports' });
    await screen.findByText('Select a client to view their time report.');
    expect(await axe(container)).toHaveNoViolations();
  });
});
