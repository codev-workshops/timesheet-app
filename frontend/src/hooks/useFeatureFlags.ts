import { useQuery } from '@tanstack/react-query';
import apiClient from '../api/client';
import { type FeatureFlags } from '../types/api';

export const featureFlagsQueryKey = ['config', 'features'] as const;

export const useFeatureFlags = () => {
  const query = useQuery({
    queryKey: featureFlagsQueryKey,
    queryFn: () => apiClient.getFeatureFlags(),
    select: (data): FeatureFlags => data.features,
    staleTime: 5 * 60 * 1000,
  });

  const isEnabled = (flag: string): boolean => query.data?.[flag] === true;

  return { flags: query.data ?? {}, isEnabled, isLoading: query.isLoading };
};
