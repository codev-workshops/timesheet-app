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
  Chip,
} from '@mui/material';
import {
  Add as AddIcon,
  Edit as EditIcon,
  Archive as ArchiveIcon,
  Unarchive as UnarchiveIcon,
} from '@mui/icons-material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '../api/client';
import { CLIENTS_KEY, useClients } from '../hooks/useClients';
import { type Client } from '../types/api';

const ClientsPage: React.FC = () => {
  const [open, setOpen] = useState(false);
  const [editingClient, setEditingClient] = useState<Client | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<Client | 'all' | null>(null);
  const [formData, setFormData] = useState({ name: '', description: '', department: '', email: '' });
  const [error, setError] = useState('');

  const queryClient = useQueryClient();

  const { data: clientsData, isLoading } = useClients(true);

  const refreshClients = () => {
    void queryClient.invalidateQueries({ queryKey: CLIENTS_KEY });
  };

  const createMutation = useMutation({
    mutationFn: (clientData: { name: string; description?: string; department?: string; email?: string }) =>
      apiClient.createClient(clientData),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: CLIENTS_KEY });
      handleClose();
    },
    onError: (err: unknown) => {
      const error = err as { response?: { data?: { error?: string } } };
      setError(error.response?.data?.error || 'Failed to create client');
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, data }: { id: number; data: { name?: string; description?: string; department?: string; email?: string } }) =>
      apiClient.updateClient(id, data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: CLIENTS_KEY });
      handleClose();
    },
    onError: (err: unknown) => {
      const error = err as { response?: { data?: { error?: string } } };
      setError(error.response?.data?.error || 'Failed to update client');
    },
  });

  const archiveMutation = useMutation({
    mutationFn: (id: number) => apiClient.archiveClient(id),
    onSuccess: refreshClients,
    onError: (err: unknown) => {
      const error = err as { response?: { data?: { error?: string } } };
      setError(error.response?.data?.error || 'Failed to archive client');
    },
  });

  const archiveAllMutation = useMutation({
    mutationFn: () => apiClient.archiveAllClients(),
    onSuccess: refreshClients,
    onError: (err: unknown) => {
      const error = err as { response?: { data?: { error?: string } } };
      setError(error.response?.data?.error || 'Failed to archive all clients');
    },
  });

  const restoreMutation = useMutation({
    mutationFn: (id: number) => apiClient.restoreClient(id),
    onSuccess: refreshClients,
    onError: (err: unknown) => {
      const error = err as { response?: { data?: { error?: string } } };
      setError(error.response?.data?.error || 'Failed to restore client');
    },
  });

  const clients = clientsData?.clients || [];
  const activeClientCount = clients.filter((client) => !client.archived_at).length;

  const handleOpen = (client?: Client) => {
    if (client) {
      setEditingClient(client);
      setFormData({ 
        name: client.name, 
        description: client.description || '',
        department: client.department || '',
        email: client.email || ''
      });
    } else {
      setEditingClient(null);
      setFormData({ name: '', description: '', department: '', email: '' });
    }
    setError('');
    setOpen(true);
  };

  const handleClose = () => {
    setOpen(false);
    setEditingClient(null);
    setFormData({ name: '', description: '', department: '', email: '' });
    setError('');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!formData.name.trim()) {
      setError('Client name is required');
      return;
    }

    if (editingClient) {
      updateMutation.mutate({
        id: editingClient.id,
        data: {
          name: formData.name,
          description: formData.description || undefined,
          department: formData.department || undefined,
          email: formData.email || undefined,
        },
      });
    } else {
      createMutation.mutate({
        name: formData.name,
        description: formData.description || undefined,
        department: formData.department || undefined,
        email: formData.email || undefined,
      });
    }
  };

  const handleArchive = (client: Client) => {
    setArchiveTarget(client);
  };

  const handleArchiveAll = () => {
    setArchiveTarget('all');
  };

  const handleConfirmArchive = () => {
    if (archiveTarget === 'all') {
      archiveAllMutation.mutate();
    } else if (archiveTarget) {
      archiveMutation.mutate(archiveTarget.id);
    }
    setArchiveTarget(null);
  };

  const handleRestore = (client: Client) => {
    restoreMutation.mutate(client.id);
  };

  if (isLoading) {
    return (
      <Box role="status" display="flex" justifyContent="center" alignItems="center" minHeight="400px">
        <CircularProgress aria-label="Loading clients" />
      </Box>
    );
  }

  return (
    <Box>
      <Box display="flex" flexWrap="wrap" gap={2} justifyContent="space-between" alignItems="center" mb={3}>
        <Typography variant="h4" component="h2">Clients</Typography>
        <Box display="flex" gap={2}>
          {activeClientCount > 0 && (
            <Button
              variant="outlined"
              color="warning"
              startIcon={<ArchiveIcon />}
              onClick={handleArchiveAll}
              disabled={archiveAllMutation.isPending}
            >
              {archiveAllMutation.isPending ? 'Archiving...' : 'Archive All'}
            </Button>
          )}
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => handleOpen()}>
            Add Client
          </Button>
        </Box>
      </Box>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>
          {error}
        </Alert>
      )}

      <Paper>
        <TableContainer tabIndex={0}>
          <Table>
            <TableHead>
              <TableRow>
                <TableCell>Name</TableCell>
                <TableCell>Department</TableCell>
                <TableCell>Email</TableCell>
                <TableCell>Description</TableCell>
                <TableCell>Created</TableCell>
                <TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {clients.length > 0 ? (
                clients.map((client: Client) => (
                  <TableRow key={client.id}>
                    <TableCell>
                      <Box display="flex" alignItems="center" gap={1}>
                        <Typography variant="subtitle1" component="span" fontWeight="medium">
                          {client.name}
                        </Typography>
                        {client.archived_at && <Chip label="Archived" color="default" size="small" />}
                      </Box>
                    </TableCell>
                    <TableCell>
                      {client.department ? (
                        <Typography variant="body2" color="text.secondary">
                          {client.department}
                        </Typography>
                      ) : (
                        <Chip label="-" size="small" variant="outlined" />
                      )}
                    </TableCell>
                    <TableCell>
                      {client.email ? (
                        <Typography variant="body2" color="text.secondary">
                          {client.email}
                        </Typography>
                      ) : (
                        <Chip label="-" size="small" variant="outlined" />
                      )}
                    </TableCell>
                    <TableCell>
                      {client.description ? (
                        <Typography variant="body2" color="text.secondary">
                          {client.description}
                        </Typography>
                      ) : (
                        <Chip label="No description" size="small" variant="outlined" />
                      )}
                    </TableCell>
                    <TableCell>
                      <Typography variant="body2" color="text.secondary">
                        {new Date(client.created_at).toLocaleDateString()}
                      </Typography>
                    </TableCell>
                    <TableCell align="right">
                      <IconButton
                        aria-label="Edit client"
                        onClick={() => handleOpen(client)}
                        color="primary"
                        size="small"
                      >
                        <EditIcon />
                      </IconButton>
                      {client.archived_at ? (
                        <IconButton
                          onClick={() => handleRestore(client)}
                          color="success"
                          size="small"
                          disabled={restoreMutation.isPending}
                          aria-label={`Restore ${client.name}`}
                        >
                          <UnarchiveIcon />
                        </IconButton>
                      ) : (
                        <IconButton
                          onClick={() => handleArchive(client)}
                          color="warning"
                          size="small"
                          disabled={archiveMutation.isPending}
                          aria-label={`Archive ${client.name}`}
                        >
                          <ArchiveIcon />
                        </IconButton>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              ) : (
                <TableRow>
                  <TableCell colSpan={6} align="center">
                    <Typography color="text.secondary" sx={{ py: 3 }}>
                      No clients found. Create your first client to get started.
                    </Typography>
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
      </Paper>

      <Dialog open={open} onClose={handleClose} maxWidth="sm" fullWidth>
        <DialogTitle>
          {editingClient ? 'Edit Client' : 'Add New Client'}
        </DialogTitle>
        <form onSubmit={handleSubmit}>
          <DialogContent>
            <TextField
              margin="dense"
              label="Client Name"
              fullWidth
              required
              value={formData.name}
              onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              disabled={createMutation.isPending || updateMutation.isPending}
            />
            <TextField
              margin="dense"
              label="Department"
              fullWidth
              value={formData.department}
              onChange={(e) => setFormData({ ...formData, department: e.target.value })}
              disabled={createMutation.isPending || updateMutation.isPending}
            />
            <TextField
              margin="dense"
              label="Email"
              fullWidth
              type="email"
              value={formData.email}
              onChange={(e) => setFormData({ ...formData, email: e.target.value })}
              disabled={createMutation.isPending || updateMutation.isPending}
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
                <CircularProgress size={24} aria-label="Saving client" />
              ) : (
                editingClient ? 'Update' : 'Create'
              )}
            </Button>
          </DialogActions>
        </form>
      </Dialog>

      <Dialog
        open={archiveTarget !== null}
        onClose={() => setArchiveTarget(null)}
        aria-labelledby="archive-client-dialog-title"
        aria-describedby="archive-client-dialog-description"
      >
        <DialogTitle id="archive-client-dialog-title">
          {archiveTarget === 'all' ? 'Archive All Clients' : 'Archive Client'}
        </DialogTitle>
        <DialogContent>
          <DialogContentText id="archive-client-dialog-description">
            {archiveTarget === 'all'
              ? 'Archive all active clients for every user? Existing projects and work entries will be preserved, but these clients cannot be selected for new entries or projects.'
              : archiveTarget
                ? `Archive "${archiveTarget.name}"? Existing projects and work entries will be preserved, but the client cannot be selected for new entries or projects.`
                : ''}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setArchiveTarget(null)}>Cancel</Button>
          <Button onClick={handleConfirmArchive} color="warning" variant="contained">
            Archive
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};

export default ClientsPage;
