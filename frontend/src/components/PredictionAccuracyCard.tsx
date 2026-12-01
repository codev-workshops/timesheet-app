import React from 'react';
import { Box, Card, CardContent, CircularProgress, Typography } from '@mui/material';
import { Insights as InsightsIcon } from '@mui/icons-material';
import { usePredictionAccuracy } from '../hooks/usePredictionAccuracy';
import {
  accuracyUnavailable,
  formatAccuracyHours,
  formatAccuracyRate,
  formatTolerance,
} from '../utils/accuracyFormat';

const Metric: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <Box display="flex" justifyContent="space-between" gap={2}>
    <Typography variant="body2" color="text.secondary">{label}</Typography>
    <Typography variant="subtitle1" component="span" fontWeight="bold">{value}</Typography>
  </Box>
);

const PredictionAccuracyCard: React.FC = () => {
  const { data, isPending, isError } = usePredictionAccuracy();

  let content: React.ReactNode;
  if (isError) {
    content = <Typography color="text.secondary">{accuracyUnavailable}</Typography>;
  } else if (isPending) {
    content = <CircularProgress size={28} aria-label="Loading prediction accuracy" />;
  } else if (data.count === 0 || data.mae === null || data.withinHalfHourRate === null) {
    content = <Typography color="text.secondary">No predictions yet</Typography>;
  } else {
    content = (
      <>
        <Metric label="Entries with predictions" value={String(data.count)} />
        <Metric label="MAE" value={formatAccuracyHours(data.mae)} />
        <Metric label={`Within ${formatTolerance(data.toleranceHours)}`} value={formatAccuracyRate(data.withinHalfHourRate)} />
        <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1 }}>
          Self-reported: suggestion shown vs hours saved
        </Typography>
      </>
    );
  }

  return (
    <Card component="section" aria-labelledby="prediction-accuracy-title" sx={{ height: '100%' }}>
      <CardContent>
        <Box display="flex" alignItems="flex-start" justifyContent="space-between" gap={3}>
          <Box flexGrow={1}>
            <Typography id="prediction-accuracy-title" color="textSecondary" gutterBottom variant="h6">
              Prediction accuracy
            </Typography>
            {content}
          </Box>
          <Box sx={{ backgroundColor: '#7b1fa2', borderRadius: 1, p: 1, color: 'white', flexShrink: 0 }}>
            <InsightsIcon />
          </Box>
        </Box>
      </CardContent>
    </Card>
  );
};

export default PredictionAccuracyCard;
