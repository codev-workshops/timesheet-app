import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AxiosHeaders, type InternalAxiosRequestConfig } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import apiClient, { ApiClient } from '../api/client';
import type { ClientReport, PredictionAccuracy } from '../types/api';
import ReportsPage from './ReportsPage';

const clients = [{ id: 7, name: 'Synthetic Seven' }, { id: 2, name: 'Synthetic Two' }];
const accuracy: PredictionAccuracy = {
  count: 5, mae: 0.3, withinHalfHourRate: 0.8, toleranceHours: 0.5, modelVersion: null,
  byClient: [
    { clientId: 2, count: 2, mae: 0.125, withinHalfHourRate: 1 },
    { clientId: 7, count: 2, mae: 0.455, withinHalfHourRate: 0.5 },
    { clientId: 11, count: 1, mae: 0.3, withinHalfHourRate: 1 },
  ],
};
const report: ClientReport = {
  client: { id: 7, name: 'Synthetic Seven' },
  totalHours: 6.5,
  entryCount: 3,
  workEntries: [
    { id: 1, hours: 3, description: 'Synthetic a', date: '2024-02-29', created_at: '2024-03-01 10:00:00', updated_at: '2024-03-01 10:00:00',
      predicted_hours: 2.5, prediction_model_version: 'cod10-01f21ac1f5b4' },
    { id: 2, hours: 2, description: 'Synthetic b', date: '2024-02-28', created_at: '2024-03-01 10:00:00', updated_at: '2024-03-01 10:00:00',
      predicted_hours: null, prediction_model_version: null },
    { id: 3, hours: 1.5, description: 'Synthetic c', date: '2024-02-27', created_at: '2024-03-01 10:00:00', updated_at: '2024-03-01 10:00:00' },
  ],
};
let queryClient: QueryClient;

function renderReports() {
  render(<QueryClientProvider client={queryClient}><ReportsPage /></QueryClientProvider>);
}

async function selectClient(name: string) {
  fireEvent.mouseDown(await screen.findByRole('combobox'));
  fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name }));
}

function breakdown() {
  return within(screen.getByRole('region', { name: 'Predicted vs actual by client' }));
}

async function findBreakdown() {
  return within(await screen.findByRole('region', { name: 'Predicted vs actual by client' }));
}

function viaTransport(body: unknown) {
  const client = new ApiClient(async (config: InternalAxiosRequestConfig) =>
    ({ data: body, status: 200, statusText: '', headers: new AxiosHeaders(), config }));
  return () => client.getPredictionAccuracy();
}

beforeEach(() => {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.spyOn(apiClient, 'getClients').mockResolvedValue({ clients });
  vi.spyOn(apiClient, 'getClientReport').mockResolvedValue(report);
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.restoreAllMocks();
});

describe('QE06: Reports', () => {
  it('adds a Predicted column with two decimals or an em dash, leaving Hours and totals unchanged', async () => {
    vi.spyOn(apiClient, 'getPredictionAccuracy').mockResolvedValue(accuracy);
    renderReports();
    await selectClient('Synthetic Seven');
    const header = await screen.findByRole('columnheader', { name: 'Predicted' });
    const reportTable = within(header.closest('table') as HTMLElement);
    const rows = reportTable.getAllByRole('row').slice(1);
    expect(rows.map(row => within(row).getAllByRole('cell').slice(0, 4).map(cell => cell.textContent))).toStrictEqual([
      ['02/29/2024', '3 hours', '2.50h', 'Synthetic a'],
      ['02/28/2024', '2 hours', '—', 'Synthetic b'],
      ['02/27/2024', '1.5 hours', '—', 'Synthetic c'],
    ]);
    expect(screen.getByText('6.50')).toBeTruthy();
  });

  it('renders the breakdown from byClient in received order with names, unknown client and selection', async () => {
    const getReport = vi.mocked(apiClient.getClientReport);
    vi.spyOn(apiClient, 'getPredictionAccuracy').mockResolvedValue(accuracy);
    renderReports();
    await selectClient('Synthetic Seven');
    await breakdown().findByText('Unknown client');
    const rows = breakdown().getAllByRole('row').slice(1);
    expect(rows.map(row => within(row).getAllByRole('cell').map(cell => cell.textContent))).toStrictEqual([
      ['Synthetic Two', '2', '0.13h', '100%'],
      ['Synthetic SevenSelected', '2', '0.46h', '50%'],
      ['Unknown client', '1', '0.30h', '100%'],
    ]);
    expect(rows[1].getAttribute('aria-selected')).toBe('true');
    expect(rows[0].getAttribute('aria-selected')).toBe('false');
    expect(breakdown().getByRole('columnheader', { name: 'Within ±0.5h' })).toBeTruthy();
    expect(breakdown().getByRole('columnheader', { name: 'Entries with predictions' })).toBeTruthy();
    expect(getReport).toHaveBeenCalledWith(7);
  });

  it('shows the empty breakdown', async () => {
    vi.spyOn(apiClient, 'getPredictionAccuracy').mockResolvedValue({
      count: 0, mae: null, withinHalfHourRate: null, toleranceHours: 0.5, modelVersion: null, byClient: [],
    });
    renderReports();
    expect(await (await findBreakdown()).findByText('No predictions for any client yet')).toBeTruthy();
  });

  it('shows a labelled spinner while loading', async () => {
    vi.spyOn(apiClient, 'getPredictionAccuracy').mockReturnValue(new Promise(() => {}));
    renderReports();
    await screen.findByRole('region', { name: 'Predicted vs actual by client' });
    expect(breakdown().getByRole('progressbar', { name: 'Loading prediction accuracy' })).toBeTruthy();
  });

  it.each([
    ['unsorted', { ...accuracy, byClient: [accuracy.byClient[1], accuracy.byClient[0], accuracy.byClient[2]] }],
    ['count 0 item', { ...accuracy, byClient: [{ ...accuracy.byClient[0], count: 0 }, ...accuracy.byClient.slice(1)] }],
  ])('a %s body is unavailable', async (_name, body) => {
    vi.spyOn(apiClient, 'getPredictionAccuracy').mockImplementation(viaTransport(body));
    renderReports();
    expect(await (await findBreakdown()).findByText('Prediction accuracy is unavailable')).toBeTruthy();
    expect(breakdown().queryByRole('table')).toBeNull();
  });
});

it('QE07: a failed report hides the Predicted column without crashing; the breakdown still renders', async () => {
  vi.spyOn(apiClient, 'getClientReport').mockRejectedValue(new Error('Request failed with status code 404'));
  vi.spyOn(apiClient, 'getPredictionAccuracy').mockResolvedValue(accuracy);
  renderReports();
  await selectClient('Synthetic Seven');
  expect(await screen.findByText('The client report is unavailable.')).toBeTruthy();
  expect(screen.queryByRole('columnheader', { name: 'Predicted' })).toBeNull();
  expect(await breakdown().findByText('Synthetic Two')).toBeTruthy();
});

describe('existing exports are unchanged', () => {
  it.each([
    ['CSV', 'exportClientReportCsv', '.csv'],
    ['PDF', 'exportClientReportPdf', '.pdf'],
  ] as const)('%s downloads, then reports a failure', async (label, method, extension) => {
    vi.spyOn(apiClient, 'getPredictionAccuracy').mockResolvedValue(accuracy);
    const exporter = vi.spyOn(apiClient, method).mockResolvedValueOnce(new Blob(['synthetic']))
      .mockRejectedValueOnce(new Error('failed'));
    const createObjectURL = vi.fn(() => 'blob:synthetic');
    const revokeObjectURL = vi.fn();
    Object.assign(window.URL, { createObjectURL, revokeObjectURL });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    renderReports();
    await selectClient('Synthetic Seven');
    await screen.findByRole('columnheader', { name: 'Predicted' });
    const button = screen.getByRole('button', { name: `Export as ${label}` });
    fireEvent.click(button);
    await vi.waitFor(() => expect(click).toHaveBeenCalledTimes(1));
    expect(exporter).toHaveBeenCalledWith(7);
    expect((click.mock.contexts[0] as HTMLAnchorElement).download).toMatch(new RegExp(`^Synthetic_Seven_report_.*\\${extension}$`));
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:synthetic');
    fireEvent.click(button);
    expect(await screen.findByText(`Failed to export ${label} report`)).toBeTruthy();
    expect(consoleError).toHaveBeenCalled();
  });
});

it('QE07 regression: a refetch that returns 404 removes the stale rows and totals', async () => {
  vi.spyOn(apiClient, 'getPredictionAccuracy').mockResolvedValue(accuracy);
  renderReports();
  await selectClient('Synthetic Seven');
  expect(await screen.findByRole('columnheader', { name: 'Predicted' })).toBeTruthy();
  expect(screen.getByText('6.50')).toBeTruthy();
  vi.mocked(apiClient.getClientReport).mockRejectedValue(new Error('Request failed with status code 404'));
  await act(() => queryClient.refetchQueries({ queryKey: ['clientReport', 7] }));
  expect(await screen.findByText('The client report is unavailable.')).toBeTruthy();
  expect(screen.queryByRole('columnheader', { name: 'Predicted' })).toBeNull();
  expect(screen.queryByText('6.50')).toBeNull();
  expect(screen.queryByText('Synthetic a')).toBeNull();
  expect(breakdown().getByText('Synthetic Two')).toBeTruthy();
});

it('QE06 regression: zero clients still shows the breakdown empty state', async () => {
  vi.mocked(apiClient.getClients).mockResolvedValue({ clients: [] });
  vi.spyOn(apiClient, 'getPredictionAccuracy').mockResolvedValue({
    count: 0, mae: null, withinHalfHourRate: null, toleranceHours: 0.5, modelVersion: null, byClient: [],
  });
  renderReports();
  expect(await screen.findByText(/create at least one client/)).toBeTruthy();
  expect(await (await findBreakdown()).findByText('No predictions for any client yet')).toBeTruthy();
});
