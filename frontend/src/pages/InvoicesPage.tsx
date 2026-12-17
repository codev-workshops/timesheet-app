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
  Divider,
  Grid,
  Tooltip,
  Stack,
} from '@mui/material';
import {
  Add as AddIcon,
  Visibility as ViewIcon,
  PictureAsPdf as PdfIcon,
  Delete as DeleteIcon,
  Send as SendIcon,
  CheckCircle as PaidIcon,
  Block as VoidIcon,
  Clear as ClearIcon,
} from '@mui/icons-material';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import apiClient from '../api/client';
import type {
  Client,
  CreateInvoiceRequest,
  Invoice,
  InvoiceFilters,
  InvoiceStatus,
} from '../types/api';

const STATUS_CHIP_COLOR: Record<InvoiceStatus, 'default' | 'info' | 'success' | 'error'> = {
  draft: 'default',
  sent: 'info',
  paid: 'success',
  void: 'error',
};

const STATUS_LABEL: Record<InvoiceStatus, string> = {
  draft: 'Draft',
  sent: 'Sent',
  paid: 'Paid',
  void: 'Void',
};

function formatDateInput(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getDefaultPeriodStart(): string {
  const now = new Date();
  return formatDateInput(new Date(now.getFullYear(), now.getMonth(), 1));
}

function getDefaultPeriodEnd(): string {
  return formatDateInput(new Date());
}

function getDefaultDueDate(): string {
  const date = new Date();
  date.setDate(date.getDate() + 30);
  return formatDateInput(date);
}

function formatMoney(amount: number, currency: string): string {
  const code = currency || 'USD';
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: code,
    }).format(amount);
  } catch {
    return `${code} ${amount.toFixed(2)}`;
  }
}

function extractErrorMessage(err: unknown, fallback: string): string {
  const error = err as { response?: { data?: { error?: string } } };
  return error.response?.data?.error || fallback;
}

const InvoicesPage: React.FC = () => {
  const queryClient = useQueryClient();

  // Filters
  const [filterClientId, setFilterClientId] = useState<number>(0);
  const [filterStatus, setFilterStatus] = useState<InvoiceStatus | ''>('');
  const [filterStartDate, setFilterStartDate] = useState<string>('');
  const [filterEndDate, setFilterEndDate] = useState<string>('');

  // Page-level feedback
  const [error, setError] = useState('');

  // Create dialog state
  const [createOpen, setCreateOpen] = useState(false);
  const [createError, setCreateError] = useState('');
  const [createForm, setCreateForm] = useState({
    clientId: 0,
    periodStart: getDefaultPeriodStart(),
    periodEnd: getDefaultPeriodEnd(),
    taxRate: '0',
    dueDate: getDefaultDueDate(),
    notes: '',
  });

  // Detail dialog state
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<number | null>(null);
  const [detailError, setDetailError] = useState('');

  const filters: InvoiceFilters = {
    ...(filterClientId > 0 ? { clientId: filterClientId } : {}),
    ...(filterStatus ? { status: filterStatus } : {}),
    ...(filterStartDate ? { startDate: filterStartDate } : {}),
    ...(filterEndDate ? { endDate: filterEndDate } : {}),
  };

  const hasActiveFilters = Boolean(
    filterClientId > 0 || filterStatus || filterStartDate || filterEndDate
  );

  const { data: clientsData, isLoading: clientsLoading } = useQuery({
    queryKey: ['clients'],
    queryFn: () => apiClient.getClients(),
  });

  const { data: invoicesData, isLoading: invoicesLoading } = useQuery({
    queryKey: ['invoices', filters],
    queryFn: () => apiClient.getInvoices(filters),
  });

  const previewEnabled =
    createOpen &&
    createForm.clientId > 0 &&
    Boolean(createForm.periodStart) &&
    Boolean(createForm.periodEnd) &&
    createForm.periodStart <= createForm.periodEnd;

  const {
    data: unbilledPreview,
    isLoading: previewLoading,
    error: previewQueryError,
  } = useQuery({
    queryKey: ['unbilledEntries', createForm.clientId, createForm.periodStart, createForm.periodEnd],
    queryFn: () =>
      apiClient.getClientUnbilledEntries(
        createForm.clientId,
        createForm.periodStart,
        createForm.periodEnd
      ),
    enabled: previewEnabled,
  });

  const {
    data: invoiceDetailData,
    isLoading: detailLoading,
    error: detailQueryError,
  } = useQuery({
    queryKey: ['invoice', selectedInvoiceId],
    queryFn: () => apiClient.getInvoice(selectedInvoiceId as number),
    enabled: selectedInvoiceId !== null,
  });

  const createMutation = useMutation({
    mutationFn: (payload: CreateInvoiceRequest) => apiClient.createInvoice(payload),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ['invoices'] });
      queryClient.invalidateQueries({ queryKey: ['workEntries'] });
      queryClient.invalidateQueries({ queryKey: ['unbilledEntries'] });
      handleCloseCreate();
      setSelectedInvoiceId(result.invoice.id);
    },
    onError: (err: unknown) => {
      setCreateError(extractErrorMessage(err, 'Failed to generate invoice'));
    },
  });

  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: number; status: Exclude<InvoiceStatus, 'draft'> }) =>
      apiClient.updateInvoiceStatus(id, status),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['invoices'] });
      queryClient.invalidateQueries({ queryKey: ['invoice', variables.id] });
      queryClient.invalidateQueries({ queryKey: ['workEntries'] });
      queryClient.invalidateQueries({ queryKey: ['unbilledEntries'] });
      setDetailError('');
    },
    onError: (err: unknown) => {
      setDetailError(extractErrorMessage(err, 'Failed to update invoice status'));
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => apiClient.deleteInvoice(id),
    onSuccess: (_data, deletedId) => {
      queryClient.invalidateQueries({ queryKey: ['invoices'] });
      queryClient.invalidateQueries({ queryKey: ['workEntries'] });
      queryClient.invalidateQueries({ queryKey: ['unbilledEntries'] });
      if (selectedInvoiceId === deletedId) {
        setSelectedInvoiceId(null);
      }
      setDetailError('');
    },
    onError: (err: unknown) => {
      const msg = extractErrorMessage(err, 'Failed to delete invoice');
      if (selectedInvoiceId !== null) {
        setDetailError(msg);
      } else {
        setError(msg);
      }
    },
  });

  const downloadPdfMutation = useMutation({
    mutationFn: async ({ id, invoiceNumber }: { id: number; invoiceNumber: string }) => {
      const blob = await apiClient.downloadInvoicePdf(id);
      return { blob, invoiceNumber };
    },
    onSuccess: ({ blob, invoiceNumber }) => {
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${invoiceNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
    },
    onError: (err: unknown) => {
      const msg = extractErrorMessage(err, 'Failed to download invoice PDF');
      if (selectedInvoiceId !== null) {
        setDetailError(msg);
      } else {
        setError(msg);
      }
    },
  });

  const clients: Client[] = clientsData?.clients || [];
  const invoices: Invoice[] = invoicesData?.invoices || [];
  const detailInvoice: Invoice | undefined = invoiceDetailData?.invoice;

  const handleOpenCreate = () => {
    setCreateForm({
      clientId: 0,
      periodStart: getDefaultPeriodStart(),
      periodEnd: getDefaultPeriodEnd(),
      taxRate: '0',
      dueDate: getDefaultDueDate(),
      notes: '',
    });
    setCreateError('');
    setCreateOpen(true);
  };

  const handleCloseCreate = () => {
    setCreateOpen(false);
    setCreateError('');
  };

  const handleClearFilters = () => {
    setFilterClientId(0);
    setFilterStatus('');
    setFilterStartDate('');
    setFilterEndDate('');
  };

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError('');

    if (!createForm.clientId) {
      setCreateError('Please select a client');
      return;
    }
    if (!createForm.periodStart || !createForm.periodEnd) {
      setCreateError('Please select a billing period');
      return;
    }
    if (createForm.periodStart > createForm.periodEnd) {
      setCreateError('Period start date must be on or before period end date');
      return;
    }

    const parsedTaxRate = createForm.taxRate.trim() === '' ? 0 : parseFloat(createForm.taxRate);
    if (Number.isNaN(parsedTaxRate) || parsedTaxRate < 0 || parsedTaxRate > 100) {
      setCreateError('Tax rate must be between 0 and 100');
      return;
    }

    createMutation.mutate({
      clientId: createForm.clientId,
      periodStart: createForm.periodStart,
      periodEnd: createForm.periodEnd,
      taxRate: parsedTaxRate,
      dueDate: createForm.dueDate || undefined,
      notes: createForm.notes.trim() || undefined,
    });
  };

  const handleStatusChange = (invoice: Invoice, nextStatus: Exclude<InvoiceStatus, 'draft'>) => {
    if (nextStatus === 'void') {
      if (!window.confirm(`Void invoice ${invoice.invoice_number}? Its work entries will become unbilled again.`)) {
        return;
      }
    }
    statusMutation.mutate({ id: invoice.id, status: nextStatus });
  };

  const handleDelete = (invoice: Invoice) => {
    if (window.confirm(`Delete draft invoice ${invoice.invoice_number}?`)) {
      deleteMutation.mutate(invoice.id);
    }
  };

  const roundCurrency = (value: number) =>
    Math.round(Number((value * 100).toPrecision(12))) / 100;
  const parsedTaxRatePreview =
    createForm.taxRate.trim() === '' ? 0 : Math.max(0, parseFloat(createForm.taxRate) || 0);
  const previewSubtotal = unbilledPreview?.subtotal ?? 0;
  const previewTaxAmount = roundCurrency(previewSubtotal * (parsedTaxRatePreview / 100));
  const previewTotal = roundCurrency(previewSubtotal + previewTaxAmount);
  const previewHasRate = unbilledPreview?.client.hourly_rate != null;
  const previewEntryCount = unbilledPreview?.workEntries.length ?? 0;

  const canGenerate =
    !createMutation.isPending &&
    previewEnabled &&
    !previewLoading &&
    !previewQueryError &&
    Boolean(unbilledPreview) &&
    previewHasRate &&
    previewEntryCount > 0;

  if (clientsLoading && invoicesLoading) {
    return (
      <Box display="flex" justifyContent="center" alignItems="center" minHeight="400px">
        <CircularProgress />
      </Box>
    );
  }

  return (
    <Box>
      <Box display="flex" justifyContent="space-between" alignItems="center" mb={3}>
        <Typography variant="h4">Invoices</Typography>
        <Button
          variant="contained"
          startIcon={<AddIcon />}
          onClick={handleOpenCreate}
          disabled={clients.length === 0}
        >
          New Invoice
        </Button>
      </Box>

      {error && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>
          {error}
        </Alert>
      )}

      {/* Filters */}
      <Paper sx={{ p: 2, mb: 3 }}>
        <Grid container spacing={2} alignItems="center">
          <Grid size={{ xs: 12, sm: 6, md: 3 }}>
            <FormControl fullWidth size="small">
              <InputLabel>Client</InputLabel>
              <Select
                value={filterClientId}
                label="Client"
                onChange={(e) => setFilterClientId(Number(e.target.value))}
              >
                <MenuItem value={0}>All Clients</MenuItem>
                {clients.map((client) => (
                  <MenuItem key={client.id} value={client.id}>
                    {client.name}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
          </Grid>
          <Grid size={{ xs: 12, sm: 6, md: 2 }}>
            <FormControl fullWidth size="small">
              <InputLabel>Status</InputLabel>
              <Select
                value={filterStatus}
                label="Status"
                onChange={(e) => setFilterStatus(e.target.value as InvoiceStatus | '')}
              >
                <MenuItem value="">All Statuses</MenuItem>
                <MenuItem value="draft">Draft</MenuItem>
                <MenuItem value="sent">Sent</MenuItem>
                <MenuItem value="paid">Paid</MenuItem>
                <MenuItem value="void">Void</MenuItem>
              </Select>
            </FormControl>
          </Grid>
          <Grid size={{ xs: 12, sm: 6, md: 2.5 }}>
            <TextField
              label="Start Date"
              type="date"
              size="small"
              fullWidth
              slotProps={{ inputLabel: { shrink: true } }}
              value={filterStartDate}
              onChange={(e) => setFilterStartDate(e.target.value)}
            />
          </Grid>
          <Grid size={{ xs: 12, sm: 6, md: 2.5 }}>
            <TextField
              label="End Date"
              type="date"
              size="small"
              fullWidth
              slotProps={{ inputLabel: { shrink: true } }}
              value={filterEndDate}
              onChange={(e) => setFilterEndDate(e.target.value)}
            />
          </Grid>
          <Grid size={{ xs: 12, md: 2 }}>
            {hasActiveFilters && (
              <Button
                variant="outlined"
                size="small"
                startIcon={<ClearIcon />}
                onClick={handleClearFilters}
                fullWidth
              >
                Clear
              </Button>
            )}
          </Grid>
        </Grid>
      </Paper>

      {/* Invoice list table */}
      <Paper>
        <TableContainer>
          <Table>
            <TableHead>
              <TableRow>
                <TableCell>Invoice #</TableCell>
                <TableCell>Client</TableCell>
                <TableCell>Period</TableCell>
                <TableCell>Issue Date</TableCell>
                <TableCell>Due Date</TableCell>
                <TableCell align="right">Total</TableCell>
                <TableCell>Status</TableCell>
                <TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {invoicesLoading ? (
                <TableRow>
                  <TableCell colSpan={8} align="center" sx={{ py: 4 }}>
                    <CircularProgress size={28} />
                  </TableCell>
                </TableRow>
              ) : invoices.length > 0 ? (
                invoices.map((invoice) => (
                  <TableRow key={invoice.id} hover>
                    <TableCell>
                      <Typography variant="subtitle2" fontWeight="medium">
                        {invoice.invoice_number}
                      </Typography>
                    </TableCell>
                    <TableCell>{invoice.client_name_snapshot}</TableCell>
                    <TableCell>
                      <Typography variant="body2" color="text.secondary">
                        {invoice.period_start} – {invoice.period_end}
                      </Typography>
                    </TableCell>
                    <TableCell>{invoice.issue_date}</TableCell>
                    <TableCell>{invoice.due_date}</TableCell>
                    <TableCell align="right">
                      <Typography variant="body2" fontWeight="medium">
                        {formatMoney(invoice.total, invoice.currency)}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <Chip
                        label={STATUS_LABEL[invoice.status]}
                        color={STATUS_CHIP_COLOR[invoice.status]}
                        size="small"
                      />
                    </TableCell>
                    <TableCell align="right">
                      <Tooltip title="View Details">
                        <IconButton
                          size="small"
                          color="primary"
                          onClick={() => {
                            setDetailError('');
                            setSelectedInvoiceId(invoice.id);
                          }}
                        >
                          <ViewIcon />
                        </IconButton>
                      </Tooltip>
                      <Tooltip title="Download PDF">
                        <IconButton
                          size="small"
                          color="secondary"
                          onClick={() =>
                            downloadPdfMutation.mutate({
                              id: invoice.id,
                              invoiceNumber: invoice.invoice_number,
                            })
                          }
                          disabled={downloadPdfMutation.isPending}
                        >
                          <PdfIcon />
                        </IconButton>
                      </Tooltip>
                      {invoice.status === 'draft' && (
                        <Tooltip title="Delete Draft">
                          <IconButton
                            size="small"
                            color="error"
                            onClick={() => handleDelete(invoice)}
                            disabled={deleteMutation.isPending}
                          >
                            <DeleteIcon />
                          </IconButton>
                        </Tooltip>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              ) : (
                <TableRow>
                  <TableCell colSpan={8} align="center">
                    <Typography color="text.secondary" sx={{ py: 3 }}>
                      {hasActiveFilters
                        ? 'No invoices match the current filters.'
                        : 'No invoices found. Click "New Invoice" to generate one from unbilled work entries.'}
                    </Typography>
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </TableContainer>
      </Paper>

      {/* Create Invoice Dialog */}
      <Dialog open={createOpen} onClose={handleCloseCreate} maxWidth="md" fullWidth>
        <DialogTitle>Generate Invoice</DialogTitle>
        <form onSubmit={handleCreateSubmit}>
          <DialogContent dividers>
            {createError && (
              <Alert severity="error" sx={{ mb: 2 }} onClose={() => setCreateError('')}>
                {createError}
              </Alert>
            )}

            <Grid container spacing={2} sx={{ mb: 2 }}>
              <Grid size={{ xs: 12, md: 6 }}>
                <FormControl fullWidth required margin="dense">
                  <InputLabel>Client</InputLabel>
                  <Select
                    value={createForm.clientId}
                    label="Client"
                    onChange={(e) =>
                      setCreateForm({ ...createForm, clientId: Number(e.target.value) })
                    }
                    disabled={createMutation.isPending}
                  >
                    <MenuItem value={0}>Select a client...</MenuItem>
                    {clients.map((client) => (
                      <MenuItem key={client.id} value={client.id}>
                        {client.name}
                        {client.hourly_rate != null
                          ? ` (${formatMoney(client.hourly_rate, client.currency)}/hr)`
                          : ' (No rate set)'}
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>
              </Grid>
              <Grid size={{ xs: 12, sm: 6, md: 3 }}>
                <TextField
                  margin="dense"
                  label="Period Start"
                  type="date"
                  fullWidth
                  required
                  slotProps={{ inputLabel: { shrink: true } }}
                  value={createForm.periodStart}
                  onChange={(e) =>
                    setCreateForm({ ...createForm, periodStart: e.target.value })
                  }
                  disabled={createMutation.isPending}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 6, md: 3 }}>
                <TextField
                  margin="dense"
                  label="Period End"
                  type="date"
                  fullWidth
                  required
                  slotProps={{ inputLabel: { shrink: true } }}
                  value={createForm.periodEnd}
                  onChange={(e) =>
                    setCreateForm({ ...createForm, periodEnd: e.target.value })
                  }
                  disabled={createMutation.isPending}
                />
              </Grid>
            </Grid>

            {createForm.periodStart &&
              createForm.periodEnd &&
              createForm.periodStart > createForm.periodEnd && (
                <Alert severity="warning" sx={{ mb: 2 }}>
                  Period start date must be on or before period end date.
                </Alert>
              )}

            {/* Unbilled entries preview */}
            {previewEnabled && (
              <Box sx={{ my: 2 }}>
                <Typography variant="subtitle1" fontWeight="medium" gutterBottom>
                  Unbilled Entries Preview
                </Typography>

                {previewLoading && (
                  <Box display="flex" justifyContent="center" py={2}>
                    <CircularProgress size={24} />
                  </Box>
                )}

                {Boolean(previewQueryError) && (
                  <Alert severity="error" sx={{ mb: 2 }}>
                    {extractErrorMessage(previewQueryError, 'Failed to load unbilled entries')}
                  </Alert>
                )}

                {!previewLoading && unbilledPreview && (
                  <>
                    {!previewHasRate && (
                      <Alert severity="warning" sx={{ mb: 2 }}>
                        This client does not have an hourly rate configured. Please set an hourly
                        rate on the Clients page before generating an invoice.
                      </Alert>
                    )}

                    {previewEntryCount === 0 ? (
                      <Alert severity="warning" sx={{ mb: 2 }}>
                        No unbilled work entries found for {unbilledPreview.client.name} between{' '}
                        {unbilledPreview.periodStart} and {unbilledPreview.periodEnd}.
                      </Alert>
                    ) : (
                      <TableContainer component={Paper} variant="outlined" sx={{ mb: 2, maxHeight: 240 }}>
                        <Table size="small" stickyHeader>
                          <TableHead>
                            <TableRow>
                              <TableCell>Date</TableCell>
                              <TableCell>Description</TableCell>
                              <TableCell align="right">Hours</TableCell>
                              <TableCell align="right">Rate</TableCell>
                              <TableCell align="right">Amount</TableCell>
                            </TableRow>
                          </TableHead>
                          <TableBody>
                            {unbilledPreview.workEntries.map((entry) => (
                              <TableRow key={entry.id}>
                                <TableCell>{entry.date}</TableCell>
                                <TableCell>{entry.description || '-'}</TableCell>
                                <TableCell align="right">{entry.hours.toFixed(2)}</TableCell>
                                <TableCell align="right">
                                  {entry.rate != null
                                    ? formatMoney(entry.rate, unbilledPreview.client.currency)
                                    : '-'}
                                </TableCell>
                                <TableCell align="right">
                                  {formatMoney(entry.amount, unbilledPreview.client.currency)}
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                      </TableContainer>
                    )}

                    {previewEntryCount > 0 && previewHasRate && (
                      <Box display="flex" justifyContent="flex-end" mb={1}>
                        <Stack spacing={0.5} sx={{ minWidth: 220 }}>
                          <Box display="flex" justifyContent="space-between">
                            <Typography variant="body2" color="text.secondary">
                              Total Hours:
                            </Typography>
                            <Typography variant="body2">
                              {unbilledPreview.totalHours.toFixed(2)}
                            </Typography>
                          </Box>
                          <Box display="flex" justifyContent="space-between">
                            <Typography variant="body2" color="text.secondary">
                              Subtotal:
                            </Typography>
                            <Typography variant="body2">
                              {formatMoney(previewSubtotal, unbilledPreview.client.currency)}
                            </Typography>
                          </Box>
                          <Box display="flex" justifyContent="space-between">
                            <Typography variant="body2" color="text.secondary">
                              Tax ({parsedTaxRatePreview}%):
                            </Typography>
                            <Typography variant="body2">
                              {formatMoney(previewTaxAmount, unbilledPreview.client.currency)}
                            </Typography>
                          </Box>
                          <Divider />
                          <Box display="flex" justifyContent="space-between">
                            <Typography variant="subtitle2">Estimated Total:</Typography>
                            <Typography variant="subtitle2">
                              {formatMoney(previewTotal, unbilledPreview.client.currency)}
                            </Typography>
                          </Box>
                        </Stack>
                      </Box>
                    )}
                  </>
                )}
              </Box>
            )}

            <Divider sx={{ my: 2 }} />

            <Grid container spacing={2}>
              <Grid size={{ xs: 12, sm: 6 }}>
                <TextField
                  margin="dense"
                  label="Tax Rate (%)"
                  type="number"
                  fullWidth
                  slotProps={{ htmlInput: { min: 0, max: 100, step: 0.01 } }}
                  value={createForm.taxRate}
                  onChange={(e) => setCreateForm({ ...createForm, taxRate: e.target.value })}
                  disabled={createMutation.isPending}
                />
              </Grid>
              <Grid size={{ xs: 12, sm: 6 }}>
                <TextField
                  margin="dense"
                  label="Due Date"
                  type="date"
                  fullWidth
                  slotProps={{ inputLabel: { shrink: true } }}
                  value={createForm.dueDate}
                  onChange={(e) => setCreateForm({ ...createForm, dueDate: e.target.value })}
                  disabled={createMutation.isPending}
                />
              </Grid>
              <Grid size={{ xs: 12 }}>
                <TextField
                  margin="dense"
                  label="Notes"
                  fullWidth
                  multiline
                  rows={2}
                  value={createForm.notes}
                  onChange={(e) => setCreateForm({ ...createForm, notes: e.target.value })}
                  disabled={createMutation.isPending}
                />
              </Grid>
            </Grid>
          </DialogContent>
          <DialogActions>
            <Button onClick={handleCloseCreate} disabled={createMutation.isPending}>
              Cancel
            </Button>
            <Button type="submit" variant="contained" disabled={!canGenerate}>
              {createMutation.isPending ? <CircularProgress size={24} /> : 'Generate Invoice'}
            </Button>
          </DialogActions>
        </form>
      </Dialog>

      {/* Invoice Detail Dialog */}
      <Dialog
        open={selectedInvoiceId !== null}
        onClose={() => {
          setSelectedInvoiceId(null);
          setDetailError('');
        }}
        maxWidth="md"
        fullWidth
      >
        <DialogTitle>
          <Box display="flex" justifyContent="space-between" alignItems="center">
            <Typography variant="h6" component="span">
              {detailInvoice ? `Invoice ${detailInvoice.invoice_number}` : 'Invoice Details'}
            </Typography>
            {detailInvoice && (
              <Chip
                label={STATUS_LABEL[detailInvoice.status]}
                color={STATUS_CHIP_COLOR[detailInvoice.status]}
                size="small"
              />
            )}
          </Box>
        </DialogTitle>
        <DialogContent dividers>
          {detailError && (
            <Alert severity="error" sx={{ mb: 2 }} onClose={() => setDetailError('')}>
              {detailError}
            </Alert>
          )}

          {detailLoading && (
            <Box display="flex" justifyContent="center" py={4}>
              <CircularProgress />
            </Box>
          )}

          {Boolean(detailQueryError) && (
            <Alert severity="error">
              {extractErrorMessage(detailQueryError, 'Failed to load invoice details')}
            </Alert>
          )}

          {!detailLoading && detailInvoice && (
            <>
              <Grid container spacing={2} sx={{ mb: 3 }}>
                <Grid size={{ xs: 12, sm: 6 }}>
                  <Typography variant="overline" color="text.secondary">
                    Bill To
                  </Typography>
                  <Typography variant="subtitle1" fontWeight="medium">
                    {detailInvoice.client_name_snapshot}
                  </Typography>
                  {detailInvoice.client_address_snapshot && (
                    <Typography
                      variant="body2"
                      color="text.secondary"
                      sx={{ whiteSpace: 'pre-line' }}
                    >
                      {detailInvoice.client_address_snapshot}
                    </Typography>
                  )}
                </Grid>
                <Grid size={{ xs: 12, sm: 6 }}>
                  <Stack spacing={0.5}>
                    <Box display="flex" justifyContent="space-between">
                      <Typography variant="body2" color="text.secondary">
                        Issue Date:
                      </Typography>
                      <Typography variant="body2">{detailInvoice.issue_date}</Typography>
                    </Box>
                    <Box display="flex" justifyContent="space-between">
                      <Typography variant="body2" color="text.secondary">
                        Due Date:
                      </Typography>
                      <Typography variant="body2">{detailInvoice.due_date}</Typography>
                    </Box>
                    <Box display="flex" justifyContent="space-between">
                      <Typography variant="body2" color="text.secondary">
                        Billing Period:
                      </Typography>
                      <Typography variant="body2">
                        {detailInvoice.period_start} – {detailInvoice.period_end}
                      </Typography>
                    </Box>
                    <Box display="flex" justifyContent="space-between">
                      <Typography variant="body2" color="text.secondary">
                        Hourly Rate:
                      </Typography>
                      <Typography variant="body2">
                        {formatMoney(detailInvoice.hourly_rate, detailInvoice.currency)}/hr
                      </Typography>
                    </Box>
                  </Stack>
                </Grid>
              </Grid>

              <TableContainer component={Paper} variant="outlined" sx={{ mb: 3 }}>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell>Date</TableCell>
                      <TableCell>Description</TableCell>
                      <TableCell align="right">Hours</TableCell>
                      <TableCell align="right">Rate</TableCell>
                      <TableCell align="right">Amount</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {(detailInvoice.lineItems || []).length > 0 ? (
                      (detailInvoice.lineItems || []).map((item) => (
                        <TableRow key={item.id}>
                          <TableCell>{item.date}</TableCell>
                          <TableCell>{item.description || '-'}</TableCell>
                          <TableCell align="right">{item.hours.toFixed(2)}</TableCell>
                          <TableCell align="right">
                            {formatMoney(item.rate, detailInvoice.currency)}
                          </TableCell>
                          <TableCell align="right">
                            {formatMoney(item.amount, detailInvoice.currency)}
                          </TableCell>
                        </TableRow>
                      ))
                    ) : (
                      <TableRow>
                        <TableCell colSpan={5} align="center">
                          <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>
                            No line items.
                          </Typography>
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </TableContainer>

              <Box display="flex" justifyContent="flex-end" mb={detailInvoice.notes ? 2 : 0}>
                <Stack spacing={0.5} sx={{ minWidth: 240 }}>
                  <Box display="flex" justifyContent="space-between">
                    <Typography variant="body2" color="text.secondary">
                      Subtotal:
                    </Typography>
                    <Typography variant="body2">
                      {formatMoney(detailInvoice.subtotal, detailInvoice.currency)}
                    </Typography>
                  </Box>
                  <Box display="flex" justifyContent="space-between">
                    <Typography variant="body2" color="text.secondary">
                      Tax ({detailInvoice.tax_rate}%):
                    </Typography>
                    <Typography variant="body2">
                      {formatMoney(detailInvoice.tax_amount, detailInvoice.currency)}
                    </Typography>
                  </Box>
                  <Divider />
                  <Box display="flex" justifyContent="space-between">
                    <Typography variant="subtitle1" fontWeight="bold">
                      Total:
                    </Typography>
                    <Typography variant="subtitle1" fontWeight="bold">
                      {formatMoney(detailInvoice.total, detailInvoice.currency)}
                    </Typography>
                  </Box>
                </Stack>
              </Box>

              {detailInvoice.notes && (
                <Box mt={2}>
                  <Typography variant="overline" color="text.secondary">
                    Notes
                  </Typography>
                  <Typography variant="body2" sx={{ whiteSpace: 'pre-line' }}>
                    {detailInvoice.notes}
                  </Typography>
                </Box>
              )}
            </>
          )}
        </DialogContent>
        <DialogActions sx={{ flexWrap: 'wrap', gap: 1, justifyContent: 'space-between', px: 3 }}>
          <Box display="flex" gap={1} flexWrap="wrap">
            {detailInvoice?.status === 'draft' && (
              <Button
                variant="contained"
                color="info"
                startIcon={<SendIcon />}
                onClick={() => handleStatusChange(detailInvoice, 'sent')}
                disabled={statusMutation.isPending}
              >
                Mark Sent
              </Button>
            )}
            {detailInvoice?.status === 'sent' && (
              <Button
                variant="contained"
                color="success"
                startIcon={<PaidIcon />}
                onClick={() => handleStatusChange(detailInvoice, 'paid')}
                disabled={statusMutation.isPending}
              >
                Mark Paid
              </Button>
            )}
            {(detailInvoice?.status === 'draft' || detailInvoice?.status === 'sent') && (
              <Button
                variant="outlined"
                color="error"
                startIcon={<VoidIcon />}
                onClick={() => handleStatusChange(detailInvoice, 'void')}
                disabled={statusMutation.isPending}
              >
                Void
              </Button>
            )}
            {detailInvoice?.status === 'draft' && (
              <Button
                variant="outlined"
                color="error"
                startIcon={<DeleteIcon />}
                onClick={() => handleDelete(detailInvoice)}
                disabled={deleteMutation.isPending}
              >
                Delete
              </Button>
            )}
          </Box>
          <Box display="flex" gap={1}>
            {detailInvoice && (
              <Button
                variant="outlined"
                startIcon={<PdfIcon />}
                onClick={() =>
                  downloadPdfMutation.mutate({
                    id: detailInvoice.id,
                    invoiceNumber: detailInvoice.invoice_number,
                  })
                }
                disabled={downloadPdfMutation.isPending}
              >
                Download PDF
              </Button>
            )}
            <Button
              onClick={() => {
                setSelectedInvoiceId(null);
                setDetailError('');
              }}
            >
              Close
            </Button>
          </Box>
        </DialogActions>
      </Dialog>
    </Box>
  );
};

export default InvoicesPage;
