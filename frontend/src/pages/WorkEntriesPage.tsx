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
  DialogContentText,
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
  AutoAwesome as CategorizeIcon,
} from '@mui/icons-material';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { DatePicker } from '@mui/x-date-pickers/DatePicker';
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider';
import { AdapterDateFns } from '@mui/x-date-pickers/AdapterDateFns';
import { format, isValid, parseISO } from 'date-fns';
import apiClient from '../api/client';
import { useClients } from '../hooks/useClients';
import { type WorkEntry } from '../types/api';

const WorkEntriesPage: React.FC = () => {
  const [open, setOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<WorkEntry | null>(null);
  const [entryToDelete, setEntryToDelete] = useState<WorkEntry | null>(null);
  const [dateEdited, setDateEdited] = useState(false);
  const [formData, setFormData] = useState<{
    clientId: number;
    hours: string;
    description: string;
    date: Date | null;
  }>({
    clientId: 0,
    hours: '',
    description: '',
    date: new Date(),
  });
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const queryClient = useQueryClient();

  const { data: workEntriesData, isLoading: entriesLoading } = useQuery({
    queryKey: ['workEntries'],
    queryFn: () => apiClient.getWorkEntries(),
  });

  const { data: clientsData, isLoading: clientsLoading } = useClients();

  const createMutation = useMutation({
    mutationFn: (entryData: { clientId: number; hours: number; description?: string; date: string }) =>
      apiClient.createWorkEntry(entryData),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['workEntries'] });
      handleClose();
    },
    onError: (err: unknown) => {
      const error = err as { response?: { data?: { error?: string } } };
      setError(error.response?.data?.error || 'Failed to create work entry');
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: number; data: { clientId?: number; hours?: number; description?: string; date?: string } }) =>
      apiClient.updateWorkEntry(id, data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['workEntries'] });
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
      void queryClient.invalidateQueries({ queryKey: ['workEntries'] });
    },
    onError: (err: unknown) => {
      const error = err as { response?: { data?: { error?: string } } };
      setError(error.response?.data?.error || 'Failed to delete work entry');
    },
  });

  const categorizeMutation = useMutation({
    mutationFn: (id: number) => apiClient.categorizeWorkEntry(id),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ['workEntries'] });
      // Blank entries never call the LLM, so a fallback for them says nothing about its availability.
      const llmWasCalled = Boolean(result.workEntry.description?.trim());
      if (result.source === 'fallback' && result.keptExisting && llmWasCalled) {
        setInfo('LLM unavailable, kept the existing category and summary.');
      }
    },
    onError: (err: unknown) => {
      const error = err as { response?: { data?: { error?: string } } };
      setError(error.response?.data?.error || 'Failed to categorize work entry');
    },
  });

  const workEntries = workEntriesData?.workEntries || [];
  const clients = clientsData?.clients || [];
  const normalizedClientNames = clients.map((client) => client.name.replace(/\s+/g, ' ').trim());
  const hasDuplicateClientNames = new Set(normalizedClientNames).size !== clients.length;

  const handleOpen = (entry?: WorkEntry) => {
    setDateEdited(false);
    if (entry) {
      const localDate = parseISO(entry.date);
      setEditingEntry(entry);
      setFormData({
        clientId: entry.client_id,
        hours: entry.hours.toString(),
        description: entry.description || '',
        date: format(localDate, 'yyyy-MM-dd') === entry.date ? localDate : null,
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

    const hours = Number.parseFloat(formData.hours);
    if (!hours || hours <= 0 || hours > 24) {
      setError('Hours must be between 0 and 24');
      return;
    }

    const entryData = {
      clientId: formData.clientId,
      hours,
      description: formData.description || undefined,
    };

    if (editingEntry && !dateEdited) {
      updateMutation.mutate({ id: editingEntry.id, data: entryData });
      return;
    }

    if (!formData.date) {
      setError('Please select a date');
      return;
    }

    if (!isValid(formData.date)) {
      setError('Please enter a valid date');
      return;
    }

    const date = format(formData.date, 'yyyy-MM-dd');

    if (editingEntry) {
      updateMutation.mutate({
        id: editingEntry.id,
        data: date === editingEntry.date ? entryData : { ...entryData, date },
      });
    } else {
      createMutation.mutate({ ...entryData, date });
    }
  };

  const handleDelete = (entry: WorkEntry) => {
    setEntryToDelete(entry);
  };

  const handleConfirmDelete = () => {
    if (!entryToDelete) return;
    deleteMutation.mutate(entryToDelete.id);
    setEntryToDelete(null);
  };

  if (entriesLoading || clientsLoading) {
    return (
      <Box role="status" display="flex" justifyContent="center" alignItems="center" minHeight="400px">
        <CircularProgress aria-label="Loading work entries" />
      </Box>
    );
  }

  return (
    <LocalizationProvider dateAdapter={AdapterDateFns}>
      <Box>
        <Box display="flex" flexWrap="wrap" gap={2} justifyContent="space-between" alignItems="center" mb={3}>
          <Typography variant="h4" component="h2">Work Entries</Typography>
          <Button
            variant="contained"
            startIcon={<AddIcon />}
            onClick={() => handleOpen()}
            disabled={clients.length === 0}
          >
            Add Work Entry
          </Button>
        </Box>

        {error && !open && (
          <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>
            {error}
          </Alert>
        )}

        {info && !open && (
          <Alert severity="info" sx={{ mb: 2 }} onClose={() => setInfo('')}>
            {info}
          </Alert>
        )}

        {clients.length === 0 && workEntries.length === 0 ? (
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
            <TableContainer tabIndex={0}>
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
                          <Typography variant="subtitle1" component="span" fontWeight="medium">
                            {entry.client_name}
                          </Typography>
                        </TableCell>
                        <TableCell>
                          <Typography variant="body2">
                            {entry.date}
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
                          {entry.category && (
                            <Chip label={entry.category} size="small" color="secondary" sx={{ mb: 0.5 }} />
                          )}
                          {entry.description ? (
                            <Typography variant="body2" color="text.secondary">
                              {entry.description}
                            </Typography>
                          ) : (
                            <Chip label="No description" size="small" variant="outlined" />
                          )}
                          {entry.summary && entry.summary !== entry.description && (
                            <Typography variant="caption" color="text.secondary" display="block" sx={{ fontStyle: 'italic' }}>
                              {entry.summary}
                            </Typography>
                          )}
                        </TableCell>
                        <TableCell align="right">
                          <IconButton
                            onClick={() => {
                              setError('');
                              setInfo('');
                              categorizeMutation.mutate(entry.id);
                            }}
                            color="secondary"
                            size="small"
                            aria-label="Categorize work entry"
                            disabled={categorizeMutation.isPending && categorizeMutation.variables === entry.id}
                          >
                            <CategorizeIcon />
                          </IconButton>
                          <IconButton
                            onClick={() => handleOpen(entry)}
                            color="primary"
                            size="small"
                            aria-label="Edit work entry"
                          >
                            <EditIcon />
                          </IconButton>
                          <IconButton
                            onClick={() => handleDelete(entry)}
                            color="error"
                            size="small"
                            aria-label="Delete work entry"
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
                <Alert severity="error" sx={{ mb: 1 }} onClose={() => setError('')}>
                  {error}
                </Alert>
              )}
              <FormControl fullWidth margin="dense" required>
                <InputLabel id="work-entry-client-label">Client</InputLabel>
                <Select
                  labelId="work-entry-client-label"
                  label="Client"
                  value={formData.clientId}
                  onChange={(e) => setFormData({ ...formData, clientId: Number(e.target.value) })}
                  disabled={createMutation.isPending || updateMutation.isPending}
                >
                  {editingEntry && !clients.some((client) => client.id === editingEntry.client_id) && (
                    <MenuItem key={editingEntry.client_id} value={editingEntry.client_id}>
                      {editingEntry.client_name || 'Archived client'} (#{editingEntry.client_id}) (Archived)
                    </MenuItem>
                  )}
                  {clients.map((client) => (
                    <MenuItem key={client.id} value={client.id}>
                      {client.name}{hasDuplicateClientNames ? ` (#${client.id})` : ''}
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
                disabled={createMutation.isPending || updateMutation.isPending}
              />

              <DatePicker
                label="Date"
                value={formData.date}
                onChange={(date) => {
                  setFormData({ ...formData, date });
                  setDateEdited(true);
                }}
                slotProps={{
                  textField: {
                    fullWidth: true,
                    margin: 'dense',
                    required: !editingEntry || dateEdited,
                    helperText: editingEntry && !dateEdited && !formData.date
                      ? `Stored date: ${editingEntry.date}`
                      : undefined,
                    disabled: createMutation.isPending || updateMutation.isPending,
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
                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                disabled={createMutation.isPending || updateMutation.isPending}
              />
            </DialogContent>
            <DialogActions>
              <Button onClick={handleClose} disabled={createMutation.isPending || updateMutation.isPending}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="contained"
                disabled={createMutation.isPending || updateMutation.isPending}
              >
                {createMutation.isPending || updateMutation.isPending ? (
                  <CircularProgress size={24} aria-label="Saving work entry" />
                ) : (
                  editingEntry ? 'Update' : 'Create'
                )}
              </Button>
            </DialogActions>
          </form>
        </Dialog>

        <Dialog
          open={entryToDelete !== null}
          onClose={() => setEntryToDelete(null)}
          aria-labelledby="delete-work-entry-dialog-title"
          aria-describedby="delete-work-entry-dialog-description"
        >
          <DialogTitle id="delete-work-entry-dialog-title">Delete Work Entry</DialogTitle>
          <DialogContent>
            <DialogContentText id="delete-work-entry-dialog-description">
              {entryToDelete
                ? `Are you sure you want to delete this ${entryToDelete.hours} hour entry for ${entryToDelete.client_name}?`
                : ''}
            </DialogContentText>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setEntryToDelete(null)}>Cancel</Button>
            <Button onClick={handleConfirmDelete} color="error" variant="contained">
              Delete
            </Button>
          </DialogActions>
        </Dialog>
      </Box>
    </LocalizationProvider>
  );
};

export default WorkEntriesPage;
