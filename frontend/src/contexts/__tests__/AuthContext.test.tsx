import { Button, Typography } from '@mui/material';
import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuth } from '../../hooks/useAuth';
import { createTestQueryClient } from '../../test/utils';
import { AuthProvider } from '../AuthContext';

const api = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  login: vi.fn(),
}));

vi.mock('../../api/client', () => ({ default: api, apiClient: api }));

const user = { email: 'alice@example.com', createdAt: '2024-01-01T00:00:00Z' };

const Consumer = () => {
  const auth = useAuth();
  const [loginError, setLoginError] = useState('');
  return (
    <>
      <Typography data-testid="status">
        {auth.isLoading ? 'loading' : auth.isAuthenticated ? `signed in as ${auth.user?.email}` : 'signed out'}
      </Typography>
      <Typography data-testid="login-error">{loginError}</Typography>
      <Button onClick={() => auth.login('alice@example.com').catch((e: Error) => setLoginError(e.message))}>Log in</Button>
      <Button onClick={auth.logout}>Log out</Button>
    </>
  );
};

const renderProvider = () => {
  const queryClient = createTestQueryClient();
  queryClient.setQueryData(['cached'], 'stale');
  render(
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <Consumer />
      </AuthProvider>
    </QueryClientProvider>,
  );
  return { queryClient };
};

describe('AuthProvider', () => {
  beforeEach(() => {
    localStorage.clear();
    api.getCurrentUser.mockReset();
    api.login.mockReset();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it('finishes loading signed out when no email is stored', async () => {
    renderProvider();

    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('signed out'));
    expect(api.getCurrentUser).not.toHaveBeenCalled();
  });

  it('restores the session from the stored email', async () => {
    localStorage.setItem('userEmail', user.email);
    api.getCurrentUser.mockResolvedValue({ user });

    renderProvider();

    expect(screen.getByTestId('status')).toHaveTextContent('loading');
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent(`signed in as ${user.email}`));
  });

  it('clears the stored email when the session check fails', async () => {
    localStorage.setItem('userEmail', user.email);
    api.getCurrentUser.mockRejectedValue(new Error('expired'));

    renderProvider();

    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('signed out'));
    expect(localStorage.getItem('userEmail')).toBeNull();
  });

  it('logs in, stores the email and clears cached queries; logout reverses it', async () => {
    api.login.mockResolvedValue({ user });
    const { queryClient } = renderProvider();
    const ue = userEvent.setup();
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('signed out'));

    await ue.click(screen.getByRole('button', { name: 'Log in' }));

    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent(`signed in as ${user.email}`));
    expect(api.login).toHaveBeenCalledWith(user.email);
    expect(localStorage.getItem('userEmail')).toBe(user.email);
    expect(queryClient.getQueryData(['cached'])).toBeUndefined();

    queryClient.setQueryData(['cached'], 'again');
    await ue.click(screen.getByRole('button', { name: 'Log out' }));

    expect(screen.getByTestId('status')).toHaveTextContent('signed out');
    expect(localStorage.getItem('userEmail')).toBeNull();
    expect(queryClient.getQueryData(['cached'])).toBeUndefined();
  });

  it('rethrows login failures without signing in', async () => {
    api.login.mockRejectedValue(new Error('Invalid email'));
    renderProvider();
    const ue = userEvent.setup();
    await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('signed out'));

    await ue.click(screen.getByRole('button', { name: 'Log in' }));

    await waitFor(() => expect(screen.getByTestId('login-error')).toHaveTextContent('Invalid email'));
    expect(screen.getByTestId('status')).toHaveTextContent('signed out');
    expect(localStorage.getItem('userEmail')).toBeNull();
  });
});
