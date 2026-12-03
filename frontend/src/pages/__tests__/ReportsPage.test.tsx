import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeClient, makeWorkEntry } from '../../test/fixtures';
import { renderWithProviders } from '../../test/utils';
import ReportsPage from '../ReportsPage';

const api = vi.hoisted(() => ({
  getClients: vi.fn(),
  getClientReport: vi.fn(),
  exportClientReportCsv: vi.fn(),
  exportClientReportPdf: vi.fn(),
}));

vi.mock('../../api/client', () => ({ default: api, apiClient: api }));

const acme = makeClient({ id: 1, name: 'Acme Corp' });
const archived = makeClient({ id: 2, name: 'Old Co', archived_at: '2024-05-01T00:00:00Z' });

const report = {
  client: acme,
  workEntries: [
    makeWorkEntry({ id: 1, hours: 2, description: 'Design review' }),
    makeWorkEntry({ id: 2, hours: 4, description: null }),
  ],
  totalHours: 6,
  entryCount: 2,
};

const selectClient = async (user: ReturnType<typeof userEvent.setup>, name: RegExp) => {
  await user.click(screen.getByRole('combobox'));
  await user.click(within(screen.getByRole('listbox')).getByRole('option', { name }));
};

describe('ReportsPage', () => {
  const createObjectURL = vi.fn(() => 'blob:report');
  const revokeObjectURL = vi.fn();

  beforeEach(() => {
    api.getClients.mockReset().mockResolvedValue({ clients: [acme, archived] });
    api.getClientReport.mockReset().mockResolvedValue(report);
    api.exportClientReportCsv.mockReset().mockResolvedValue(new Blob(['csv']));
    api.exportClientReportPdf.mockReset().mockResolvedValue(new Blob(['pdf']));
    createObjectURL.mockClear();
    revokeObjectURL.mockClear();
    Object.assign(window.URL, { createObjectURL, revokeObjectURL });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows a spinner while clients load', () => {
    api.getClients.mockReturnValue(new Promise(() => undefined));
    renderWithProviders(<ReportsPage />);

    expect(screen.getByRole('progressbar')).toBeInTheDocument();
  });

  it('prompts to create a client when there are none', async () => {
    api.getClients.mockResolvedValue({ clients: [] });
    renderWithProviders(<ReportsPage />);

    expect(await screen.findByText(/create at least one client/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Create Client' })).toHaveAttribute('href', '/clients');
  });

  it('lists archived clients and disables exports until one is selected', async () => {
    renderWithProviders(<ReportsPage />);
    const user = userEvent.setup();

    expect(await screen.findByText('Select a client to view their time report.')).toBeInTheDocument();
    expect(api.getClients).toHaveBeenCalledWith(true);
    expect(api.getClientReport).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Export as CSV' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Export as PDF' })).toBeDisabled();

    await user.click(screen.getByRole('combobox'));
    expect(screen.getByRole('option', { name: 'Old Co (Archived)' })).toBeInTheDocument();
  });

  it('labels duplicate client names with their ids', async () => {
    api.getClients.mockResolvedValue({ clients: [acme, makeClient({ id: 3, name: ' Acme   Corp ' })] });
    renderWithProviders(<ReportsPage />);
    const user = userEvent.setup();

    await user.click(await screen.findByRole('combobox'));

    expect(screen.getByRole('option', { name: 'Acme Corp (#1)' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /\(#3\)/ })).toBeInTheDocument();
  });

  it('shows the report for the selected client', async () => {
    renderWithProviders(<ReportsPage />);
    const user = userEvent.setup();
    await screen.findByRole('combobox');

    await selectClient(user, /Acme Corp/);

    expect(await screen.findByText('6.00')).toBeInTheDocument();
    expect(screen.getByText('3.00')).toBeInTheDocument();
    expect(screen.getByText('Design review')).toBeInTheDocument();
    expect(screen.getByText('No description')).toBeInTheDocument();
    expect(api.getClientReport).toHaveBeenCalledWith(1);
  });

  it('shows a spinner while the report loads', async () => {
    api.getClientReport.mockReturnValue(new Promise(() => undefined));
    renderWithProviders(<ReportsPage />);
    const user = userEvent.setup();
    await screen.findByRole('combobox');

    await selectClient(user, /Acme Corp/);

    expect(await screen.findByRole('progressbar')).toBeInTheDocument();
  });

  it('shows an empty report and a zero average', async () => {
    api.getClientReport.mockResolvedValue({ ...report, workEntries: [], totalHours: 0, entryCount: 0 });
    renderWithProviders(<ReportsPage />);
    const user = userEvent.setup();
    await screen.findByRole('combobox');

    await selectClient(user, /Acme Corp/);

    expect(await screen.findByText('No work entries found for this client.')).toBeInTheDocument();
    expect(screen.getAllByText('0.00')).toHaveLength(2);
  });

  it.each([
    ['CSV', 'exportClientReportCsv', '.csv'],
    ['PDF', 'exportClientReportPdf', '.pdf'],
  ] as const)('downloads the %s export', async (label, method, extension) => {
    const appendChild = vi.spyOn(document.body, 'appendChild');
    renderWithProviders(<ReportsPage />);
    const user = userEvent.setup();
    await screen.findByRole('combobox');
    await selectClient(user, /Acme Corp/);
    await screen.findByText('6.00');

    await user.click(screen.getByRole('button', { name: `Export as ${label}` }));

    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith('blob:report'));
    expect(api[method]).toHaveBeenCalledWith(1);
    const anchor = appendChild.mock.calls.map(([node]) => node).find((node) => node instanceof HTMLAnchorElement);
    expect(anchor).toBeInstanceOf(HTMLAnchorElement);
    expect((anchor as HTMLAnchorElement).download).toMatch(new RegExp(`^Acme_Corp_report_\\d{4}-\\d{2}-\\d{2}\\${extension}$`));
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalled();
  });

  it.each([
    ['CSV', 'exportClientReportCsv'],
    ['PDF', 'exportClientReportPdf'],
  ] as const)('shows a dismissible error when the %s export fails', async (label, method) => {
    api[method].mockRejectedValue(new Error('boom'));
    renderWithProviders(<ReportsPage />);
    const user = userEvent.setup();
    await screen.findByRole('combobox');
    await selectClient(user, /Acme Corp/);
    await screen.findByText('6.00');

    await user.click(screen.getByRole('button', { name: `Export as ${label}` }));

    const alert = await screen.findByText(`Failed to export ${label} report`);
    expect(alert).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /close/i }));
    expect(screen.queryByText(`Failed to export ${label} report`)).not.toBeInTheDocument();
  });
});
