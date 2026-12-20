import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiError, makeClient, makeWorkEntry } from '../../test/fixtures';
import { renderWithProviders } from '../../test/utils';
import WorkEntriesPage from '../WorkEntriesPage';

const api = vi.hoisted(() => ({
  getClients: vi.fn(),
  getWorkEntries: vi.fn(),
  createWorkEntry: vi.fn(),
  updateWorkEntry: vi.fn(),
  deleteWorkEntry: vi.fn(),
  categorizeWorkEntry: vi.fn(),
}));

vi.mock('../../api/client', () => ({ default: api, apiClient: api }));
vi.mock('@mui/x-date-pickers/DatePicker', async () => {
  const { MockDatePicker } = await import('../../test/datePickerMock');
  return { DatePicker: MockDatePicker };
});

const acme = makeClient({ id: 1, name: 'Acme Corp' });
const globex = makeClient({ id: 2, name: 'Globex' });
const entry = makeWorkEntry({ id: 20, client_id: 1, client_name: 'Acme Corp', hours: 3, date: '2024-02-01', description: 'Planning' });
const archivedEntry = makeWorkEntry({
  id: 21,
  client_id: 9,
  client_name: '',
  hours: 1,
  date: '20240115',
  description: null,
});

type User = ReturnType<typeof userEvent.setup>;

const renderPage = async () => {
  const result = renderWithProviders(<WorkEntriesPage />, { route: '/work-entries' });
  await screen.findByText('Planning');
  return { ...result, user: userEvent.setup() };
};

const dialog = () => screen.getByRole('dialog');
const field = (label: RegExp) => within(dialog()).getByLabelText(label);
const submitForm = () =>
  fireEvent.submit(within(dialog()).getByRole('button', { name: /create|update/i }).closest('form') as HTMLFormElement);
const chooseClient = async (user: User, option: RegExp) => {
  await user.click(within(dialog()).getByRole('combobox', { name: 'Client' }));
  await user.click(within(screen.getByRole('listbox')).getByRole('option', { name: option }));
};
const setDate = (value: string) => fireEvent.change(field(/^date/i), { target: { value } });
const editButtons = () => screen.getAllByRole('button', { name: 'Edit work entry' });
const deleteButtons = () => screen.getAllByRole('button', { name: 'Delete work entry' });
const categorizeButtons = () => screen.getAllByRole('button', { name: 'Categorize work entry' });

describe('WorkEntriesPage', () => {
  beforeEach(() => {
    api.getClients.mockReset().mockResolvedValue({ clients: [acme, globex] });
    api.getWorkEntries.mockReset().mockResolvedValue({ workEntries: [entry, archivedEntry] });
    api.createWorkEntry.mockReset().mockResolvedValue({});
    api.updateWorkEntry.mockReset().mockResolvedValue({});
    api.deleteWorkEntry.mockReset().mockResolvedValue({});
    api.categorizeWorkEntry.mockReset().mockResolvedValue({
      workEntry: { ...entry, category: 'planning', summary: 'Sprint planning session.' },
      category: 'planning',
      summary: 'Sprint planning session.',
      source: 'llm',
      keptExisting: false,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows a spinner while loading', () => {
    api.getWorkEntries.mockReturnValue(new Promise(() => undefined));
    renderWithProviders(<WorkEntriesPage />);

    expect(screen.getByRole('progressbar')).toBeInTheDocument();
  });

  it('asks for a client first when there are no clients or entries', async () => {
    api.getClients.mockResolvedValue({ clients: [] });
    api.getWorkEntries.mockResolvedValue({ workEntries: [] });
    renderWithProviders(<WorkEntriesPage />);

    expect(await screen.findByText(/create at least one client/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Create Client' })).toHaveAttribute('href', '/clients');
    expect(screen.getByRole('button', { name: 'Add Work Entry' })).toBeDisabled();
  });

  it('shows an empty table when there are clients but no entries', async () => {
    api.getWorkEntries.mockResolvedValue({ workEntries: [] });
    renderWithProviders(<WorkEntriesPage />);

    expect(await screen.findByText(/No work entries found/)).toBeInTheDocument();
  });

  it('renders entries with hours and description placeholders', async () => {
    await renderPage();

    expect(screen.getByText('3 hours')).toBeInTheDocument();
    expect(screen.getByText('No description')).toBeInTheDocument();
    expect(api.getClients).toHaveBeenCalledWith(false);
  });

  it('validates client, hours and date', async () => {
    const { user } = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Add Work Entry' }));

    submitForm();
    expect(await within(dialog()).findByText('Please select a client')).toBeInTheDocument();

    await chooseClient(user, /Globex/);
    await user.type(field(/hours/i), '25');
    submitForm();
    expect(await within(dialog()).findByText('Hours must be between 0 and 24')).toBeInTheDocument();

    await user.clear(field(/hours/i));
    await user.type(field(/hours/i), '0');
    submitForm();
    expect(await within(dialog()).findByText('Hours must be between 0 and 24')).toBeInTheDocument();

    await user.clear(field(/hours/i));
    await user.type(field(/hours/i), '4');
    setDate('');
    submitForm();
    expect(await within(dialog()).findByText('Please select a date')).toBeInTheDocument();

    setDate('31/12/2024');
    submitForm();
    expect(await within(dialog()).findByText('Please enter a valid date')).toBeInTheDocument();

    await user.click(within(dialog()).getByRole('button', { name: /close/i }));
    expect(within(dialog()).queryByText('Please enter a valid date')).not.toBeInTheDocument();
    expect(api.createWorkEntry).not.toHaveBeenCalled();
  });

  it('creates a work entry', async () => {
    const { user, queryClient } = await renderPage();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    await user.click(screen.getByRole('button', { name: 'Add Work Entry' }));
    expect(within(dialog()).getByText('Add New Work Entry')).toBeInTheDocument();

    await chooseClient(user, /Globex/);
    await user.type(field(/hours/i), '2.5');
    await user.type(field(/description/i), 'Code review');
    setDate('2024-05-10');
    await user.click(within(dialog()).getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.createWorkEntry).toHaveBeenCalledWith({
      clientId: 2,
      hours: 2.5,
      description: 'Code review',
      date: '2024-05-10',
    });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['workEntries'] });
  });

  it('shows a spinner while saving', async () => {
    api.createWorkEntry.mockReturnValue(new Promise(() => undefined));
    const { user } = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Add Work Entry' }));

    await chooseClient(user, /Acme Corp/);
    await user.type(field(/hours/i), '1');
    await user.click(within(dialog()).getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(within(dialog()).getByRole('progressbar')).toBeInTheDocument());
    expect(api.createWorkEntry).toHaveBeenCalledWith(expect.objectContaining({ description: undefined }));
  });

  it.each([
    [apiError('Client is archived'), 'Client is archived'],
    [new Error('network'), 'Failed to create work entry'],
  ])('shows create errors (%#)', async (error, message) => {
    api.createWorkEntry.mockRejectedValue(error);
    const { user } = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Add Work Entry' }));

    await chooseClient(user, /Acme Corp/);
    await user.type(field(/hours/i), '1');
    await user.click(within(dialog()).getByRole('button', { name: 'Create' }));

    expect(await within(dialog()).findByText(message)).toBeInTheDocument();
  });

  it('updates an entry without sending an unchanged date', async () => {
    const { user } = await renderPage();
    await user.click(editButtons()[0]);

    expect(within(dialog()).getByText('Edit Work Entry')).toBeInTheDocument();
    expect(field(/hours/i)).toHaveValue(3);
    await user.clear(field(/hours/i));
    await user.type(field(/hours/i), '4');
    await user.click(within(dialog()).getByRole('button', { name: 'Update' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.updateWorkEntry).toHaveBeenCalledWith(20, { clientId: 1, hours: 4, description: 'Planning' });
  });

  it('sends the date only when it changed', async () => {
    const { user } = await renderPage();
    await user.click(editButtons()[0]);
    setDate('2024-02-01');
    await user.click(within(dialog()).getByRole('button', { name: 'Update' }));
    await waitFor(() => expect(api.updateWorkEntry).toHaveBeenCalledTimes(1));
    expect(api.updateWorkEntry.mock.calls[0][1]).not.toHaveProperty('date');

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await user.click(editButtons()[0]);
    setDate('2024-02-03');
    await user.click(within(dialog()).getByRole('button', { name: 'Update' }));

    await waitFor(() => expect(api.updateWorkEntry).toHaveBeenCalledTimes(2));
    expect(api.updateWorkEntry.mock.calls[1]).toEqual([20, expect.objectContaining({ date: '2024-02-03' })]);
  });

  it('keeps an archived client and a non-canonical stored date when editing', async () => {
    const { user } = await renderPage();
    await user.click(editButtons()[1]);

    expect(field(/^date/i)).toHaveValue('');
    expect(within(dialog()).getByText('Stored date: 20240115')).toBeInTheDocument();
    expect(within(dialog()).getByRole('combobox', { name: 'Client' })).toHaveTextContent('Archived client (#9) (Archived)');
    await user.click(within(dialog()).getByRole('button', { name: 'Update' }));

    await waitFor(() => expect(api.updateWorkEntry).toHaveBeenCalledWith(21, { clientId: 9, hours: 1, description: undefined }));
  });

  it('shows the archived client name when present', async () => {
    api.getWorkEntries.mockResolvedValue({ workEntries: [entry, { ...archivedEntry, client_name: 'Gone Co' }] });
    const { user } = await renderPage();
    await user.click(editButtons()[1]);

    expect(within(dialog()).getByRole('combobox', { name: 'Client' })).toHaveTextContent('Gone Co (#9) (Archived)');
  });

  it.each([
    [apiError('Entry not found'), 'Entry not found'],
    [new Error('network'), 'Failed to update work entry'],
  ])('shows update errors (%#)', async (error, message) => {
    api.updateWorkEntry.mockRejectedValue(error);
    const { user } = await renderPage();
    await user.click(editButtons()[0]);

    await user.click(within(dialog()).getByRole('button', { name: 'Update' }));

    expect(await within(dialog()).findByText(message)).toBeInTheDocument();
  });

  it('labels duplicate client names with their ids', async () => {
    api.getClients.mockResolvedValue({ clients: [acme, makeClient({ id: 5, name: 'Acme Corp ' })] });
    const { user } = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Add Work Entry' }));

    await user.click(within(dialog()).getByRole('combobox', { name: 'Client' }));

    expect(screen.getByRole('option', { name: 'Acme Corp (#1)' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /\(#5\)/ })).toBeInTheDocument();
  });

  it('closes the dialog on cancel', async () => {
    const { user } = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Add Work Entry' }));

    await user.click(within(dialog()).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('deletes an entry after confirmation', async () => {
    const { user, queryClient } = await renderPage();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');

    await user.click(deleteButtons()[0]);

    expect(
      within(dialog()).getByText('Are you sure you want to delete this 3 hour entry for Acme Corp?'),
    ).toBeInTheDocument();
    await user.click(within(dialog()).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(api.deleteWorkEntry).toHaveBeenCalledWith(20));
    await waitFor(() => expect(invalidate).toHaveBeenCalledWith({ queryKey: ['workEntries'] }));
  });

  it('does not delete when confirmation is declined', async () => {
    const { user } = await renderPage();

    await user.click(deleteButtons()[0]);
    await user.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect(api.deleteWorkEntry).not.toHaveBeenCalled();
  });

  it.each([
    [apiError('Entry not found'), 'Entry not found'],
    [new Error('network'), 'Failed to delete work entry'],
  ])('shows dismissible delete errors (%#)', async (error, message) => {
    api.deleteWorkEntry.mockRejectedValue(error);
    const { user } = await renderPage();

    await user.click(deleteButtons()[0]);
    await user.click(within(dialog()).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect(await screen.findByText(message)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /close/i }));
    expect(screen.queryByText(message)).not.toBeInTheDocument();
  });

  it('shows the stored category and summary for categorized entries', async () => {
    api.getWorkEntries.mockResolvedValue({
      workEntries: [{ ...entry, category: 'planning', summary: 'Sprint planning session.' }],
    });
    await renderPage();

    expect(screen.getByText('planning')).toBeInTheDocument();
    expect(screen.getByText('Sprint planning session.')).toBeInTheDocument();
  });

  it('does not repeat a fallback summary that equals the description', async () => {
    api.getWorkEntries.mockResolvedValue({ workEntries: [{ ...entry, category: 'other', summary: 'Planning' }] });
    await renderPage();

    expect(screen.getAllByText('Planning')).toHaveLength(1);
    expect(screen.getByText('other')).toBeInTheDocument();
  });

  it('categorizes an entry and refetches the list', async () => {
    const { user } = await renderPage();
    api.getWorkEntries.mockResolvedValue({
      workEntries: [{ ...entry, category: 'planning', summary: 'Sprint planning session.' }],
    });

    await user.click(categorizeButtons()[0]);

    await waitFor(() => expect(api.categorizeWorkEntry).toHaveBeenCalledWith(20));
    expect(await screen.findByText('Sprint planning session.')).toBeInTheDocument();
  });

  it('tells the user when the LLM was unavailable and the existing category was kept', async () => {
    const categorized = { ...entry, category: 'planning', summary: 'Sprint planning session.' };
    api.getWorkEntries.mockResolvedValue({ workEntries: [categorized] });
    api.categorizeWorkEntry.mockResolvedValue({
      workEntry: categorized, category: 'planning', summary: 'Sprint planning session.', source: 'fallback', keptExisting: true,
    });
    const { user } = await renderPage();

    await user.click(categorizeButtons()[0]);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('LLM unavailable, kept the existing category and summary.');
    expect(alert).toHaveClass('MuiAlert-standardInfo');
    expect(screen.getByText('planning')).toBeInTheDocument();
    await user.click(within(alert).getByRole('button', { name: /close/i }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows no LLM-unavailable message for a blank entry, which is never sent to the LLM', async () => {
    const blank = { ...entry, id: 22, description: '  ', category: 'other', summary: null };
    api.getWorkEntries.mockResolvedValue({ workEntries: [entry, blank] });
    api.categorizeWorkEntry.mockResolvedValue({
      workEntry: blank, category: 'other', summary: null, source: 'fallback', keptExisting: true,
    });
    const { user } = await renderPage();

    await user.click(categorizeButtons()[1]);

    await waitFor(() => expect(api.categorizeWorkEntry).toHaveBeenCalledWith(22));
    await waitFor(() => expect(api.getWorkEntries).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/LLM unavailable/)).not.toBeInTheDocument();
  });

  it.each([
    { source: 'llm', keptExisting: false },
    { source: 'fallback', keptExisting: false },
  ])('shows no LLM-unavailable message when the result was saved ($source)', async ({ source, keptExisting }) => {
    api.categorizeWorkEntry.mockResolvedValue({
      workEntry: { ...entry, category: 'other', summary: 'Planning' }, category: 'other', summary: 'Planning', source, keptExisting,
    });
    const { user } = await renderPage();

    await user.click(categorizeButtons()[0]);

    await waitFor(() => expect(api.categorizeWorkEntry).toHaveBeenCalledWith(20));
    await waitFor(() => expect(api.getWorkEntries).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/LLM unavailable/)).not.toBeInTheDocument();
  });

  it.each([
    [apiError('Too many categorization requests: limit is 10 per minute, please try again shortly'),
      'Too many categorization requests: limit is 10 per minute, please try again shortly'],
    [new Error('network'), 'Failed to categorize work entry'],
  ])('shows categorize errors including rate limiting (%#)', async (error, message) => {
    api.categorizeWorkEntry.mockRejectedValue(error);
    const { user } = await renderPage();

    await user.click(categorizeButtons()[0]);

    expect(await screen.findByText(message)).toBeInTheDocument();
  });
});
