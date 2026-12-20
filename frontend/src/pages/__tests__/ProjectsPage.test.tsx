import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiError, makeClient, makeProject } from '../../test/fixtures';
import { renderWithProviders } from '../../test/utils';
import ProjectsPage from '../ProjectsPage';

const api = vi.hoisted(() => ({
  getClients: vi.fn(),
  getProjects: vi.fn(),
  createProject: vi.fn(),
  updateProject: vi.fn(),
  deleteProject: vi.fn(),
}));

vi.mock('../../api/client', () => ({ default: api, apiClient: api }));
vi.mock('@mui/x-date-pickers/DatePicker', async () => {
  const { MockDatePicker } = await import('../../test/datePickerMock');
  return { DatePicker: MockDatePicker };
});

const acme = makeClient({ id: 1, name: 'Acme Corp' });
const globex = makeClient({ id: 2, name: 'Globex' });
const website = makeProject({ id: 10, name: 'Website', client_id: 1, start_date: '2024-03-01', status: 'active' });
const migration = makeProject({
  id: 11,
  name: 'Migration',
  client_id: 9,
  client_name: 'Gone Co',
  start_date: '2024-02-30',
  status: 'on-hold',
  description: null,
});

type User = ReturnType<typeof userEvent.setup>;

const renderPage = async () => {
  const result = renderWithProviders(<ProjectsPage />, { route: '/projects' });
  await screen.findByText('Website');
  return { ...result, user: userEvent.setup() };
};

const dialog = () => screen.getByRole('dialog');
const field = (label: RegExp) => within(dialog()).getByLabelText(label);
const submitForm = () =>
  fireEvent.submit(within(dialog()).getByRole('button', { name: /create|update/i }).closest('form') as HTMLFormElement);
const chooseOption = async (user: User, label: string, option: RegExp) => {
  await user.click(within(dialog()).getByRole('combobox', { name: label }));
  await user.click(within(screen.getByRole('listbox')).getByRole('option', { name: option }));
};
const setDate = (value: string) => fireEvent.change(field(/start date/i), { target: { value } });

describe('ProjectsPage', () => {
  beforeEach(() => {
    api.getClients.mockReset().mockResolvedValue({ clients: [acme, globex] });
    api.getProjects.mockReset().mockResolvedValue({ projects: [website, migration] });
    api.createProject.mockReset().mockResolvedValue({ message: 'ok', project: website });
    api.updateProject.mockReset().mockResolvedValue({ message: 'ok', project: website });
    api.deleteProject.mockReset().mockResolvedValue({ message: 'ok' });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows a spinner while loading', () => {
    api.getProjects.mockReturnValue(new Promise(() => undefined));
    renderWithProviders(<ProjectsPage />);

    expect(screen.getByRole('progressbar')).toBeInTheDocument();
  });

  it('asks for a client first when there are no clients or projects', async () => {
    api.getClients.mockResolvedValue({ clients: [] });
    api.getProjects.mockResolvedValue({ projects: [] });
    renderWithProviders(<ProjectsPage />);

    expect(await screen.findByText(/create at least one client/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add Project' })).toBeDisabled();
  });

  it('shows an empty table when there are clients but no projects', async () => {
    api.getProjects.mockResolvedValue({ projects: [] });
    renderWithProviders(<ProjectsPage />);

    expect(await screen.findByText(/No projects found/)).toBeInTheDocument();
  });

  it('renders projects with status chips and description placeholders', async () => {
    api.getProjects.mockResolvedValue({
      projects: [website, migration, makeProject({ id: 12, name: 'Legacy', status: 'archived' as never })],
    });
    await renderPage();

    expect(screen.getByText('Active')).toBeInTheDocument();
    expect(screen.getByText('On hold')).toBeInTheDocument();
    expect(screen.getByText('archived')).toBeInTheDocument();
    expect(screen.getByText('No description')).toBeInTheDocument();
    expect(screen.getByText('Gone Co')).toBeInTheDocument();
    expect(api.getClients).toHaveBeenCalledWith(false);
  });

  it('validates name, client and start date', async () => {
    const { user } = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Add Project' }));

    submitForm();
    expect(await within(dialog()).findByText('Project name is required')).toBeInTheDocument();

    await user.type(field(/project name/i), 'Portal');
    submitForm();
    expect(await within(dialog()).findByText('Please select a client')).toBeInTheDocument();

    await chooseOption(user, 'Client', /Globex/);
    setDate('not-a-date');
    submitForm();
    expect(await within(dialog()).findByText('Please enter a valid start date')).toBeInTheDocument();

    setDate('2024-06-15');
    expect(field(/start date/i)).toHaveValue('2024-06-15');
    setDate('');
    expect(field(/start date/i)).toHaveValue('');
    submitForm();
    expect(await within(dialog()).findByText('Please enter a valid start date')).toBeInTheDocument();
    expect(api.createProject).not.toHaveBeenCalled();
  });

  it('creates a project', async () => {
    const { user } = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Add Project' }));
    expect(within(dialog()).getByText('Add New Project')).toBeInTheDocument();

    await user.type(field(/project name/i), 'Portal');
    await chooseOption(user, 'Client', /Globex/);
    await chooseOption(user, 'Status', /Completed/);
    setDate('2024-06-15');
    await user.click(within(dialog()).getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.createProject).toHaveBeenCalledWith({
      name: 'Portal',
      description: undefined,
      clientId: 2,
      status: 'completed',
      startDate: '2024-06-15',
    });
  });

  it('shows a spinner while saving', async () => {
    api.createProject.mockReturnValue(new Promise(() => undefined));
    const { user } = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Add Project' }));

    await user.type(field(/project name/i), 'Portal');
    await user.type(field(/description/i), 'Customer portal');
    await chooseOption(user, 'Client', /Acme Corp/);
    await user.click(within(dialog()).getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(within(dialog()).getByRole('progressbar')).toBeInTheDocument());
    expect(api.createProject).toHaveBeenCalledWith(expect.objectContaining({ description: 'Customer portal' }));
  });

  it.each([
    [apiError('Validation failed', ['name is too long', 'status is invalid']), 'name is too long, status is invalid'],
    [apiError('Client is archived'), 'Client is archived'],
    [new Error('network'), 'Failed to create project'],
  ])('shows create errors inside the dialog (%#)', async (error, message) => {
    api.createProject.mockRejectedValue(error);
    const { user } = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Add Project' }));

    await user.type(field(/project name/i), 'Portal');
    await chooseOption(user, 'Client', /Acme Corp/);
    await user.click(within(dialog()).getByRole('button', { name: 'Create' }));

    expect(await within(dialog()).findByText(message)).toBeInTheDocument();
  });

  it('updates a project without sending an unchanged start date', async () => {
    const { user } = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Edit Website' }));

    expect(within(dialog()).getByText('Edit Project')).toBeInTheDocument();
    expect(field(/start date/i)).toHaveValue('2024-03-01');
    await user.clear(field(/project name/i));
    await user.type(field(/project name/i), 'Website v2');
    await user.click(within(dialog()).getByRole('button', { name: 'Update' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.updateProject).toHaveBeenCalledWith(10, {
      name: 'Website v2',
      description: 'New marketing site',
      clientId: 1,
      status: 'active',
    });
  });

  it('sends the start date only when it changed', async () => {
    const { user } = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Edit Website' }));
    setDate('2024-03-01');
    await user.click(within(dialog()).getByRole('button', { name: 'Update' }));
    await waitFor(() => expect(api.updateProject).toHaveBeenCalledTimes(1));
    expect(api.updateProject.mock.calls[0][1]).not.toHaveProperty('startDate');

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Edit Website' }));
    setDate('2024-04-02');
    await user.click(within(dialog()).getByRole('button', { name: 'Update' }));

    await waitFor(() => expect(api.updateProject).toHaveBeenCalledTimes(2));
    expect(api.updateProject.mock.calls[1]).toEqual([10, expect.objectContaining({ startDate: '2024-04-02' })]);
  });

  it('keeps an archived client and an unparseable stored date when editing', async () => {
    const { user } = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Edit Migration' }));

    expect(field(/start date/i)).toHaveValue('');
    expect(within(dialog()).getByText('Stored date: 2024-02-30')).toBeInTheDocument();
    expect(within(dialog()).getByRole('combobox', { name: 'Client' })).toHaveTextContent('Gone Co (#9) (Archived)');
    expect(field(/description/i)).toHaveValue('');
    await user.click(within(dialog()).getByRole('button', { name: 'Update' }));

    await waitFor(() => expect(api.updateProject).toHaveBeenCalledWith(11, {
      name: 'Migration',
      description: '',
      clientId: 9,
      status: 'on-hold',
    }));
  });

  it('shows update errors', async () => {
    api.updateProject.mockRejectedValue(new Error('network'));
    const { user } = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Edit Website' }));

    await user.click(within(dialog()).getByRole('button', { name: 'Update' }));

    expect(await within(dialog()).findByText('Failed to update project')).toBeInTheDocument();
  });

  it('labels duplicate client names with their ids', async () => {
    api.getClients.mockResolvedValue({ clients: [acme, makeClient({ id: 5, name: 'Acme  Corp' })] });
    const { user } = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Add Project' }));

    await user.click(within(dialog()).getByRole('combobox', { name: 'Client' }));

    expect(screen.getByRole('option', { name: 'Acme Corp (#1)' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /\(#5\)/ })).toBeInTheDocument();
  });

  it('closes the dialog on cancel', async () => {
    const { user } = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Add Project' }));

    await user.click(within(dialog()).getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('deletes a project after confirmation', async () => {
    const { user } = await renderPage();

    await user.click(screen.getByRole('button', { name: 'Delete Website' }));

    expect(within(dialog()).getByText('Are you sure you want to delete "Website"?')).toBeInTheDocument();
    await user.click(within(dialog()).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(api.deleteProject).toHaveBeenCalledWith(10));
  });

  it('does not delete when confirmation is declined', async () => {
    const { user } = await renderPage();

    await user.click(screen.getByRole('button', { name: 'Delete Website' }));
    await user.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect(api.deleteProject).not.toHaveBeenCalled();
  });

  it('shows a dismissible delete error', async () => {
    api.deleteProject.mockRejectedValue(apiError('Project has work entries'));
    const { user } = await renderPage();

    await user.click(screen.getByRole('button', { name: 'Delete Website' }));
    await user.click(within(dialog()).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    expect(await screen.findByText('Project has work entries')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /close/i }));
    expect(screen.queryByText('Project has work entries')).not.toBeInTheDocument();
  });
});
