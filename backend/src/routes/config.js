const express = require('express');
const { getFeatureFlags } = require('../config/featureFlags');

const router = express.Router();

// Public: flags contain no user data and the login page may need them.
router.get('/features', (req, res) => {
  res.json({ features: getFeatureFlags() });
});

module.exports = router;
