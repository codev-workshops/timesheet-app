import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactElement, ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { AuthContext, type AuthContextType } from '../contexts/AuthContextValue';
import LocationProbe from './LocationProbe';

export const createTestQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false },
    },
  });

export const createQueryWrapper = (queryClient: QueryClient) => {
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return Wrapper;
};

export const renderWithProviders = (
  ui: ReactElement,
  {
    route = '/',
    queryClient = createTestQueryClient(),
    auth,
  }: { route?: string; queryClient?: QueryClient; auth?: Partial<AuthContextType> } = {},
) => {
  const authValue: AuthContextType = {
    user: { email: 'alice@example.com', createdAt: '2024-01-01T00:00:00Z' },
    login: async () => undefined,
    logout: () => undefined,
    isLoading: false,
    isAuthenticated: true,
    ...auth,
  };

  return {
    queryClient,
    ...render(
      <QueryClientProvider client={queryClient}>
        <AuthContext.Provider value={authValue}>
          <MemoryRouter initialEntries={[route]}>
            {ui}
            <LocationProbe />
          </MemoryRouter>
        </AuthContext.Provider>
      </QueryClientProvider>,
    ),
  };
};
