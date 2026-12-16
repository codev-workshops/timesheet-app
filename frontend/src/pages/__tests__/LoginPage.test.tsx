import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { apiError } from '../../test/fixtures';
import { renderWithProviders } from '../../test/utils';
import LoginPage from '../LoginPage';

const renderLogin = (login: (email: string) => Promise<void>) =>
  renderWithProviders(<LoginPage />, { route: '/login', auth: { login, user: null, isAuthenticated: false } });

describe('LoginPage', () => {
  it('disables submit until an email is entered', async () => {
    renderLogin(vi.fn());
    const user = userEvent.setup();
    const submit = screen.getByRole('button', { name: 'Log In' });

    expect(submit).toBeDisabled();
    await user.type(screen.getByLabelText(/email address/i), 'alice@example.com');
    expect(submit).toBeEnabled();
  });

  it('logs in and navigates to the dashboard', async () => {
    const login = vi.fn().mockResolvedValue(undefined);
    renderLogin(login);
    const user = userEvent.setup();

    await user.type(screen.getByLabelText(/email address/i), 'alice@example.com');
    await user.click(screen.getByRole('button', { name: 'Log In' }));

    expect(login).toHaveBeenCalledWith('alice@example.com');
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/dashboard'));
  });

  it('shows a spinner while logging in', async () => {
    let resolveLogin: () => void = () => undefined;
    const login = vi.fn(() => new Promise<void>((resolve) => { resolveLogin = resolve; }));
    renderLogin(login);
    const user = userEvent.setup();

    await user.type(screen.getByLabelText(/email address/i), 'alice@example.com');
    await user.click(screen.getByRole('button', { name: 'Log In' }));

    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    expect(screen.getByLabelText(/email address/i)).toBeDisabled();
    resolveLogin();
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/dashboard'));
  });

  it('shows the server error message on failure', async () => {
    renderLogin(vi.fn().mockRejectedValue(apiError('Invalid email format')));
    const user = userEvent.setup();

    await user.type(screen.getByLabelText(/email address/i), 'bad@example.com');
    await user.click(screen.getByRole('button', { name: 'Log In' }));

    expect(await screen.findByText('Invalid email format')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent('/login');
  });

  it('falls back to a generic error message', async () => {
    renderLogin(vi.fn().mockRejectedValue(new Error('network')));
    const user = userEvent.setup();

    await user.type(screen.getByLabelText(/email address/i), 'alice@example.com');
    await user.click(screen.getByRole('button', { name: 'Log In' }));

    expect(await screen.findByText('Login failed. Please try again.')).toBeInTheDocument();
  });
});
