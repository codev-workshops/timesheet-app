import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { format } from 'date-fns';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import apiClient from '../api/client';
import { AuthProvider } from '../contexts/AuthContext';
import { useAuth } from '../hooks/useAuth';
import type { PredictionAccuracy } from '../types/api';
import DashboardPage from './DashboardPage';

const canary = 'Synthetic Canary canary@example.invalid';
const values: PredictionAccuracy = {
  count: 12, mae: 0.4249, withinHalfHourRate: 0.6667, toleranceHours: 0.5, modelVersion: null,
  byClient: [{ clientId: 1, count: 12, mae: 0.4249, withinHalfHourRate: 0.6667 }],
};
const empty: PredictionAccuracy = {
  count: 0, mae: null, withinHalfHourRate: null, toleranceHours: 0.5, modelVersion: null, byClient: [],
};
const entries = [
  { id: 1, client_id: 1, client_name: 'Synthetic Client', hours: 2, date: '2024-02-29', description: canary },
];
let queryClient: QueryClient;

function renderDashboard() {
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter><DashboardPage /></MemoryRouter>
    </QueryClientProvider>,
  );
}

function card() {
  return within(screen.getByRole('region', { name: 'Prediction accuracy' }));
}

beforeEach(() => {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: 2 } } });
  vi.spyOn(apiClient, 'getClients').mockResolvedValue({ clients: [{ id: 1, name: 'Synthetic Client' }] });
  vi.spyOn(apiClient, 'getWorkEntries').mockResolvedValue({ workEntries: entries });
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

describe('QE03: Dashboard card', () => {
  it('shows count, two-decimal MAE, rounded percent and the response tolerance', async () => {
    vi.spyOn(apiClient, 'getPredictionAccuracy').mockResolvedValue(values);
    renderDashboard();
    expect(await card().findByText('12')).toBeTruthy();
    expect(card().getByText('0.42h')).toBeTruthy();
    expect(card().getByText('67%')).toBeTruthy();
    expect(card().getByText('Within ±0.5h')).toBeTruthy();
    expect(card().getByText(/suggestion shown vs hours saved/)).toBeTruthy();
    expect(card().queryByText(/model evaluation/i)).toBeNull();
    expect(screen.getByText('Total Clients')).toBeTruthy();
    expect(screen.getByText('Total Hours')).toBeTruthy();
    expect(screen.getByText('Recent Work Entries')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add Client' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add Work Entry' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'View Reports' })).toBeTruthy();
  });

  it('formats the rounding boundaries', async () => {
    vi.spyOn(apiClient, 'getPredictionAccuracy').mockResolvedValue({
      ...values, count: 1, mae: 0, withinHalfHourRate: 0.005, byClient: [{ clientId: 1, count: 1, mae: 0, withinHalfHourRate: 0.005 }],
    });
    renderDashboard();
    expect(await card().findByText('0.00h')).toBeTruthy();
    expect(card().getByText('1%')).toBeTruthy();
  });

  it('shows an empty state with no zero metrics', async () => {
    vi.spyOn(apiClient, 'getPredictionAccuracy').mockResolvedValue(empty);
    renderDashboard();
    expect(await card().findByText('No predictions yet')).toBeTruthy();
    const text = screen.getByRole('region', { name: 'Prediction accuracy' }).textContent ?? '';
    expect(text).not.toMatch(/0\.00h|0%|NaN|—|Infinity/);
  });

  it('shows a labelled small spinner while loading', async () => {
    vi.spyOn(apiClient, 'getPredictionAccuracy').mockReturnValue(new Promise(() => {}));
    renderDashboard();
    const progress = card().getByRole('progressbar', { name: 'Loading prediction accuracy' });
    expect(parseInt(progress.style.width, 10)).toBeLessThanOrEqual(28);
  });
});

describe('QE04: unavailable state', () => {
  it.each(['Prediction accuracy is unavailable', canary])('shows the fixed message for %s', async message => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const accuracy = vi.spyOn(apiClient, 'getPredictionAccuracy').mockRejectedValue(new Error(message));
    renderDashboard();
    expect(await card().findByText('Prediction accuracy is unavailable')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Prediction accuracy' }).textContent).not.toContain('canary');
    expect(accuracy).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Synthetic Client')).toBeTruthy();
    expect(error).not.toHaveBeenCalled();
  });
});

it('QE07: A logout then B login clears A metrics and fetches B data', async () => {
  const a = 'synthetic-a@example.test';
  const b = 'synthetic-b@example.test';
  vi.spyOn(apiClient, 'login').mockImplementation(async email => ({ user: { email, createdAt: '' } }));
  const accuracy = vi.spyOn(apiClient, 'getPredictionAccuracy')
    .mockResolvedValueOnce(values)
    .mockImplementationOnce(async () => {
      expect(queryClient.getQueryCache().findAll({ queryKey: ['predictions'] })
        .every(query => query.state.data === undefined)).toBe(true);
      return { ...values, count: 3, mae: 1.25, withinHalfHourRate: 0.3333,
        byClient: [{ clientId: 1, count: 3, mae: 1.25, withinHalfHourRate: 0.3333 }] };
    });
  function Session() {
    const auth = useAuth();
    return <>
      <button onClick={() => { void auth.login(a); }}>Log in as A</button>
      <button onClick={() => { void auth.login(b); }}>Log in as B</button>
      <button onClick={auth.logout}>Log out</button>
      {auth.isAuthenticated && <DashboardPage />}
    </>;
  }
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter><AuthProvider><Session /></AuthProvider></MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Log in as A' }));
  await screen.findByRole('region', { name: 'Prediction accuracy' });
  expect(await card().findByText('0.42h')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Log out' }));
  expect(queryClient.getQueryCache().findAll({ queryKey: ['predictions'] })
    .some(query => query.state.data !== undefined)).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Log in as B' }));
  await screen.findByRole('region', { name: 'Prediction accuracy' });
  expect(await card().findByText('1.25h')).toBeTruthy();
  expect(card().queryByText('0.42h')).toBeNull();
  expect(card().getByText('33%')).toBeTruthy();
  expect(accuracy).toHaveBeenCalledTimes(2);
});

it('QE08: no canary or metrics leak to console, URL or storage', async () => {
  const spies = (['log', 'info', 'warn', 'error', 'debug'] as const)
    .map(method => vi.spyOn(console, method).mockImplementation(() => {}));
  const accuracy = vi.spyOn(apiClient, 'getPredictionAccuracy').mockResolvedValue(values);
  renderDashboard();
  expect(await card().findByText('0.42h')).toBeTruthy();
  expect(card().queryByText(canary)).toBeNull();
  expect(accuracy).toHaveBeenCalledWith({ modelVersion: null });
  const leaked = JSON.stringify([spies.map(spy => spy.mock.calls), window.location.href, localStorage, sessionStorage]);
  expect(leaked).not.toContain('canary');
  expect(leaked).not.toContain('0.4249');
  spies.forEach(spy => expect(spy).not.toHaveBeenCalled());
});

it('QE09: recent-entry leap day renders as the same calendar date', async () => {
  vi.spyOn(apiClient, 'getPredictionAccuracy').mockResolvedValue(values);
  renderDashboard();
  const expected = format(new Date(2024, 1, 29), 'P');
  expect(await screen.findByText(`2 hours - ${expected}`)).toBeTruthy();
  expect(expected).toBe('02/29/2024');
  await act(async () => {});
  await waitFor(() => expect(screen.queryByText(/02\/28\/2024|03\/01\/2024/)).toBeNull());
});

it('keeps the existing stat cards and quick actions navigating', async () => {
  vi.spyOn(apiClient, 'getPredictionAccuracy').mockResolvedValue(values);
  function Location() {
    return <span data-testid="location">{useLocation().pathname}</span>;
  }
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter><DashboardPage /><Location /></MemoryRouter>
    </QueryClientProvider>,
  );
  await card().findByText('0.42h');
  const visits: string[] = [];
  for (const target of ['Total Clients', 'Total Work Entries', 'Total Hours']) {
    fireEvent.click(screen.getByText(target));
    visits.push(screen.getByTestId('location').textContent ?? '');
  }
  for (const name of ['Add Entry', 'Add Client', 'Add Work Entry', 'View Reports']) {
    fireEvent.click(screen.getByRole('button', { name }));
    visits.push(screen.getByTestId('location').textContent ?? '');
  }
  expect(visits).toStrictEqual(['/clients', '/work-entries', '/reports', '/work-entries', '/clients', '/work-entries', '/reports']);
});
