import { useContext } from 'react';
import { useQuery } from '@tanstack/react-query';
import apiClient from '../api/client';
import { AuthContext } from '../contexts/AuthContextValue';
import type { PredictionAccuracy } from '../types/api';

export const predictionAccuracyKey = ['predictions', 'accuracy'] as const;

interface PredictionAccuracyOptions {
  modelVersion?: string | null;
  enabled?: boolean;
}

export function usePredictionAccuracy({ modelVersion = null, enabled = true }: PredictionAccuracyOptions = {}) {
  const auth = useContext(AuthContext);
  return useQuery<PredictionAccuracy, Error>({
    queryKey: [...predictionAccuracyKey, { modelVersion: modelVersion ?? null }],
    queryFn: () => apiClient.getPredictionAccuracy({ modelVersion }),
    enabled: enabled && (auth?.isAuthenticated ?? true),
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchInterval: false,
    staleTime: 60_000,
    gcTime: 300_000,
  });
}
