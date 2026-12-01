import React from 'react';
import { Box, Card, CardContent, CircularProgress, Grid, Typography, Alert } from '@mui/material';
import { Insights as InsightsIcon } from '@mui/icons-material';
import { usePredictionAccuracy } from '../hooks/usePredictionAccuracy';

const formatHours = (value: number | null) => (value === null ? '—' : `${value.toFixed(2)}h`);
const formatPct = (value: number | null) => (value === null ? '—' : `${value.toFixed(1)}%`);

const PredictionAccuracyCard: React.FC = () => {
  const { data, isLoading, isError } = usePredictionAccuracy();

  const metrics = data
    ? [
        { label: 'Mean Absolute Error', value: formatHours(data.mae) },
        { label: 'Entries with Predictions', value: String(data.entriesWithPredictions) },
        { label: 'Within ±0.5h', value: formatPct(data.withinHalfHourPct) },
      ]
    : [];

  return (
    <Card data-testid="prediction-accuracy-card">
      <CardContent>
        <Box display="flex" alignItems="center" gap={1} mb={2}>
          <InsightsIcon color="primary" />
          <Typography variant="h6">Prediction Accuracy</Typography>
        </Box>
        {isLoading ? (
          <Box display="flex" justifyContent="center" py={2}>
            <CircularProgress size={28} />
          </Box>
        ) : isError ? (
          <Alert severity="warning">Prediction accuracy is currently unavailable.</Alert>
        ) : !data || data.entriesWithPredictions === 0 ? (
          <Typography color="text.secondary">
            No predictions yet. Accuracy will appear once work entries have predicted durations.
          </Typography>
        ) : (
          <Grid container spacing={2}>
            {metrics.map((metric) => (
              <Grid size={{ xs: 12, sm: 4 }} key={metric.label}>
                <Typography color="textSecondary" variant="body2" gutterBottom>
                  {metric.label}
                </Typography>
                <Typography variant="h5" component="div">
                  {metric.value}
                </Typography>
              </Grid>
            ))}
          </Grid>
        )}
      </CardContent>
    </Card>
  );
};

export default PredictionAccuracyCard;
