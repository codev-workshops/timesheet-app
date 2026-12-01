import { useQuery } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { apiClient } from '../api/client';
import type { PredictDurationResponse } from '../types/api';
import { useDebouncedValue } from './useDebouncedValue';

export const PREDICT_DURATION_DEBOUNCE_MS = 500;
export const PREDICT_DURATION_MIN_LENGTH = 10;
const MAX_RETRIES = 1;

export interface UsePredictDurationOptions {
  clientId?: number;
  enabled?: boolean;
  debounceMs?: number;
  minLength?: number;
}

export interface UsePredictDurationResult {
  prediction: PredictDurationResponse | undefined;
  isLoading: boolean;
  isError: boolean;
  isUnavailable: boolean;
  error: Error | null;
}

export const isServiceUnavailableError = (error: unknown): boolean =>
  isAxiosError(error) && error.response?.status === 503;

export const usePredictDuration = (
  description: string,
  {
    clientId,
    enabled = true,
    debounceMs = PREDICT_DURATION_DEBOUNCE_MS,
    minLength = PREDICT_DURATION_MIN_LENGTH,
  }: UsePredictDurationOptions = {}
): UsePredictDurationResult => {
  const trimmed = description.trim();
  const debouncedDescription = useDebouncedValue(trimmed, debounceMs);
  const isQueryEnabled = enabled && debouncedDescription.length >= minLength;

  const query = useQuery<PredictDurationResponse, Error>({
    queryKey: ['predictDuration', debouncedDescription, clientId ?? null],
    queryFn: ({ signal }) =>
      apiClient.predictDuration({ description: debouncedDescription, clientId }, signal),
    enabled: isQueryEnabled,
    retry: (failureCount, error) => !isServiceUnavailableError(error) && failureCount < MAX_RETRIES,
    staleTime: 5 * 60 * 1000,
  });

  const isError = isQueryEnabled && query.isError;

  return {
    prediction: isQueryEnabled ? query.data : undefined,
    isLoading: isQueryEnabled && query.isFetching,
    isError,
    isUnavailable: isError && isServiceUnavailableError(query.error),
    error: isError ? query.error : null,
  };
};
