export const accuracyUnavailable = 'Prediction accuracy is unavailable';

export const formatAccuracyHours = (hours: number) => `${hours.toFixed(2)}h`;

export const formatAccuracyRate = (rate: number) => `${Math.round(rate * 100)}%`;

export const formatTolerance = (toleranceHours: number) => `±${toleranceHours}h`;
