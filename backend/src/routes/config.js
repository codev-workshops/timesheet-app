const express = require('express');
const { loadFeatureFlags } = require('../config/featureFlags');

const router = express.Router();

// Public: flags only toggle UI and carry no user data.
router.get('/features', (req, res, next) => {
  try {
    res.json({ features: loadFeatureFlags() });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
