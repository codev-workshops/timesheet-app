import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { AxiosError, AxiosHeaders, type AxiosResponse } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '../api/client';
import type { PredictDurationResponse } from '../types/api';
import { PREDICT_DURATION_DEBOUNCE_MS, usePredictDuration } from './usePredictDuration';

vi.mock('../api/client', () => ({
  apiClient: { predictDuration: vi.fn() },
}));

const predictDuration = vi.mocked(apiClient.predictDuration);

const prediction: PredictDurationResponse = {
  predictedHours: 2.5,
  confidence: 0.8,
  modelVersion: 'v1',
};

const DESCRIPTION = 'Implement login page';

const createAxiosError = (status: number): AxiosError => {
  const response: AxiosResponse = {
    data: { error: 'error' },
    status,
    statusText: '',
    headers: {},
    config: { headers: new AxiosHeaders() },
  };
  return new AxiosError('Request failed', 'ERR_BAD_RESPONSE', undefined, undefined, response);
};

const createWrapper = () => {
  const queryClient = new QueryClient();
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
};

type HookProps = { description: string; enabled?: boolean };

const renderPredictHook = (initialProps: HookProps) =>
  renderHook(
    ({ description, enabled }: HookProps) => usePredictDuration(description, { enabled, clientId: 7 }),
    { initialProps, wrapper: createWrapper() }
  );

const advance = async (ms: number) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

describe('usePredictDuration', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    predictDuration.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('debounce', () => {
    it('waits for the debounce delay before calling the API', async () => {
      predictDuration.mockResolvedValue(prediction);
      const { result, rerender } = renderPredictHook({ description: '' });
      rerender({ description: DESCRIPTION });

      await advance(PREDICT_DURATION_DEBOUNCE_MS - 1);
      expect(predictDuration).not.toHaveBeenCalled();

      await advance(1);
      await advance(0);
      expect(predictDuration).toHaveBeenCalledTimes(1);
      expect(predictDuration).toHaveBeenCalledWith(
        { description: DESCRIPTION, clientId: 7 },
        expect.any(AbortSignal)
      );
      expect(result.current.prediction).toEqual(prediction);
      expect(result.current.isLoading).toBe(false);
    });

    it('only requests the final value when input changes rapidly', async () => {
      predictDuration.mockResolvedValue(prediction);
      const { result, rerender } = renderPredictHook({ description: 'Implement' });

      for (const description of ['Implement l', 'Implement lo', DESCRIPTION]) {
        await advance(PREDICT_DURATION_DEBOUNCE_MS / 2);
        rerender({ description });
      }
      expect(predictDuration).not.toHaveBeenCalled();

      await advance(PREDICT_DURATION_DEBOUNCE_MS);
      await advance(0);
      expect(predictDuration).toHaveBeenCalledTimes(1);
      expect(predictDuration.mock.calls[0][0].description).toBe(DESCRIPTION);
      expect(result.current.prediction).toEqual(prediction);
    });

    it('trims the description before sending it', async () => {
      predictDuration.mockResolvedValue(prediction);
      renderPredictHook({ description: `  ${DESCRIPTION}  ` });

      await advance(PREDICT_DURATION_DEBOUNCE_MS);
      expect(predictDuration.mock.calls[0][0].description).toBe(DESCRIPTION);
    });
  });

  describe('disabled state', () => {
    it('does not call the API when enabled is false', async () => {
      const { result } = renderPredictHook({ description: DESCRIPTION, enabled: false });

      await advance(PREDICT_DURATION_DEBOUNCE_MS * 2);
      expect(predictDuration).not.toHaveBeenCalled();
      expect(result.current).toEqual({
        prediction: undefined,
        isLoading: false,
        isError: false,
        isUnavailable: false,
        error: null,
      });
    });

    it('does not call the API when the description is shorter than the minimum length', async () => {
      const { result } = renderPredictHook({ description: 'Short   ' });

      await advance(PREDICT_DURATION_DEBOUNCE_MS * 2);
      expect(predictDuration).not.toHaveBeenCalled();
      expect(result.current.prediction).toBeUndefined();
    });

    it('hides a previous prediction once disabled', async () => {
      predictDuration.mockResolvedValue(prediction);
      const { result, rerender } = renderPredictHook({ description: DESCRIPTION });

      await advance(PREDICT_DURATION_DEBOUNCE_MS);
      expect(result.current.prediction).toEqual(prediction);

      rerender({ description: DESCRIPTION, enabled: false });
      expect(result.current.prediction).toBeUndefined();
    });
  });

  describe('error fallback', () => {
    it('reports the service as unavailable on 503 without retrying', async () => {
      predictDuration.mockRejectedValue(createAxiosError(503));
      const { result } = renderPredictHook({ description: DESCRIPTION });

      await advance(PREDICT_DURATION_DEBOUNCE_MS);
      await advance(10_000);

      expect(predictDuration).toHaveBeenCalledTimes(1);
      expect(result.current.prediction).toBeUndefined();
      expect(result.current.isError).toBe(true);
      expect(result.current.isUnavailable).toBe(true);
      expect(result.current.isLoading).toBe(false);
    });

    it('retries other errors once, then falls back to no prediction', async () => {
      predictDuration.mockRejectedValue(createAxiosError(500));
      const { result } = renderPredictHook({ description: DESCRIPTION });

      await advance(PREDICT_DURATION_DEBOUNCE_MS);
      await advance(10_000);

      expect(predictDuration).toHaveBeenCalledTimes(2);
      expect(result.current.prediction).toBeUndefined();
      expect(result.current.isError).toBe(true);
      expect(result.current.isUnavailable).toBe(false);
      expect(result.current.error).toBeInstanceOf(AxiosError);
    });
  });
});
