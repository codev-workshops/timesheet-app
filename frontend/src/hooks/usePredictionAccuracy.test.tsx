import type { PropsWithChildren } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import apiClient from '../api/client';
import type { PredictionAccuracy } from '../types/api';
import { predictionAccuracyKey, usePredictionAccuracy } from './usePredictionAccuracy';

const body: PredictionAccuracy = {
  count: 1, mae: 0.25, withinHalfHourRate: 1, toleranceHours: 0.5, modelVersion: null,
  byClient: [{ clientId: 1, count: 1, mae: 0.25, withinHalfHourRate: 1 }],
};
let queryClient: QueryClient;
const getAccuracy = vi.spyOn(apiClient, 'getPredictionAccuracy');

function Wrapper({ children }: PropsWithChildren) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: 3 } } });
  getAccuracy.mockReset().mockResolvedValue(body);
  localStorage.setItem('userEmail', 'qe@example.invalid');
});

afterEach(() => {
  cleanup();
  queryClient.clear();
  focusManager.setFocused(undefined);
  localStorage.clear();
});

it('QE05: keys under predictions without email, with bounded in-memory caching', async () => {
  const { result } = renderHook(() => usePredictionAccuracy({ modelVersion: 'v1' }), { wrapper: Wrapper });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  const [query] = queryClient.getQueryCache().findAll({ queryKey: ['predictions'] });
  expect(query.queryKey).toStrictEqual(['predictions', 'accuracy', { modelVersion: 'v1' }]);
  expect(JSON.stringify(query.queryKey)).not.toContain('@');
  const options = query.options as { retry?: unknown; gcTime?: number; refetchInterval?: unknown };
  expect(options.retry).toBe(false);
  expect(options.gcTime).toBeLessThanOrEqual(5 * 60 * 1000);
  expect(options.refetchInterval).toBeFalsy();
  expect(getAccuracy).toHaveBeenCalledWith({ modelVersion: 'v1' });
  expect(JSON.stringify([localStorage, sessionStorage])).not.toContain('0.25');
});

it('QE05: defaults the key to a null modelVersion', async () => {
  const { result } = renderHook(() => usePredictionAccuracy(), { wrapper: Wrapper });
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(queryClient.getQueryCache().findAll({ queryKey: predictionAccuracyKey })[0].queryKey)
    .toStrictEqual(['predictions', 'accuracy', { modelVersion: null }]);
});

it('QE05: a failure is not retried and focus does not refetch', async () => {
  getAccuracy.mockRejectedValueOnce(new Error('Prediction accuracy is unavailable'));
  const { result } = renderHook(() => usePredictionAccuracy(), { wrapper: Wrapper });
  await waitFor(() => expect(result.current.isError).toBe(true));
  expect(getAccuracy).toHaveBeenCalledTimes(1);
  act(() => { focusManager.setFocused(false); focusManager.setFocused(true); });
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(getAccuracy).toHaveBeenCalledTimes(1);
});

it('QE05: disabled hook does not fetch', async () => {
  renderHook(() => usePredictionAccuracy({ enabled: false }), { wrapper: Wrapper });
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(getAccuracy).not.toHaveBeenCalled();
});

it('QE05: invalidation marks the query stale and refetches on the next mount only', async () => {
  const first = renderHook(() => usePredictionAccuracy(), { wrapper: Wrapper });
  await waitFor(() => expect(first.result.current.isSuccess).toBe(true));
  first.unmount();
  await act(() => queryClient.invalidateQueries({ queryKey: predictionAccuracyKey }));
  expect(getAccuracy).toHaveBeenCalledTimes(1);
  expect(queryClient.getQueryState([...predictionAccuracyKey, { modelVersion: null }])?.isInvalidated).toBe(true);
  const second = renderHook(() => usePredictionAccuracy(), { wrapper: Wrapper });
  await waitFor(() => expect(getAccuracy).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(second.result.current.isSuccess).toBe(true));
});
