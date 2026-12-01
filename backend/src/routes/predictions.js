const express = require('express');
const { getDatabase } = require('../database/init');
const { authenticateUser } = require('../middleware/auth');
const { predictDurationSchema } = require('../validation/schemas');

const router = express.Router();

const DEFAULT_ML_SERVICE_URL = 'http://localhost:8000';
const DEFAULT_ML_TIMEOUT_MS = 2000;
const MAX_HOURS = 24;

function dbGet(query, params) {
  return new Promise((resolve, reject) => {
    getDatabase().get(query, params, (err, row) => (err ? reject(err) : resolve(row)));
  });
}

function roundHours(hours) {
  return Math.round(hours * 100) / 100;
}

async function predictWithModel({ clientId, description, date }) {
  const baseUrl = (process.env.ML_SERVICE_URL || DEFAULT_ML_SERVICE_URL).replace(/\/+$/, '');
  const timeoutMs = Number(process.env.ML_SERVICE_TIMEOUT_MS) || DEFAULT_ML_TIMEOUT_MS;

  const response = await fetch(`${baseUrl}/predict`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientId, description, date }),
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!response.ok) {
    throw new Error(`ML service responded with ${response.status}`);
  }

  const { predictedHours } = await response.json();
  if (typeof predictedHours !== 'number' || !(predictedHours > 0 && predictedHours <= MAX_HOURS)) {
    throw new Error('ML service returned an invalid prediction');
  }
  return roundHours(predictedHours);
}

// Predict how long a work entry will take; falls back to the client's historical mean
router.post('/predict-duration', authenticateUser, async (req, res, next) => {
  const { error, value } = predictDurationSchema.validate(req.body);
  if (error) {
    return next(error);
  }

  const { clientId, description } = value;
  const date = value.date.toISOString().split('T')[0];

  try {
    const client = await dbGet(
      'SELECT id FROM clients WHERE id = ? AND user_email = ?',
      [clientId, req.userEmail]
    );
    if (!client) {
      return res.status(400).json({ error: 'Client not found or does not belong to user' });
    }

    try {
      const predictedHours = await predictWithModel({ clientId, description, date });
      return res.json({ predictedHours, source: 'model' });
    } catch (mlError) {
      console.warn('ML prediction failed, falling back to historical mean:', mlError.message);
    }

    const history = await dbGet(
      'SELECT AVG(hours) AS meanHours FROM work_entries WHERE client_id = ? AND user_email = ?',
      [clientId, req.userEmail]
    );
    if (history?.meanHours == null) {
      return res.status(503).json({ error: 'Prediction unavailable: no model response and no history for this client' });
    }
    return res.json({ predictedHours: roundHours(history.meanHours), source: 'historical_mean' });
  } catch (err) {
    console.error('Database error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
});

module.exports = router;
