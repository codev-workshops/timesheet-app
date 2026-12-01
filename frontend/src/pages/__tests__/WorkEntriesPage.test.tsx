import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import WorkEntriesPage from '../WorkEntriesPage';
import apiClient from '../../api/client';

vi.mock('../../api/client', () => ({
  default: {
    getWorkEntries: vi.fn(),
    getClients: vi.fn(),
    predictDuration: vi.fn(),
    createWorkEntry: vi.fn(),
    updateWorkEntry: vi.fn(),
    deleteWorkEntry: vi.fn(),
  },
}));

const mockedApi = vi.mocked(apiClient);

const renderPage = () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <WorkEntriesPage />
    </QueryClientProvider>
  );
};

const openNewEntryDialog = async () => {
  const user = userEvent.setup();
  renderPage();
  await user.click(await screen.findByRole('button', { name: /add work entry/i }));
  const dialog = await screen.findByRole('dialog');
  return { user, dialog };
};

const fillClientAndDescription = async (user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) => {
  await user.click(within(dialog).getByRole('combobox', { name: /client/i }));
  await user.click(await screen.findByRole('option', { name: 'Acme Corp' }));
  await user.type(within(dialog).getByLabelText(/description/i), 'Fix critical bug in login page');
};

describe('WorkEntriesPage duration prediction', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedApi.getWorkEntries.mockResolvedValue({ workEntries: [] });
    mockedApi.getClients.mockResolvedValue({ clients: [{ id: 1, name: 'Acme Corp' }] });
  });

  it('disables Predict until a client and description are set', async () => {
    const { user, dialog } = await openNewEntryDialog();
    const predictButton = within(dialog).getByRole('button', { name: /predict/i });
    expect(predictButton).toBeDisabled();

    await user.click(within(dialog).getByRole('combobox', { name: /client/i }));
    await user.click(await screen.findByRole('option', { name: 'Acme Corp' }));
    expect(predictButton).toBeDisabled();

    await user.type(within(dialog).getByLabelText(/description/i), 'Weekly sync');
    expect(predictButton).toBeEnabled();
  });

  it('shows the predicted hours and applies them to the hours field', async () => {
    mockedApi.predictDuration.mockResolvedValue({ predictedHours: 3.5, source: 'model' });
    const { user, dialog } = await openNewEntryDialog();
    await fillClientAndDescription(user, dialog);

    await user.click(within(dialog).getByRole('button', { name: /predict/i }));

    expect(mockedApi.predictDuration).toHaveBeenCalledWith({
      clientId: 1,
      description: 'Fix critical bug in login page',
      date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    });
    const prediction = await within(dialog).findByTestId('predicted-hours');
    expect(prediction).toHaveTextContent('Predicted: 3.5 hours');

    await user.click(within(prediction).getByRole('button', { name: /apply/i }));
    expect(within(dialog).getByLabelText(/hours/i)).toHaveValue(3.5);
  });

  it('clears a stale prediction when the description changes', async () => {
    mockedApi.predictDuration.mockResolvedValue({ predictedHours: 1.15, source: 'model' });
    const { user, dialog } = await openNewEntryDialog();
    await fillClientAndDescription(user, dialog);

    await user.click(within(dialog).getByRole('button', { name: /predict/i }));
    await within(dialog).findByTestId('predicted-hours');

    await user.type(within(dialog).getByLabelText(/description/i), ' and tests');
    expect(within(dialog).queryByTestId('predicted-hours')).not.toBeInTheDocument();
  });

  it('labels a fallback prediction as the client average', async () => {
    mockedApi.predictDuration.mockResolvedValue({ predictedHours: 2.25, source: 'historical_mean' });
    const { user, dialog } = await openNewEntryDialog();
    await fillClientAndDescription(user, dialog);

    await user.click(within(dialog).getByRole('button', { name: /predict/i }));

    expect(await within(dialog).findByTestId('predicted-hours')).toHaveTextContent(
      'Predicted: 2.25 hours (client average)'
    );
  });

  it('shows an error when prediction fails', async () => {
    mockedApi.predictDuration.mockRejectedValue({ response: { data: { error: 'Prediction unavailable' } } });
    const { user, dialog } = await openNewEntryDialog();
    await fillClientAndDescription(user, dialog);

    await user.click(within(dialog).getByRole('button', { name: /predict/i }));

    await waitFor(() => expect(within(dialog).getByText('Prediction unavailable')).toBeInTheDocument());
    expect(within(dialog).queryByTestId('predicted-hours')).not.toBeInTheDocument();
  });
});
