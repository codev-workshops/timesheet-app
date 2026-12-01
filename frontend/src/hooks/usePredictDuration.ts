import { useContext, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { skipToken, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import apiClient from '../api/client';
import { PredictionError } from '../api/predictionError';
import { AuthContext } from '../contexts/AuthContextValue';
import type { PredictDurationRequest, PredictDurationResponse } from '../types/api';
import {
  blockUnauthorizedPredictions,
  getPredictionQueryState,
  startPredictionCooldown,
  subscribeToPredictionQueryState,
} from './predictionQueryState';

type PredictDurationOptions = PredictDurationRequest & { enabled?: boolean };
type PredictDurationResult = UseQueryResult<PredictDurationResponse, PredictionError> & { isDebouncing: boolean };

const invalidRequest = new PredictionError('invalid_request');

export function usePredictDuration({
  description,
  clientId = null,
  date = null,
  enabled = true,
}: PredictDurationOptions): PredictDurationResult {
  const queryClient = useQueryClient();
  const auth = useContext(AuthContext);
  const session = useSyncExternalStore(subscribeToPredictionQueryState, getPredictionQueryState);
  const trimmed = description.trim();
  const request = useMemo(() => ({ description: trimmed, clientId, date }), [trimmed, clientId, date]);
  const [settled, setSettled] = useState<typeof request | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setSettled(request), 500);
    return () => clearTimeout(timer);
  }, [request]);

  const canPredict = enabled && (auth?.isAuthenticated ?? true) && !session.unauthorizedError;
  const validLength = trimmed.length >= 3 && trimmed.length <= 1000;
  const isDebouncing = canPredict && validLength && settled !== request;
  const input = canPredict && validLength && !isDebouncing ? request : null;

  const query = useQuery<PredictDurationResponse, PredictionError>({
    queryKey: input ? ['predictions', 'duration', input] : ['prediction-inactive'],
    queryFn: input ? async ({ signal }) => {
      const current = getPredictionQueryState();
      if (current.unauthorizedError) throw current.unauthorizedError;
      if (Date.now() < current.cooldownUntil) throw new PredictionError('rate_limited');

      try {
        return await apiClient.predictDuration(input, { signal });
      } catch (error) {
        if (!signal.aborted && error instanceof PredictionError) {
          if (error.kind === 'unauthorized') blockUnauthorizedPredictions(queryClient, error);
          if (error.kind === 'rate_limited') startPredictionCooldown(error.retryAfterSeconds);
        }
        throw error;
      }
    } : skipToken,
    // Keep the failed 429 observer enabled so cooldown expiry only wakes waiting queries.
    enabled: query => input !== null && (!session.cooldownUntil || query.state.error?.kind === 'rate_limited'),
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchInterval: false,
    staleTime: 60_000,
    gcTime: 300_000,
  });

  const error = enabled
    ? session.unauthorizedError ?? (trimmed.length > 1000 ? invalidRequest : query.error)
    : null;
  if (error) {
    return {
      ...query,
      data: undefined,
      error,
      isError: true,
      isLoadingError: true,
      isRefetchError: false,
      isPending: false,
      isPlaceholderData: false,
      isSuccess: false,
      isLoading: false,
      status: 'error',
      isDebouncing,
    };
  }

  return { ...query, isDebouncing };
}
