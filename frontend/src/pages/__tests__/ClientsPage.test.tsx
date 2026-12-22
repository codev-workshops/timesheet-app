import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiError, makeClient } from '../../test/fixtures';
import { renderWithProviders } from '../../test/utils';
import ClientsPage from '../ClientsPage';

const api = vi.hoisted(() => ({
  getClients: vi.fn(),
  createClient: vi.fn(),
  updateClient: vi.fn(),
  archiveClient: vi.fn(),
  archiveAllClients: vi.fn(),
  restoreClient: vi.fn(),
}));

vi.mock('../../api/client', () => ({ default: api, apiClient: api }));

const acme = makeClient({ id: 1, name: 'Acme Corp' });
const bare = makeClient({ id: 2, name: 'Bare Co', description: null, department: null, email: null });
const archived = makeClient({ id: 3, name: 'Old Co', archived_at: '2024-05-01T00:00:00Z' });

const renderPage = async () => {
  const result = renderWithProviders(<ClientsPage />, { route: '/clients' });
  await screen.findByText('Acme Corp');
  return { ...result, user: userEvent.setup() };
};

const dialog = () => screen.getByRole('dialog');
const field = (label: RegExp) => within(dialog()).getByLabelText(label);
const editButton = (row: number) => screen.getAllByTestId('EditIcon')[row].closest('button') as HTMLButtonElement;

describe('ClientsPage', () => {
  beforeEach(() => {
    api.getClients.mockReset().mockResolvedValue({ clients: [acme, bare, archived] });
    for (const method of [api.createClient, api.updateClient, api.archiveClient, api.archiveAllClients, api.restoreClient]) {
      method.mockReset().mockResolvedValue({});
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows a spinner while loading', () => {
    api.getClients.mockReturnValue(new Promise(() => undefined));
    renderWithProviders(<ClientsPage />);

    expect(screen.getByRole('progressbar')).toBeInTheDocument();
  });

  it('shows an empty state without clients', async () => {
    api.getClients.mockResolvedValue({ clients: [] });
    renderWithProviders(<ClientsPage />);

    expect(await screen.findByText(/No clients found/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Archive All' })).not.toBeInTheDocument();
  });

  it('renders client rows, including archived clients and placeholders', async () => {
    await renderPage();

    expect(api.getClients).toHaveBeenCalledWith(true);
    expect(screen.getAllByText('Engineering')).toHaveLength(2);
    expect(screen.getAllByText('contact@acme.test')).toHaveLength(2);
    expect(screen.getAllByText('-')).toHaveLength(2);
    expect(screen.getByText('No description')).toBeInTheDocument();
    expect(screen.getByText('Archived')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Restore Old Co' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Archive Acme Corp' })).toBeInTheDocument();
  });

  it('hides Archive All when every client is archived', async () => {
    api.getClients.mockResolvedValue({ clients: [archived] });
    renderWithProviders(<ClientsPage />);

    await screen.findByText('Old Co');
    expect(screen.queryByRole('button', { name: 'Archive All' })).not.toBeInTheDocument();
  });

  it('validates that a name is entered', async () => {
    const { user } = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Add Client' }));

    await user.type(field(/client name/i), '   ');
    fireEvent.submit(within(dialog()).getByRole('button', { name: 'Create' }).closest('form') as HTMLFormElement);

    expect(await screen.findByText('Client name is required')).toBeInTheDocument();
    expect(api.createClient).not.toHaveBeenCalled();
  });

  it('creates a client with all fields', async () => {
    const { user, queryClient } = await renderPage();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    await user.click(screen.getByRole('button', { name: 'Add Client' }));
    expect(within(dialog()).getByText('Add New Client')).toBeInTheDocument();

    await user.type(field(/client name/i), 'Initech');
    await user.type(field(/department/i), 'Sales');
    await user.type(field(/^email/i), 'hi@initech.test');
    await user.type(field(/description/i), 'Printers');
    await user.click(within(dialog()).getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.createClient).toHaveBeenCalledWith({
      name: 'Initech',
      department: 'Sales',
      email: 'hi@initech.test',
      description: 'Printers',
    });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['clients'] });
  });

  it('omits empty optional fields and shows a spinner while saving', async () => {
    api.createClient.mockReturnValue(new Promise(() => undefined));
    const { user } = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Add Client' }));

    await user.type(field(/client name/i), 'Initech');
    await user.click(within(dialog()).getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(within(dialog()).getByRole('progressbar')).toBeInTheDocument());
    expect(api.createClient).toHaveBeenCalledWith({
      name: 'Initech',
      department: undefined,
      email: undefined,
      description: undefined,
    });
    expect(field(/client name/i)).toBeDisabled();
  });

  it.each([
    [apiError('Client already exists'), 'Client already exists'],
    [new Error('network'), 'Failed to create client'],
  ])('shows create errors (%#)', async (error, message) => {
    api.createClient.mockRejectedValue(error);
    const { user } = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Add Client' }));

    await user.type(field(/client name/i), 'Initech');
    await user.click(within(dialog()).getByRole('button', { name: 'Create' }));

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it('edits an existing client', async () => {
    const { user } = await renderPage();
    await user.click(editButton(0));

    expect(within(dialog()).getByText('Edit Client')).toBeInTheDocument();
    expect(field(/client name/i)).toHaveValue('Acme Corp');
    expect(field(/department/i)).toHaveValue('Engineering');
    await user.clear(field(/client name/i));
    await user.type(field(/client name/i), 'Acme Inc');
    await user.click(within(dialog()).getByRole('button', { name: 'Update' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.updateClient).toHaveBeenCalledWith(1, {
      name: 'Acme Inc',
      department: 'Engineering',
      email: 'contact@acme.test',
      description: 'Main client',
    });
  });

  it('prefills empty strings for missing optional fields when editing', async () => {
    const { user } = await renderPage();
    await user.click(editButton(1));

    expect(field(/client name/i)).toHaveValue('Bare Co');
    expect(field(/department/i)).toHaveValue('');
    expect(field(/^email/i)).toHaveValue('');
    expect(field(/description/i)).toHaveValue('');
  });

  it.each([
    [apiError('Name taken'), 'Name taken'],
    [new Error('network'), 'Failed to update client'],
  ])('shows update errors (%#)', async (error, message) => {
    api.updateClient.mockRejectedValue(error);
    const { user } = await renderPage();
    await user.click(editButton(0));

    await user.click(within(dialog()).getByRole('button', { name: 'Update' }));

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it('closes the dialog on cancel', async () => {
    const { user } = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Add Client' }));

    await user.click(within(dialog()).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.createClient).not.toHaveBeenCalled();
  });

  it('archives a client after confirmation', async () => {
    const { user } = await renderPage();

    await user.click(screen.getByRole('button', { name: 'Archive Acme Corp' }));

    expect(within(dialog()).getByText(/Archive "Acme Corp"\?/)).toBeInTheDocument();
    await user.click(within(dialog()).getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(api.archiveClient).toHaveBeenCalledWith(1));
  });

  it('does not archive when confirmation is declined', async () => {
    const { user } = await renderPage();

    await user.click(screen.getByRole('button', { name: 'Archive Acme Corp' }));
    await user.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'Archive All' }));
    await user.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect(api.archiveClient).not.toHaveBeenCalled();
    expect(api.archiveAllClients).not.toHaveBeenCalled();
  });

  it.each([
    [apiError('Client not found'), 'Client not found'],
    [new Error('network'), 'Failed to archive client'],
  ])('shows archive errors (%#)', async (error, message) => {
    api.archiveClient.mockRejectedValue(error);
    const { user } = await renderPage();

    await user.click(screen.getByRole('button', { name: 'Archive Acme Corp' }));
    await user.click(within(dialog()).getByRole('button', { name: 'Archive' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect(await screen.findByText(message)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /close/i }));
    expect(screen.queryByText(message)).not.toBeInTheDocument();
  });

  it('archives all clients after confirmation and shows progress', async () => {
    let resolveArchive: (value: unknown) => void = () => undefined;
    api.archiveAllClients.mockReturnValue(new Promise((resolve) => { resolveArchive = resolve; }));
    const { user } = await renderPage();

    await user.click(screen.getByRole('button', { name: 'Archive All' }));
    await user.click(within(dialog()).getByRole('button', { name: 'Archive' }));

    expect(await screen.findByRole('button', { name: 'Archiving...' })).toBeDisabled();
    resolveArchive({});
    await waitFor(() => expect(screen.getByRole('button', { name: 'Archive All' })).toBeEnabled());
    expect(api.archiveAllClients).toHaveBeenCalledTimes(1);
  });

  it.each([
    [apiError('Forbidden'), 'Forbidden'],
    [new Error('network'), 'Failed to archive all clients'],
  ])('shows archive-all errors (%#)', async (error, message) => {
    api.archiveAllClients.mockRejectedValue(error);
    const { user } = await renderPage();

    await user.click(screen.getByRole('button', { name: 'Archive All' }));
    await user.click(within(dialog()).getByRole('button', { name: 'Archive' }));

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it('restores an archived client', async () => {
    const { user } = await renderPage();

    await user.click(screen.getByRole('button', { name: 'Restore Old Co' }));

    await waitFor(() => expect(api.restoreClient).toHaveBeenCalledWith(3));
  });

  it.each([
    [apiError('Already active'), 'Already active'],
    [new Error('network'), 'Failed to restore client'],
  ])('shows restore errors (%#)', async (error, message) => {
    api.restoreClient.mockRejectedValue(error);
    const { user } = await renderPage();

    await user.click(screen.getByRole('button', { name: 'Restore Old Co' }));

    expect(await screen.findByText(message)).toBeInTheDocument();
  });
});
