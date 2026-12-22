import { useQuery } from '@tanstack/react-query';
import apiClient from '../api/client';

export function useAuthMode() {
  return useQuery({ queryKey: ['auth-mode'], queryFn: () => apiClient.getAuthMode() });
}
