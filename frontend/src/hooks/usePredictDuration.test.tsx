import type { PropsWithChildren } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { focusManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import apiClient from '../api/client';
import { PredictionError } from '../api/predictionError';
import { AuthProvider } from '../contexts/AuthContext';
import type { PredictDurationResponse } from '../types/api';
import { useAuth } from './useAuth';
import { clearPredictionQueries } from './predictionQueryState';
import { usePredictDuration } from './usePredictDuration';

const example = {
  predictedHours: 2.5, lowerHours: 1.75, upperHours: 3.5, intervalLevel: 0.9,
  confidence: null, modelVersion: 'cod10-01f21ac1f5b4',
} satisfies PredictDurationResponse;
const prefix = { queryKey: ['predictions'] };

let queryClient: QueryClient;
const predictDuration = vi.spyOn(apiClient, 'predictDuration');

function Wrapper({ children }: PropsWithChildren) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

async function advance(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

beforeEach(() => {
  vi.useFakeTimers();
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1 } } });
  predictDuration.mockReset().mockResolvedValue(example);
});

afterEach(() => {
  cleanup();
  clearPredictionQueries(queryClient);
  queryClient.clear();
  focusManager.setFocused(undefined);
  localStorage.clear();
  sessionStorage.clear();
  vi.useRealTimers();
});

describe('QE05: trailing debounce', () => {
  it('only calls for the third keystroke after its full debounce', async () => {
    const { rerender, result } = renderHook(
      ({ description }) => usePredictDuration({ description }),
      { wrapper: Wrapper, initialProps: { description: 'a' } },
    );
    await advance(200);
    rerender({ description: 'ab' });
    await advance(200);
    rerender({ description: ' abc ' });
    expect(result.current.isDebouncing).toBe(true);
    await advance(499);
    expect(predictDuration).not.toHaveBeenCalled();
    await advance(1);
    expect(predictDuration).toHaveBeenCalledExactlyOnceWith(
      { description: 'abc', clientId: null, date: null }, { signal: expect.anything() },
    );
    expect(result.current.isDebouncing).toBe(false);
  });

  it('debounces changes to the client and date too', async () => {
    const { rerender } = renderHook(
      ({ clientId, date }) => usePredictDuration({ description: 'Synthetic task', clientId, date }),
      { wrapper: Wrapper, initialProps: { clientId: 1, date: '2024-02-28' } },
    );
    await advance(500);
    rerender({ clientId: 2, date: '2024-02-28' });
    await advance(300);
    rerender({ clientId: 2, date: '2024-02-29' });
    await advance(499);
    expect(predictDuration).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(predictDuration).toHaveBeenCalledTimes(2);
    expect(predictDuration).toHaveBeenLastCalledWith(
      { description: 'Synthetic task', clientId: 2, date: '2024-02-29' }, { signal: expect.anything() },
    );
  });

  it('waits again when input reverts to the previous settled description', async () => {
    predictDuration.mockImplementationOnce(() => new Promise(() => {}));
    const { result, rerender } = renderHook(
      ({ description }) => usePredictDuration({ description }),
      { wrapper: Wrapper, initialProps: { description: 'Original synthetic task' } },
    );
    await advance(500);
    rerender({ description: 'Changed synthetic task' });
    await advance(100);
    rerender({ description: 'Original synthetic task' });
    await advance(499);
    expect(predictDuration).toHaveBeenCalledTimes(1);
    expect(result.current.isDebouncing).toBe(true);
    await advance(1);
    expect(predictDuration).toHaveBeenCalledTimes(2);
  });
});

describe('QE06: request gates', () => {
  it.each(['', '  ', 'ab', 'x'.repeat(1001)])('blocks an invalid description of length %j', async description => {
    const { result } = renderHook(() => usePredictDuration({ description }), { wrapper: Wrapper });
    await advance(500);
    expect(predictDuration).not.toHaveBeenCalled();
    expect(result.current.data).toBeUndefined();
    if (description.length > 1000) expect(result.current.error).toMatchObject({ kind: 'invalid_request' });
    else expect(result.current.error).toBeNull();
  });

  it('uses the settled input after enabling, and hides cached data while disabled', async () => {
    const { result, rerender } = renderHook(
      ({ enabled }) => usePredictDuration({ description: 'abc', enabled }),
      { wrapper: Wrapper, initialProps: { enabled: false } },
    );
    await advance(500);
    expect(predictDuration).not.toHaveBeenCalled();
    rerender({ enabled: true });
    await advance(1);
    expect(predictDuration).toHaveBeenCalledTimes(1);
    expect(result.current.data).toEqual(example);
    rerender({ enabled: false });
    expect(result.current.data).toBeUndefined();
    rerender({ enabled: true });
    await advance(500);
    expect(predictDuration).toHaveBeenCalledTimes(1);
  });
});

describe('QE07: retries, cooldown and freshness', () => {
  it.each([
    [503, new PredictionError('unavailable')],
    [400, new PredictionError('invalid_request')],
    [429, new PredictionError('rate_limited', 7)],
    ['timeout', new PredictionError('unavailable')],
  ])('makes one attempt for %s, even after window focus', async (_status, error) => {
    predictDuration.mockRejectedValueOnce(error);
    const { result } = renderHook(() => usePredictDuration({ description: 'Synthetic task' }), { wrapper: Wrapper });
    await advance(500);
    await advance(2000);
    expect(result.current.error).toBe(error);
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    await advance(30_000);
    expect(predictDuration).toHaveBeenCalledTimes(1);
  });

  it.each([[7, 7000], [undefined, 30_000]])(
    'blocks other queries until the tab cooldown expires (%s)',
    async (retryAfterSeconds, cooldownMs) => {
      predictDuration.mockRejectedValueOnce(new PredictionError('rate_limited', retryAfterSeconds));
      renderHook(() => usePredictDuration({ description: 'First synthetic task' }), { wrapper: Wrapper });
      await advance(500);
      await advance(0);
      const secondClient = new QueryClient();
      const second = renderHook(() => usePredictDuration({ description: 'Second synthetic task' }), {
        wrapper: ({ children }: PropsWithChildren) => (
          <QueryClientProvider client={secondClient}>{children}</QueryClientProvider>
        ),
      });
      await advance(cooldownMs - 1);
      expect(predictDuration).toHaveBeenCalledTimes(1);
      await advance(1);
      expect(predictDuration).toHaveBeenCalledTimes(2);
      expect(predictDuration).toHaveBeenLastCalledWith(
        { description: 'Second synthetic task', clientId: null, date: null }, { signal: expect.anything() },
      );
      second.unmount();
      secondClient.clear();
    },
  );

  it('reuses a fresh key, refetches a stale one and collects it after five unused minutes', async () => {
    const render = () => renderHook(() => usePredictDuration({ description: '  Synthetic task  ' }), { wrapper: Wrapper });
    const first = render();
    await advance(500);
    await advance(1);
    expect(first.result.current.data).toEqual(example);
    const key = ['predictions', 'duration', { description: 'Synthetic task', clientId: null, date: null }];
    expect(queryClient.getQueriesData(prefix)).toEqual([[key, example]]);
    first.unmount();

    const fresh = render();
    await advance(500);
    expect(fresh.result.current.data).toEqual(example);
    expect(predictDuration).toHaveBeenCalledTimes(1);
    fresh.unmount();

    await advance(60_000);
    const stale = render();
    await advance(500);
    expect(predictDuration).toHaveBeenCalledTimes(2);
    stale.unmount();
    await advance(299_999);
    expect(queryClient.getQueryState(key)).toBeDefined();
    await advance(1);
    expect(queryClient.getQueryState(key)).toBeUndefined();
  });
});

describe('QE08: request cancellation and stale results', () => {
  it('aborts superseded and unmounted requests and ignores an old response', async () => {
    let resolveOld!: (value: PredictDurationResponse) => void;
    predictDuration.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }));
    const { result, rerender, unmount } = renderHook(
      ({ description }) => usePredictDuration({ description }),
      { wrapper: Wrapper, initialProps: { description: 'First synthetic task' } },
    );
    await advance(500);
    const oldSignal = predictDuration.mock.calls[0][1]?.signal;
    expect(oldSignal?.aborted).toBe(false);
    rerender({ description: 'Second synthetic task' });
    expect(oldSignal?.aborted).toBe(true);
    expect(result.current.data).toBeUndefined();

    await advance(500);
    await advance(1);
    expect(result.current.data).toEqual(example);
    await act(async () => { resolveOld({ ...example, predictedHours: 3 }); });
    await advance(1);
    expect(result.current.data).toEqual(example);

    predictDuration.mockImplementationOnce(() => new Promise(() => {}));
    rerender({ description: 'Third synthetic task' });
    await advance(500);
    const unmountSignal = predictDuration.mock.calls[2][1]?.signal;
    expect(unmountSignal?.aborted).toBe(false);
    unmount();
    expect(unmountSignal?.aborted).toBe(true);
  });

  it('hides cached data when a stale same-key refresh fails, with no fallback', async () => {
    const render = () => renderHook(() => usePredictDuration({ description: 'Synthetic task' }), { wrapper: Wrapper });
    const original = render();
    await advance(501);
    original.unmount();
    await advance(60_000);

    predictDuration.mockRejectedValueOnce(new PredictionError('not_found'));
    const second = render();
    await advance(500);
    await advance(1);
    expect(second.result.current.error).toMatchObject({ kind: 'not_found' });
    expect(second.result.current.data).toBeUndefined();
  });
});

describe('QE09: tenant isolation and unauthorized latch', () => {
  const tenantA = 'synthetic-a@example.invalid';
  const tenantB = 'synthetic-b@example.invalid';
  const bPrediction = { ...example, predictedHours: 3 };

  function login() {
    return vi.spyOn(apiClient, 'login').mockImplementation(async (email: string) => ({
      user: { email, createdAt: '2026-12-01' },
    }));
  }

  function AuthWrapper({ children }: PropsWithChildren) {
    return <Wrapper><AuthProvider>{children}</AuthProvider></Wrapper>;
  }

  function useTenantPrediction(description: string) {
    return { auth: useAuth(), prediction: usePredictDuration({ description }) };
  }

  it('makes a fresh request for B with the same input after A logs out', async () => {
    const loginMock = login();
    try {
      predictDuration.mockResolvedValueOnce(example)
        .mockRejectedValueOnce(new PredictionError('rate_limited', 30))
        .mockResolvedValueOnce(bPrediction);
      const { result, rerender } = renderHook(
        ({ description }) => useTenantPrediction(description),
        { wrapper: AuthWrapper, initialProps: { description: 'Shared synthetic task' } },
      );
      await act(async () => { await result.current.auth.login(tenantA); });
      await advance(500);
      await advance(1);
      expect(result.current.prediction.data).toEqual(example);
      rerender({ description: 'Another synthetic task' });
      await advance(500);
      await advance(1);
      expect(result.current.prediction.error?.kind).toBe('rate_limited');
      act(() => result.current.auth.logout());
      expect(queryClient.getQueriesData(prefix)).toEqual([]);
      expect(localStorage.length + sessionStorage.length).toBe(0);
      rerender({ description: 'Shared synthetic task' });
      await act(async () => { await result.current.auth.login(tenantB); });
      expect(result.current.prediction.data).toBeUndefined();
      await advance(500);
      await advance(1);
      expect(result.current.prediction.data).toEqual(bPrediction);
      expect(predictDuration).toHaveBeenCalledTimes(3);
      expect(localStorage.length).toBe(1);
      expect(localStorage.getItem('userEmail')).toBe(tenantB);
      expect(sessionStorage.length).toBe(0);
    } finally {
      loginMock.mockRestore();
    }
  });

  it('keeps a mounted hook disabled and its cache empty after a 401 until login succeeds', async () => {
    const loginMock = login();
    const remove = vi.spyOn(queryClient, 'removeQueries');
    try {
      predictDuration.mockRejectedValueOnce(new PredictionError('unauthorized')).mockResolvedValueOnce(bPrediction);
      const { result, rerender } = renderHook(
        ({ description }) => useTenantPrediction(description),
        { wrapper: AuthWrapper, initialProps: { description: 'Synthetic task' } },
      );
      await act(async () => { await result.current.auth.login(tenantA); });
      await advance(500);
      await advance(1);
      expect(remove).toHaveBeenCalledExactlyOnceWith(prefix);
      expect(result.current.prediction.error?.kind).toBe('unauthorized');
      expect(result.current.prediction.data).toBeUndefined();
      expect(result.current.prediction.isEnabled).toBe(false);
      expect(queryClient.getQueriesData(prefix)).toEqual([]);

      rerender({ description: 'Changed synthetic task' });
      await advance(1000);
      expect(queryClient.getQueriesData(prefix)).toEqual([]);
      expect(predictDuration).toHaveBeenCalledTimes(1);
      act(() => result.current.auth.logout());
      loginMock.mockRejectedValueOnce(new Error('Login unavailable'));
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        await act(async () => { await expect(result.current.auth.login(tenantB)).rejects.toThrow(); });
      } finally {
        log.mockRestore();
      }
      rerender({ description: 'Synthetic task' });
      await advance(500);
      expect(queryClient.getQueriesData(prefix)).toEqual([]);
      expect(predictDuration).toHaveBeenCalledTimes(1);
      await act(async () => { await result.current.auth.login(tenantB); });
      await advance(1);
      expect(result.current.prediction.data).toEqual(bPrediction);
      expect(predictDuration).toHaveBeenCalledTimes(2);
    } finally {
      loginMock.mockRestore();
    }
  });

  it('does not reuse A’s cached suggestion when login switches users without a logout', async () => {
    const loginMock = login();
    try {
      predictDuration.mockResolvedValueOnce(example).mockResolvedValueOnce(bPrediction);
      const { result } = renderHook(() => useTenantPrediction('Shared synthetic task'), { wrapper: AuthWrapper });
      await act(async () => { await result.current.auth.login(tenantA); });
      await advance(500);
      await advance(1);
      expect(result.current.prediction.data).toEqual(example);

      await act(async () => { await result.current.auth.login(tenantB); });
      expect(result.current.prediction.data).not.toEqual(example);
      await advance(1);
      expect(result.current.prediction.data).toEqual(bPrediction);
      expect(predictDuration).toHaveBeenCalledTimes(2);
    } finally {
      loginMock.mockRestore();
    }
  });
});
