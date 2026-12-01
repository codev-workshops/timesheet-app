import type { PropsWithChildren } from 'react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import apiClient from '../api/client';
import { useAuth } from '../hooks/useAuth';
import { AuthProvider } from './AuthContext';

const firstTenant = 'synthetic-a@example.invalid';
const secondTenant = 'synthetic-b@example.invalid';
const workEntriesKey = ['workEntries'];
const otherKeys = [
  ['clients'], ['clientReport', 1], ['predictions', 'accuracy'], ['predictions', 'duration'],
];

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

it.each(['logout before login', 'direct account switch'])('clears tenant data on %s', async (transition) => {
  vi.spyOn(apiClient, 'login').mockImplementation(async (email) => ({
    user: { email, createdAt: '2024-02-29' },
  }));
  const client = new QueryClient();
  let completeSecondList!: (rows: string[]) => void;
  const secondList = new Promise<string[]>(resolve => { completeSecondList = resolve; });
  const loadSecondList = vi.fn(() => secondList);
  const pendingFirstRequest = vi.fn();

  function Wrapper({ children }: PropsWithChildren) {
    return <QueryClientProvider client={client}><AuthProvider>{children}</AuthProvider></QueryClientProvider>;
  }

  const { result } = renderHook(() => {
    const auth = useAuth();
    const entries = useQuery({
      queryKey: workEntriesKey,
      queryFn: auth.user?.email === secondTenant
        ? loadSecondList
        : async () => ['First tenant entry'],
      enabled: auth.isAuthenticated,
    });
    return { auth, entries };
  }, { wrapper: Wrapper });

  await act(async () => { await result.current.auth.login(firstTenant); });
  await waitFor(() => expect(result.current.entries.data).toEqual(['First tenant entry']));
  for (const key of otherKeys) client.setQueryData(key, 'First tenant data');
  const firstRequest = client.fetchQuery({
    queryKey: ['pendingFirstRequest'],
    queryFn: ({ signal }) => {
      signal.addEventListener('abort', pendingFirstRequest);
      return new Promise(() => {});
    },
  });
  const firstRequestCancelled = expect(firstRequest).rejects.toThrow('CancelledError');

  if (transition === 'logout before login') {
    act(() => result.current.auth.logout());
    expect(client.getQueryData(workEntriesKey)).toBeUndefined();
    for (const key of otherKeys) expect(client.getQueryData(key)).toBeUndefined();
  }
  await act(async () => { await result.current.auth.login(secondTenant); });
  await firstRequestCancelled;
  expect(pendingFirstRequest).toHaveBeenCalledOnce();
  expect(result.current.auth.user?.email).toBe(secondTenant);
  await waitFor(() => expect(loadSecondList).toHaveBeenCalledOnce());
  expect(result.current.entries.data).toBeUndefined();
  for (const key of otherKeys) expect(client.getQueryData(key)).toBeUndefined();
  completeSecondList(['Second tenant entry']);
  await waitFor(() => expect(result.current.entries.data).toEqual(['Second tenant entry']));
});
