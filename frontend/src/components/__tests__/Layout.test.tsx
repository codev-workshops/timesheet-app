import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextType } from '../../contexts/AuthContextValue';
import Layout from '../Layout';

const PathProbe = () => {
  const location = useLocation();
  return <span data-testid="path-probe">{location.pathname}</span>;
};

const renderLayout = ({
  route = '/dashboard',
  authOverride,
}: {
  route?: string;
  authOverride?: Partial<AuthContextType>;
} = {}) => {
  const logout = vi.fn();
  const auth: AuthContextType = {
    user: { email: 'alice@example.com', createdAt: '2024-01-01T00:00:00Z' },
    login: vi.fn(),
    logout,
    isLoading: false,
    isAuthenticated: true,
    ...authOverride,
  };

  render(
    <MemoryRouter initialEntries={[route]}>
      <AuthContext.Provider value={auth}>
        <Layout>
          <PathProbe />
        </Layout>
      </AuthContext.Provider>
    </MemoryRouter>,
  );

  return { logout };
};

describe('Layout', () => {
  it('renders navigation items, user details, and children', () => {
    renderLayout();

    for (const item of ['Dashboard', 'Clients', 'Projects', 'Work Entries', 'Reports']) {
      expect(screen.getAllByText(item).length).toBeGreaterThan(0);
    }
    expect(screen.getByText('alice@example.com')).toBeInTheDocument();
    expect(screen.getByText('A')).toBeInTheDocument();
    expect(screen.getByTestId('path-probe')).toHaveTextContent('/dashboard');
  });

  it('shows the current page title from the route', () => {
    renderLayout({ route: '/clients' });

    const appBar = screen.getByRole('banner');
    expect(within(appBar).getByText('Clients')).toBeInTheDocument();
  });

  it('falls back to the app title on unknown routes', () => {
    renderLayout({ route: '/no-such-page' });

    expect(screen.getAllByText('Time Tracker').length).toBeGreaterThan(0);
  });

  it('navigates when a menu item is clicked', async () => {
    const user = userEvent.setup();
    renderLayout();

    const projectsItems = screen.getAllByText('Projects');
    await user.click(projectsItems[projectsItems.length - 1]);

    expect(screen.getByTestId('path-probe')).toHaveTextContent('/projects');
  });

  it('calls logout when the logout button is clicked', async () => {
    const user = userEvent.setup();
    const { logout } = renderLayout();

    await user.click(screen.getByRole('button', { name: /logout/i }));

    expect(logout).toHaveBeenCalledTimes(1);
  });

  it('toggles the mobile drawer', async () => {
    const user = userEvent.setup();
    renderLayout();

    const toggle = screen.getByRole('button', { name: 'open drawer' });
    await user.click(toggle);
    await user.click(toggle);

    expect(screen.getByTestId('path-probe')).toBeInTheDocument();
  });

  it('renders gracefully without a logged-in user', () => {
    renderLayout({ authOverride: { user: null, isAuthenticated: false } });

    expect(screen.queryByText('alice@example.com')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /logout/i })).toBeInTheDocument();
  });
});
