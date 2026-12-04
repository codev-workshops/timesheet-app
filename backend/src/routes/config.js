const express = require('express');
const { loadFeatureFlags } = require('../config/featureFlags');
const { authenticateUser } = require('../middleware/auth');

const router = express.Router();

router.use(authenticateUser);

router.get('/features', (req, res) => {
  try {
    res.json({ features: loadFeatureFlags() });
  } catch (error) {
    console.error('Failed to load feature flags:', error);
    res.status(500).json({ error: 'Failed to load feature flags' });
  }
});

module.exports = router;
