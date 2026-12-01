import { useMutation } from '@tanstack/react-query';
import apiClient from '../api/client';
import type { PredictDurationRequest, PredictDurationResponse } from '../types/api';

export const usePredictDuration = () =>
  useMutation<PredictDurationResponse, unknown, PredictDurationRequest>({
    mutationFn: (request) => apiClient.predictDuration(request),
  });
