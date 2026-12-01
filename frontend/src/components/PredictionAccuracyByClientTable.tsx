import React from 'react';
import {
  Box,
  Chip,
  CircularProgress,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { usePredictionAccuracy } from '../hooks/usePredictionAccuracy';
import type { Client } from '../types/api';
import {
  accuracyUnavailable,
  formatAccuracyHours,
  formatAccuracyRate,
  formatTolerance,
} from '../utils/accuracyFormat';

interface Props {
  clients: Pick<Client, 'id' | 'name'>[];
  selectedClientId: number;
}

const PredictionAccuracyByClientTable: React.FC<Props> = ({ clients, selectedClientId }) => {
  const { data, isPending, isError } = usePredictionAccuracy();

  let content: React.ReactNode;
  if (isError) {
    content = <Typography color="text.secondary">{accuracyUnavailable}</Typography>;
  } else if (isPending) {
    content = <CircularProgress size={28} aria-label="Loading prediction accuracy" />;
  } else if (data.byClient.length === 0) {
    content = <Typography color="text.secondary">No predictions for any client yet</Typography>;
  } else {
    content = (
      <TableContainer>
        <Table size="small" aria-labelledby="prediction-accuracy-by-client-title">
          <TableHead>
            <TableRow>
              <TableCell>Client</TableCell>
              <TableCell>Entries with predictions</TableCell>
              <TableCell>MAE</TableCell>
              <TableCell>Within {formatTolerance(data.toleranceHours)}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {data.byClient.map(row => {
              const selected = row.clientId === selectedClientId;
              return (
                <TableRow key={row.clientId} selected={selected} aria-selected={selected}>
                  <TableCell>
                    {clients.find(client => client.id === row.clientId)?.name ?? 'Unknown client'}
                    {selected && <Chip label="Selected" size="small" sx={{ ml: 1 }} />}
                  </TableCell>
                  <TableCell>{row.count}</TableCell>
                  <TableCell>{formatAccuracyHours(row.mae)}</TableCell>
                  <TableCell>{formatAccuracyRate(row.withinHalfHourRate)}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </TableContainer>
    );
  }

  return (
    <Paper component="section" aria-labelledby="prediction-accuracy-by-client-title" sx={{ p: 3, mt: 3 }}>
      <Typography id="prediction-accuracy-by-client-title" variant="h6" gutterBottom>
        Predicted vs actual by client
      </Typography>
      <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 2 }}>
        Self-reported: suggestion shown vs hours saved
      </Typography>
      <Box>{content}</Box>
    </Paper>
  );
};

export default PredictionAccuracyByClientTable;
