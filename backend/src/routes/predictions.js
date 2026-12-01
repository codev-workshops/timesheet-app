const express = require('express');
const { getDatabase } = require('../database/init');
const { authenticateUser } = require('../middleware/auth');
const { durationPredictionSchema } = require('../validation/schemas');

const router = express.Router();

const DEFAULT_ML_SERVICE_URL = 'http://localhost:8000';
const DEFAULT_TIMEOUT_MS = 1500;
const DEFAULT_CACHE_TTL_MS = 60000;
const MAX_CACHE_ENTRIES = 500;

const cache = new Map();

function parsePositiveInt(value, fallback) {
  const parsed = parseInt(value, 10);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : fallback;
}

function getConfig() {
  return {
    serviceUrl: (process.env.ML_SERVICE_URL || DEFAULT_ML_SERVICE_URL).replace(/\/+$/, ''),
    timeoutMs: parsePositiveInt(process.env.ML_SERVICE_TIMEOUT_MS, DEFAULT_TIMEOUT_MS),
    cacheTtlMs: parsePositiveInt(process.env.PREDICTION_CACHE_TTL_MS, DEFAULT_CACHE_TTL_MS)
  };
}

function normalizeDescription(description) {
  return description.trim().toLowerCase().replace(/\s+/g, ' ');
}

function getCached(key) {
  const entry = cache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    cache.delete(key);
    return null;
  }
  return entry.value;
}

function setCached(key, value, ttlMs) {
  if (ttlMs <= 0) return;
  if (cache.size >= MAX_CACHE_ENTRIES) {
    cache.delete(cache.keys().next().value);
  }
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
}

function clearPredictionCache() {
  cache.clear();
}

function findClientForUser(clientId, userEmail) {
  return new Promise((resolve, reject) => {
    getDatabase().get(
      'SELECT id FROM clients WHERE id = ? AND user_email = ?',
      [clientId, userEmail],
      (err, row) => (err ? reject(err) : resolve(row))
    );
  });
}

async function requestPrediction({ serviceUrl, timeoutMs }, payload) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${serviceUrl}/predict/duration`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    if (!response.ok) {
      throw new Error(`ML service responded with status ${response.status}`);
    }
    const data = await response.json();
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('ML service returned an invalid response');
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

router.use(authenticateUser);

router.post('/duration', async (req, res, next) => {
  const { error, value } = durationPredictionSchema.validate(req.body);
  if (error) {
    return next(error);
  }

  const { description, client_id: clientId } = value;

  let client;
  try {
    client = await findClientForUser(clientId, req.userEmail);
  } catch (err) {
    console.error('Database error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }

  if (!client) {
    return res.status(404).json({ error: 'Client not found' });
  }

  const config = getConfig();
  const cacheKey = JSON.stringify([req.userEmail, clientId, normalizeDescription(description)]);
  const cached = getCached(cacheKey);
  if (cached) {
    return res.json(cached);
  }

  try {
    const prediction = await requestPrediction(config, { description, client_id: clientId });
    setCached(cacheKey, prediction, config.cacheTtlMs);
    return res.json(prediction);
  } catch (err) {
    console.error('ML service error:', err.name === 'AbortError' ? 'request timed out' : err.message);
    return res.status(503).json({ error: 'Prediction service unavailable' });
  }
});

module.exports = router;
module.exports.clearPredictionCache = clearPredictionCache;
