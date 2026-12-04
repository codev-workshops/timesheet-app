import { useQuery } from '@tanstack/react-query';
import apiClient from '../api/client';
import { type FeatureFlags } from '../types/api';
import { useAuth } from './useAuth';

export const useFeatureFlags = () => {
  const { user } = useAuth();
  const query = useQuery({
    queryKey: ['config', 'features', user?.email],
    queryFn: () => apiClient.getFeatureFlags(),
    select: (data): FeatureFlags => data.features,
    enabled: !!user,
    staleTime: 5 * 60 * 1000,
  });

  const isEnabled = (flag: string): boolean => !!user && query.data?.[flag] === true;

  return { flags: query.data ?? {}, isEnabled, isLoading: query.isLoading };
};
