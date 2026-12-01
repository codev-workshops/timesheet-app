import { useQuery } from '@tanstack/react-query';
import apiClient from '../api/client';
import { type PredictionAccuracy } from '../types/api';

export const predictionAccuracyQueryKey = ['predictions', 'accuracy'] as const;

export const usePredictionAccuracy = () =>
  useQuery<PredictionAccuracy>({
    queryKey: predictionAccuracyQueryKey,
    queryFn: () => apiClient.getPredictionAccuracy(),
  });
