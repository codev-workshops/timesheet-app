import React, { useState } from 'react';
import {
  Box,
  Typography,
  Button,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  IconButton,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  TextField,
  Alert,
  CircularProgress,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  Chip,
} from '@mui/material';
import {
  Add as AddIcon,
  Edit as EditIcon,
  Delete as DeleteIcon,
} from '@mui/icons-material';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { DatePicker } from '@mui/x-date-pickers/DatePicker';
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider';
import { AdapterDateFns } from '@mui/x-date-pickers/AdapterDateFns';
import { format, isValid, parseISO } from 'date-fns';
import apiClient from '../api/client';
import { predictionAccuracyKey } from '../hooks/usePredictionAccuracy';
import { usePredictDuration } from '../hooks/usePredictDuration';
import type { CreateWorkEntryRequest, PredictDurationResponse, UpdateWorkEntryRequest, WorkEntry } from '../types/api';

type AppliedPrediction = Required<Pick<CreateWorkEntryRequest, 'predictedHours' | 'predictionModelVersion'>>;

function localDateKey(date: Date | null) {
  return date && isValid(date) ? format(date, 'yyyy-MM-dd') : null;
}

function parseEntryDate(date: WorkEntry['date']) {
  if (typeof date === 'string') return parseISO(date);

  const utc = new Date(date);
  const local = new Date(0, 0, 1);
  local.setFullYear(utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate());
  return local;
}

const WorkEntriesPage: React.FC = () => {
  const [open, setOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<WorkEntry | null>(null);
  const [formData, setFormData] = useState({
    clientId: 0,
    hours: '',
    description: '',
    date: new Date() as Date | null,
  });
  const [error, setError] = useState('');
  const [applied, setApplied] = useState<AppliedPrediction | 'changed' | null>(null);

  const queryClient = useQueryClient();

  const { data: workEntriesData, isLoading: entriesLoading } = useQuery({
    queryKey: ['workEntries'],
    queryFn: () => apiClient.getWorkEntries(),
  });

  const { data: clientsData, isLoading: clientsLoading } = useQuery({
    queryKey: ['clients'],
    queryFn: () => apiClient.getClients(),
  });

  const createMutation = useMutation({
    mutationFn: (entryData: CreateWorkEntryRequest) =>
      apiClient.createWorkEntry(entryData),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['workEntries'] });
      queryClient.invalidateQueries({ queryKey: predictionAccuracyKey });
      handleClose();
    },
    onError: (err: unknown) => {
      const error = err as { response?: { data?: { error?: string } } };
      setError(error.response?.data?.error || 'Failed to create work entry');
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: number; data: UpdateWorkEntryRequest }) =>
      apiClient.updateWorkEntry(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['workEntries'] });
      queryClient.invalidateQueries({ queryKey: predictionAccuracyKey });
      handleClose();
    },
    onError: (err: unknown) => {
      const error = err as { response?: { data?: { error?: string } } };
      setError(error.response?.data?.error || 'Failed to update work entry');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => apiClient.deleteWorkEntry(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['workEntries'] });
      queryClient.invalidateQueries({ queryKey: predictionAccuracyKey });
    },
    onError: (err: unknown) => {
      const error = err as { response?: { data?: { error?: string } } };
      setError(error.response?.data?.error || 'Failed to delete work entry');
    },
  });

  const workEntries = workEntriesData?.workEntries || [];
  const clients = clientsData?.clients || [];
  const submitting = createMutation.isPending || updateMutation.isPending;
  const date = localDateKey(formData.date);
  const predictionEnabled = open && !submitting && date !== null;
  const prediction = usePredictDuration({
    description: formData.description,
    clientId: formData.clientId || null,
    date,
    enabled: predictionEnabled,
  });
  const description = formData.description.trim();
  const canShowPrediction = predictionEnabled && description.length >= 3 && description.length <= 1000 && !prediction.error;
  const predictionLoading = canShowPrediction && (prediction.isDebouncing || prediction.isFetching);
  const suggestion = canShowPrediction && !predictionLoading && !prediction.isPlaceholderData ? prediction.data : undefined;

  const changePredictionInput = (changes: Partial<Pick<typeof formData, 'description' | 'clientId' | 'date'>>) => {
    const next = { ...formData, ...changes };
    if (applied && (
      next.description.trim() !== description ||
      next.clientId !== formData.clientId ||
      localDateKey(next.date) !== date
    )) {
      setApplied('changed');
    }
    setFormData(next);
  };

  const applySuggestion = (value: PredictDurationResponse) => {
    setApplied({ predictedHours: value.predictedHours, predictionModelVersion: value.modelVersion });
    setFormData(previous => ({ ...previous, hours: String(value.predictedHours) }));
  };

  const handleOpen = (entry?: WorkEntry) => {
    setApplied(null);
    if (entry) {
      setEditingEntry(entry);
      setFormData({
        clientId: entry.client_id,
        hours: entry.hours.toString(),
        description: entry.description || '',
        date: parseEntryDate(entry.date),
      });
    } else {
      setEditingEntry(null);
      setFormData({
        clientId: 0,
        hours: '',
        description: '',
        date: new Date(),
      });
    }
    setError('');
    setOpen(true);
  };

  const handleClose = () => {
    setOpen(false);
    setApplied(null);
    setEditingEntry(null);
    setFormData({
      clientId: 0,
      hours: '',
      description: '',
      date: new Date(),
    });
    setError('');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!formData.clientId) {
      setError('Please select a client');
      return;
    }

    const hours = parseFloat(formData.hours);
    if (!hours || hours <= 0 || hours > 24) {
      setError('Hours must be between 0 and 24');
      return;
    }

    if (!date) {
      setError('Please select a date');
      return;
    }

    const saveSuggestion = suggestion && (
      (!editingEntry && applied === null) ||
      (applied && applied !== 'changed' &&
        applied.predictedHours === suggestion.predictedHours &&
        applied.predictionModelVersion === suggestion.modelVersion)
    );
    const entryData: CreateWorkEntryRequest = {
      clientId: formData.clientId,
      hours,
      description: formData.description || undefined,
      date,
      ...(saveSuggestion && {
        predictedHours: suggestion.predictedHours,
        predictionModelVersion: suggestion.modelVersion,
      }),
    };

    if (editingEntry) {
      updateMutation.mutate({
        id: editingEntry.id,
        data: entryData,
      });
    } else {
      createMutation.mutate(entryData);
    }
  };

  const handleDelete = (entry: WorkEntry) => {
    if (window.confirm(`Are you sure you want to delete this ${entry.hours} hour entry for ${entry.client_name}?`)) {
      deleteMutation.mutate(entry.id);
    }
  };

  if (entriesLoading || clientsLoading) {
    return (
      <Box display="flex" justifyContent="center" alignItems="center" minHeight="400px">
        <CircularProgress />
      </Box>
    );
  }

  return (
    <LocalizationProvider dateAdapter={AdapterDateFns}>
      <Box>
        <Box display="flex" justifyContent="space-between" alignItems="center" mb={3}>
          <Typography variant="h4">Work Entries</Typography>
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => handleOpen()}>
            Add Work Entry
          </Button>
        </Box>

        {error && !open && (
          <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>
            {error}
          </Alert>
        )}

        {clients.length === 0 ? (
          <Paper sx={{ p: 3, textAlign: 'center' }}>
            <Typography color="text.secondary" sx={{ mb: 2 }}>
              You need to create at least one client before adding work entries.
            </Typography>
            <Button variant="contained" href="/clients">
              Create Client
            </Button>
          </Paper>
        ) : (
          <Paper>
            <TableContainer>
              <Table>
                <TableHead>
                  <TableRow>
                    <TableCell>Client</TableCell>
                    <TableCell>Date</TableCell>
                    <TableCell>Hours</TableCell>
                    <TableCell>Description</TableCell>
                    <TableCell align="right">Actions</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {workEntries.length > 0 ? (
                    workEntries.map((entry: WorkEntry) => (
                      <TableRow key={entry.id}>
                        <TableCell>
                          <Typography variant="subtitle1" fontWeight="medium">
                            {entry.client_name}
                          </Typography>
                        </TableCell>
                        <TableCell>
                          <Typography variant="body2">
                            {format(parseEntryDate(entry.date), 'P')}
                          </Typography>
                        </TableCell>
                        <TableCell>
                          <Chip 
                            label={`${entry.hours} hours`} 
                            color="primary" 
                            variant="outlined" 
                          />
                        </TableCell>
                        <TableCell>
                          {entry.description ? (
                            <Typography variant="body2" color="text.secondary">
                              {entry.description}
                            </Typography>
                          ) : (
                            <Chip label="No description" size="small" variant="outlined" />
                          )}
                        </TableCell>
                        <TableCell align="right">
                          <IconButton
                            onClick={() => handleOpen(entry)}
                            color="primary"
                            size="small"
                          >
                            <EditIcon />
                          </IconButton>
                          <IconButton
                            onClick={() => handleDelete(entry)}
                            color="error"
                            size="small"
                          >
                            <DeleteIcon />
                          </IconButton>
                        </TableCell>
                      </TableRow>
                    ))
                  ) : (
                    <TableRow>
                      <TableCell colSpan={5} align="center">
                        <Typography color="text.secondary" sx={{ py: 3 }}>
                          No work entries found. Add your first work entry to get started.
                        </Typography>
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>
          </Paper>
        )}

        <Dialog open={open} onClose={handleClose} maxWidth="sm" fullWidth>
          <DialogTitle>
            {editingEntry ? 'Edit Work Entry' : 'Add New Work Entry'}
          </DialogTitle>
          <form onSubmit={handleSubmit}>
            <DialogContent>
              {error && (
                <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>
                  {error}
                </Alert>
              )}
              <FormControl fullWidth margin="dense" required>
                <InputLabel id="work-entry-client">Client</InputLabel>
                <Select
                  labelId="work-entry-client"
                  label="Client"
                  value={formData.clientId}
                  onChange={(e) => changePredictionInput({ clientId: Number(e.target.value) })}
                  disabled={submitting}
                >
                  <MenuItem value={0}>Select a client</MenuItem>
                  {clients.map((client: { id: number; name: string }) => (
                    <MenuItem key={client.id} value={client.id}>
                      {client.name}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>

              <TextField
                margin="dense"
                label="Hours"
                type="number"
                fullWidth
                required
                inputProps={{ min: 0.01, max: 24, step: 0.01 }}
                value={formData.hours}
                onChange={(e) => setFormData({ ...formData, hours: e.target.value })}
                disabled={submitting}
              />

              <Box aria-live="polite" display="flex" alignItems="center" gap={1}>
                {predictionLoading && <CircularProgress size={18} aria-label="Loading suggested duration" />}
                {suggestion && (
                  <>
                    <Chip
                      size="small"
                      label={`Suggested: ${suggestion.predictedHours}h (${suggestion.lowerHours}–${suggestion.upperHours}h)`}
                    />
                    <Typography variant="caption" color="text.secondary">
                      {suggestion.intervalLevel.toLocaleString(undefined, { style: 'percent', maximumFractionDigits: 10 })} range
                    </Typography>
                    <Button
                      type="button"
                      size="small"
                      aria-label={`Apply suggested ${suggestion.predictedHours} hours`}
                      onClick={() => applySuggestion(suggestion)}
                    >
                      Apply
                    </Button>
                  </>
                )}
              </Box>

              <DatePicker
                label="Date"
                value={formData.date}
                onChange={(date) => changePredictionInput({ date })}
                slotProps={{
                  textField: {
                    fullWidth: true,
                    margin: 'dense',
                    disabled: submitting,
                  },
                }}
              />

              <TextField
                margin="dense"
                label="Description"
                fullWidth
                multiline
                rows={3}
                value={formData.description}
                onChange={(e) => changePredictionInput({ description: e.target.value })}
                disabled={submitting}
              />
            </DialogContent>
            <DialogActions>
              <Button onClick={handleClose} disabled={submitting}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="contained"
                disabled={submitting}
              >
                {submitting ? (
                  <CircularProgress size={24} />
                ) : (
                  editingEntry ? 'Update' : 'Create'
                )}
              </Button>
            </DialogActions>
          </form>
        </Dialog>
      </Box>
    </LocalizationProvider>
  );
};

export default WorkEntriesPage;
