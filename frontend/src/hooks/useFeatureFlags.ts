import { useQuery } from '@tanstack/react-query';
import apiClient from '../api/client';
import { type FeatureFlags } from '../types/api';

const DEFAULT_FLAGS: FeatureFlags = {
  darkMode: false,
};

// Flags stay at their defaults (off) while loading or if the request fails.
export const useFeatureFlags = (): FeatureFlags => {
  const { data } = useQuery({
    queryKey: ['featureFlags'],
    queryFn: () => apiClient.getFeatureFlags(),
    staleTime: Infinity,
  });
  return { ...DEFAULT_FLAGS, ...data?.features };
};
