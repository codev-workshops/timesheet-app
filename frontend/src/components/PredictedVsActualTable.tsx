import React from 'react';
import {
  Alert,
  Box,
  CircularProgress,
  LinearProgress,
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

const PredictedVsActualTable: React.FC = () => {
  const { data, isLoading, isError } = usePredictionAccuracy();
  const rows = (data?.byClient ?? []).filter((row) => row.entriesWithPredictions > 0);
  const maxHours = Math.max(1, ...rows.flatMap((row) => [row.totalPredictedHours, row.totalActualHours]));

  return (
    <Paper sx={{ p: 3, mt: 3 }} data-testid="predicted-vs-actual">
      <Typography variant="h6" gutterBottom>
        Predicted vs Actual Hours by Client
      </Typography>
      {isLoading ? (
        <Box display="flex" justifyContent="center" py={2}>
          <CircularProgress size={28} />
        </Box>
      ) : isError ? (
        <Alert severity="warning">Prediction data is currently unavailable.</Alert>
      ) : rows.length === 0 ? (
        <Typography color="text.secondary">No predictions yet for any client.</Typography>
      ) : (
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>Client</TableCell>
                <TableCell align="right">Entries</TableCell>
                <TableCell align="right">Predicted</TableCell>
                <TableCell align="right">Actual</TableCell>
                <TableCell align="right">MAE</TableCell>
                <TableCell sx={{ minWidth: 200 }}>Predicted / Actual</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.clientId}>
                  <TableCell>{row.clientName}</TableCell>
                  <TableCell align="right">{row.entriesWithPredictions}</TableCell>
                  <TableCell align="right">{row.totalPredictedHours.toFixed(2)}h</TableCell>
                  <TableCell align="right">{row.totalActualHours.toFixed(2)}h</TableCell>
                  <TableCell align="right">{row.mae === null ? '—' : `${row.mae.toFixed(2)}h`}</TableCell>
                  <TableCell>
                    <LinearProgress
                      variant="determinate"
                      color="secondary"
                      value={(row.totalPredictedHours / maxHours) * 100}
                      aria-label={`${row.clientName} predicted hours`}
                      sx={{ height: 8, borderRadius: 1, mb: 0.5 }}
                    />
                    <LinearProgress
                      variant="determinate"
                      color="primary"
                      value={(row.totalActualHours / maxHours) * 100}
                      aria-label={`${row.clientName} actual hours`}
                      sx={{ height: 8, borderRadius: 1 }}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Paper>
  );
};

export default PredictedVsActualTable;
