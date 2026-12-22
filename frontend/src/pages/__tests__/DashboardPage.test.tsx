import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeClient, makeWorkEntry } from '../../test/fixtures';
import { renderWithProviders } from '../../test/utils';
import DashboardPage from '../DashboardPage';

const api = vi.hoisted(() => ({
  getClients: vi.fn(),
  getWorkEntries: vi.fn(),
}));

vi.mock('../../api/client', () => ({ default: api, apiClient: api }));

const entries = Array.from({ length: 6 }, (_, i) =>
  makeWorkEntry({
    id: i + 1,
    client_name: `Client ${i + 1}`,
    hours: 1.5,
    description: i === 0 ? null : `Task ${i + 1}`,
  }),
);

describe('DashboardPage', () => {
  beforeEach(() => {
    api.getClients.mockReset().mockResolvedValue({ clients: [makeClient(), makeClient({ id: 2, name: 'Globex' })] });
    api.getWorkEntries.mockReset().mockResolvedValue({ workEntries: entries });
  });

  it('shows totals and the five most recent entries', async () => {
    renderWithProviders(<DashboardPage />, { route: '/dashboard' });

    expect(await screen.findByText('9.00')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByText('6')).toBeInTheDocument();
    expect(screen.getByText('Client 5')).toBeInTheDocument();
    expect(screen.queryByText('Client 6')).not.toBeInTheDocument();
    expect(screen.getByText('Task 2')).toBeInTheDocument();
    expect(api.getClients).toHaveBeenCalledWith(false);
  });

  it('shows an empty state without work entries', async () => {
    api.getClients.mockResolvedValue({ clients: [] });
    api.getWorkEntries.mockResolvedValue({ workEntries: [] });
    renderWithProviders(<DashboardPage />, { route: '/dashboard' });

    expect(await screen.findByText('No work entries yet')).toBeInTheDocument();
    expect(screen.getByText('0.00')).toBeInTheDocument();
  });

  it.each([
    ['Total Clients', '/clients'],
    ['Total Work Entries', '/work-entries'],
    ['Total Hours', '/reports'],
  ])('navigates from the %s card', async (title, path) => {
    renderWithProviders(<DashboardPage />, { route: '/dashboard' });
    const user = userEvent.setup();

    await user.click(screen.getByText(title));

    expect(screen.getByTestId('location')).toHaveTextContent(path);
  });

  it.each([
    ['Add Entry', '/work-entries'],
    ['Add Client', '/clients'],
    ['Add Work Entry', '/work-entries'],
    ['View Reports', '/reports'],
  ])('navigates from the %s button', async (name, path) => {
    renderWithProviders(<DashboardPage />, { route: '/dashboard' });
    const user = userEvent.setup();

    await user.click(screen.getByRole('button', { name }));

    expect(screen.getByTestId('location')).toHaveTextContent(path);
  });
});
