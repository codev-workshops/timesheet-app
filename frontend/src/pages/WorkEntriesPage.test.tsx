import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AxiosError, AxiosHeaders } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import apiClient, { ApiClient } from '../api/client';
import { PredictionError } from '../api/predictionError';
import { AuthProvider } from '../contexts/AuthContext';
import { clearPredictionQueries } from '../hooks/predictionQueryState';
import { useAuth } from '../hooks/useAuth';
import { usePredictDuration } from '../hooks/usePredictDuration';
import type { PredictDurationResponse, WorkEntry } from '../types/api';
import WorkEntriesPage from './WorkEntriesPage';

vi.mock('../hooks/usePredictDuration', { spy: true });

const example = {
  predictedHours: 2.5, lowerHours: 1.75, upperHours: 3.5,
  intervalLevel: 0.9, confidence: null, modelVersion: 'cod10-01f21ac1f5b4',
} satisfies PredictDurationResponse;
const pair = { predictedHours: example.predictedHours, predictionModelVersion: example.modelVersion };
const label = 'Suggested: 2.5h (1.75–3.5h)';
const entry: WorkEntry = {
  id: 7, client_id: 1, client_name: 'Synthetic Client', hours: 3,
  description: 'Synthetic filing', date: '2024-02-29', created_at: '', updated_at: '',
  predicted_hours: 1, prediction_model_version: 'older-model',
};
const clients = [{ id: 1, name: 'Synthetic Client' }, { id: 2, name: 'Other Client' }];
const canary = 'Synthetic Canary / canary@example.test / 202-555-0100';

let queryClient: QueryClient;
const dialog = () => within(screen.getByRole('dialog'));
const hours = () => dialog().getByRole<HTMLInputElement>('spinbutton', { name: 'Hours' });
const description = () => dialog().getByRole('textbox', { name: 'Description' });
const apply = () => dialog().getByRole('button', { name: /Apply suggested .* hours/ });
const loading = () => dialog().queryByRole('progressbar', { name: 'Loading suggested duration' });

async function advance(ms = 501) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
}

function typeDescription(text = 'Synthetic filing') {
  fireEvent.change(description(), { target: { value: text } });
}

function selectClient(name = 'Synthetic Client') {
  fireEvent.mouseDown(dialog().getByRole('combobox', { name: /Client/ }));
  fireEvent.click(screen.getByRole('option', { name }));
}

function setHours(value: string) {
  fireEvent.change(hours(), { target: { value } });
}

function submit(edit = false) {
  fireEvent.click(dialog().getByRole('button', { name: edit ? 'Update' : 'Create' }));
}

function expectNoPrediction(body: object) {
  for (const field of ['predictedHours', 'predictionModelVersion', 'predicted_hours', 'prediction_model_version']) {
    expect(body).not.toHaveProperty(field);
  }
}

async function openForm(edit = false) {
  render(<QueryClientProvider client={queryClient}><WorkEntriesPage /></QueryClientProvider>);
  await advance();
  if (edit) {
    fireEvent.click(within(screen.getByRole('row', { name: /Synthetic filing/ })).getAllByRole('button')[0]);
  } else {
    fireEvent.click(screen.getByRole('button', { name: 'Add Work Entry' }));
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  vi.setSystemTime(new Date(timezone === 'America/New_York' ? '2024-02-29T20:00:00' : '2024-02-29T23:30:00'));
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } });
  vi.spyOn(apiClient, 'getWorkEntries').mockResolvedValue({ workEntries: [entry] });
  vi.spyOn(apiClient, 'getClients').mockResolvedValue({ clients });
  vi.spyOn(apiClient, 'predictDuration').mockResolvedValue(example);
  vi.spyOn(apiClient, 'createWorkEntry').mockResolvedValue({});
  vi.spyOn(apiClient, 'updateWorkEntry').mockResolvedValue({});
  vi.spyOn(apiClient, 'deleteWorkEntry').mockResolvedValue({});
});

afterEach(() => {
  cleanup();
  clearPredictionQueries(queryClient);
  queryClient.clear();
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
  vi.mocked(usePredictDuration).mockClear();
  vi.useRealTimers();
});

it('QE01: wires the local date, placeholder, dialog visibility and submission to the hook', async () => {
  await openForm();
  expect(usePredictDuration).toHaveBeenCalledWith({ description: '', clientId: null, date: '2024-02-29', enabled: false });
  typeDescription();
  expect(usePredictDuration).toHaveBeenLastCalledWith({
    description: 'Synthetic filing', clientId: null, date: '2024-02-29', enabled: true,
  });
  selectClient();
  setHours('3');
  vi.mocked(apiClient.createWorkEntry).mockReturnValue(new Promise(() => {}));
  submit();
  await advance();
  expect(usePredictDuration).toHaveBeenLastCalledWith({
    description: 'Synthetic filing', clientId: 1, date: '2024-02-29', enabled: false,
  });
  expect(apiClient.predictDuration).not.toHaveBeenCalled();
});

it('QE02/05/09: displays the range, applies on demand, and leaves overrides and refreshed inputs alone', async () => {
  vi.mocked(apiClient.predictDuration).mockResolvedValueOnce(example).mockResolvedValue({
    ...example, predictedHours: 0.25, lowerHours: 0.25, upperHours: 24,
  });
  await openForm();
  selectClient();
  typeDescription();
  const progress = loading();
  expect(progress?.closest('[aria-live]')?.getAttribute('aria-live')).toBe('polite');
  expect(progress?.style.width).toBe('18px');
  expect(dialog().queryByRole('button', { name: /Apply/ })).toBeNull();
  setHours('4');
  await advance();
  expect(dialog().getByText(label)).toBeTruthy();
  expect(dialog().getByText('90% range')).toBeTruthy();
  expect(dialog().queryByText(/confidence/i)).toBeNull();
  expect(hours().value).toBe('4');
  fireEvent.click(dialog().getByRole('button', { name: 'Apply suggested 2.5 hours' }));
  expect(hours().value).toBe('2.5');
  setHours('3');
  await advance();
  expect(apiClient.predictDuration).toHaveBeenCalledTimes(1);
  typeDescription('New synthetic task');
  expect(dialog().queryByText(label)).toBeNull();
  expect(dialog().queryByRole('button', { name: /Apply/ })).toBeNull();
  await advance();
  expect(dialog().getByText('Suggested: 0.25h (0.25–24h)')).toBeTruthy();
  expect(hours().value).toBe('3');
  fireEvent.click(apply());
  expect(hours().value).toBe('0.25');
  setHours('');
  expect(hours().value).toBe('');
  fireEvent.click(apply());
  submit();
  await advance();
  expect(apiClient.createWorkEntry).toHaveBeenCalledWith(expect.objectContaining({ hours: 0.25, predictedHours: 0.25 }));
});

it('QE02: renders 24 hours without decimals and preserves the full interval', async () => {
  vi.mocked(apiClient.predictDuration).mockResolvedValue({ ...example, predictedHours: 24, lowerHours: 0.25, upperHours: 24 });
  await openForm();
  typeDescription();
  await advance();
  expect(dialog().getByText('Suggested: 24h (0.25–24h)')).toBeTruthy();
});

describe('QE03–04: loading and unavailable states do not gate entry CRUD', () => {
  it.each(['', 'ab', '  ', 'x'.repeat(1001)])('hides the slot for an invalid description %j', async text => {
    await openForm();
    typeDescription(text);
    expect(loading()).toBeNull();
    await advance();
    expect(loading()).toBeNull();
    expect(dialog().queryByText(/Suggested:/)).toBeNull();
    expect(apiClient.predictDuration).not.toHaveBeenCalled();
  });

  it('shows debouncing and fetching for the length boundaries and saves during a slow request', async () => {
    vi.mocked(apiClient.predictDuration).mockReturnValue(new Promise(() => {}));
    await openForm();
    selectClient();
    typeDescription(' abc ');
    expect(loading()).toBeTruthy();
    await advance();
    expect(loading()).toBeTruthy();
    typeDescription('x'.repeat(1000));
    await advance();
    expect(loading()).toBeTruthy();
    setHours('3');
    submit();
    await advance();
    expectNoPrediction(vi.mocked(apiClient.createWorkEntry).mock.calls[0][0]);
  });

  it.each([
    ['503', 'unavailable'], ['timeout', 'unavailable'], ['429', 'rate_limited'],
    ['404', 'not_found'], ['network', 'unavailable'], ['invalid', 'invalid_request'], ['aborted', 'aborted'],
  ] as const)('handles %s without exposing a prediction or changing CRUD', async (_failure, kind) => {
    vi.mocked(apiClient.predictDuration).mockRejectedValue(new PredictionError(kind));
    await openForm();
    typeDescription(canary);
    await advance();
    expect(loading()).toBeNull();
    expect(dialog().queryByRole('button', { name: /Apply/ })).toBeNull();
    expect(dialog().queryByText(/Suggested:/)).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    setHours('3');
    submit();
    expect(dialog().getByRole('alert').textContent).toBe('Please select a client');
    selectClient();
    await advance();
    submit();
    await advance();
    expectNoPrediction(vi.mocked(apiClient.createWorkEntry).mock.calls[0][0]);
    const row = within(screen.getByRole('row', { name: /Synthetic filing/ }));
    fireEvent.click(row.getAllByRole('button')[0]);
    await advance();
    setHours('4');
    submit(true);
    await advance();
    expect(apiClient.updateWorkEntry).toHaveBeenCalledWith(7, expect.objectContaining({ hours: 4 }));
    expectNoPrediction(vi.mocked(apiClient.updateWorkEntry).mock.calls[0][1]);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(within(screen.getByRole('row', { name: /Synthetic filing/ })).getAllByRole('button')[1]);
    await advance();
    expect(apiClient.deleteWorkEntry).toHaveBeenCalledWith(7);
  });
});

describe('QE06: sends provenance only for the correct suggestion', () => {
  it.each([false, true])('creates with both fields when applied=%s, even with a manual override', async applied => {
    await openForm();
    selectClient();
    typeDescription();
    await advance();
    if (applied) fireEvent.click(apply());
    setHours('3');
    submit();
    await advance();
    const body = vi.mocked(apiClient.createWorkEntry).mock.calls[0][0];
    expect(body).toEqual({ clientId: 1, hours: 3, description: 'Synthetic filing', date: '2024-02-29', ...pair });
    expect(apiClient.predictDuration).toHaveBeenCalledExactlyOnceWith(
      { clientId: 1, description: 'Synthetic filing', date: '2024-02-29' }, { signal: expect.any(AbortSignal) },
    );
  });

  it.each([false, true])('updates the stored pair only when applied=%s', async applied => {
    await openForm(true);
    await advance();
    if (applied) fireEvent.click(apply());
    setHours('3');
    submit(true);
    await advance();
    const body = vi.mocked(apiClient.updateWorkEntry).mock.calls[0][1];
    if (!applied) expectNoPrediction(body);
    expect(body).toEqual({
      clientId: 1, hours: 3, description: 'Synthetic filing', date: '2024-02-29', ...(applied && pair),
    });
  });

  it.each([
    [false, 'description'], [false, 'client'], [false, 'date'],
    [true, 'description'], [true, 'client'], [true, 'date'],
  ] as const)('omits an applied pair after editing=%s changes %s, including after the new result', async (edit, field) => {
    await openForm(edit);
    if (!edit) {
      selectClient();
      typeDescription();
    }
    await advance();
    fireEvent.click(apply());
    if (field === 'description') typeDescription('Different synthetic task');
    else if (field === 'client') selectClient('Other Client');
    else {
      const day = dialog().getByRole('spinbutton', { name: 'Day' });
      fireEvent.focus(day);
      fireEvent.keyDown(day, { key: 'ArrowDown' });
    }
    expect(dialog().queryByText(label)).toBeNull();
    await advance();
    expect(dialog().getByText(label)).toBeTruthy();
    submit(edit);
    await advance();
    expectNoPrediction(edit
      ? vi.mocked(apiClient.updateWorkEntry).mock.calls[0][1]
      : vi.mocked(apiClient.createWorkEntry).mock.calls[0][0]);
  });

  it('omits a previous suggestion when creating while replacement input is debouncing', async () => {
    await openForm();
    selectClient();
    typeDescription();
    await advance();
    expect(dialog().getByText(label)).toBeTruthy();
    typeDescription('Different synthetic task');
    setHours('3');
    submit();
    await advance();
    expectNoPrediction(vi.mocked(apiClient.createWorkEntry).mock.calls[0][0]);
  });
});

it('QE07: a leap date round-trips in edit, but a partially cleared date cannot predict or submit', async () => {
  render(<QueryClientProvider client={queryClient}><WorkEntriesPage /></QueryClientProvider>);
  await advance();
  expect(screen.getByRole('cell', { name: '02/29/2024' })).toBeTruthy();
  fireEvent.click(within(screen.getByRole('row', { name: /Synthetic filing/ })).getAllByRole('button')[0]);
  await advance();
  expect(apiClient.predictDuration).toHaveBeenCalledWith(expect.objectContaining({ date: '2024-02-29' }), expect.anything());
  const day = dialog().getByRole('spinbutton', { name: 'Day' });
  fireEvent.focus(day);
  fireEvent.keyDown(day, { key: 'Delete' });
  expect(usePredictDuration).toHaveBeenLastCalledWith(expect.objectContaining({ date: null, enabled: false }));
  expect(dialog().queryByText(label)).toBeNull();
  await advance();
  expect(apiClient.predictDuration).toHaveBeenCalledTimes(1);
  submit(true);
  expect(dialog().getByRole('alert').textContent).toBe('Please select a date');
  expect(apiClient.updateWorkEntry).not.toHaveBeenCalled();
});

it('QE08: real hook re-queries after A logs out and B logs in, and keeps a 401 private', async () => {
  const a = 'synthetic-a@example.test';
  const b = 'synthetic-b@example.test';
  vi.spyOn(apiClient, 'login').mockImplementation(async email => ({ user: { email, createdAt: '' } }));
  const unauthorized = new ApiClient(async config => {
    const response = { data: { error: canary }, status: 401, statusText: '', config, headers: new AxiosHeaders() };
    throw new AxiosError(canary, undefined, config, undefined, response);
  });
  vi.mocked(apiClient.predictDuration)
    .mockResolvedValueOnce(example)
    .mockResolvedValueOnce({ ...example, predictedHours: 3.5 })
    .mockImplementation(unauthorized.predictDuration.bind(unauthorized));
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const { virtualConsole } = (globalThis as typeof globalThis & {
    jsdom: { virtualConsole: { emit(event: string, error: Error): boolean } };
  }).jsdom;
  const navigation = vi.spyOn(virtualConsole, 'emit');
  function Session() {
    const auth = useAuth();
    return <>
      <button onClick={() => { void auth.login(a); }}>Log in as A</button>
      <button onClick={() => { void auth.login(b); }}>Log in as B</button>
      <button onClick={auth.logout}>Log out</button>
      {auth.isAuthenticated && <WorkEntriesPage />}
    </>;
  }
  render(<QueryClientProvider client={queryClient}><AuthProvider><Session /></AuthProvider></QueryClientProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Log in as A' }));
  await advance();
  fireEvent.click(screen.getByRole('button', { name: 'Add Work Entry' }));
  selectClient();
  typeDescription(canary);
  await advance();
  expect(dialog().getByText(label)).toBeTruthy();
  fireEvent.click(dialog().getByRole('button', { name: 'Cancel' }));
  await advance();
  fireEvent.click(screen.getByRole('button', { name: 'Log out' }));
  fireEvent.click(screen.getByRole('button', { name: 'Log in as B' }));
  await advance();
  fireEvent.click(screen.getByRole('button', { name: 'Add Work Entry' }));
  selectClient();
  typeDescription(canary);
  expect(dialog().queryByText(label)).toBeNull();
  await advance();
  expect(dialog().queryByText(label)).toBeNull();
  expect(dialog().getByText('Suggested: 3.5h (1.75–3.5h)')).toBeTruthy();
  expect(apiClient.predictDuration).toHaveBeenCalledTimes(2);

  typeDescription(`${canary} changed`);
  await advance();
  expect(dialog().queryByText(/Suggested:/)).toBeNull();
  expect(localStorage.getItem('userEmail')).toBeNull();
  typeDescription(`${canary} changed again`);
  await advance();
  expect(apiClient.predictDuration).toHaveBeenCalledTimes(3);
  expect(navigation.mock.calls.filter(([event, value]) =>
    event === 'jsdomError' && value.message.includes('Not implemented: navigation'))).toHaveLength(1);
  expect(JSON.stringify([error.mock.calls, warn.mock.calls, log.mock.calls, dialog().queryByRole('alert')?.textContent,
    window.location.href, localStorage, sessionStorage])).not.toContain(canary);
});
