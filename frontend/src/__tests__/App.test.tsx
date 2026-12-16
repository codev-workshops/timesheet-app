import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';

const api = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  getClients: vi.fn(),
  getWorkEntries: vi.fn(),
}));

vi.mock('../api/client', () => ({ default: api, apiClient: api }));

describe('App', () => {
  beforeEach(() => {
    localStorage.clear();
    api.getCurrentUser.mockReset();
    api.getClients.mockReset().mockResolvedValue({ clients: [] });
    api.getWorkEntries.mockReset().mockResolvedValue({ workEntries: [] });
  });

  it('redirects unauthenticated users to the login page', async () => {
    window.history.pushState({}, '', '/clients');

    render(<App />);

    expect(await screen.findByRole('button', { name: 'Log In' })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/login');
  });

  it('shows a loading state, then routes authenticated users to the dashboard', async () => {
    localStorage.setItem('userEmail', 'alice@example.com');
    api.getCurrentUser.mockResolvedValue({ user: { email: 'alice@example.com', createdAt: '2024-01-01T00:00:00Z' } });
    window.history.pushState({}, '', '/');

    render(<App />);

    expect(screen.getByText('Loading...')).toBeInTheDocument();
    expect(await screen.findByText('Quick Actions')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/dashboard');
  });
});
