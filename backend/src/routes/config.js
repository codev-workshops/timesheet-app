const express = require('express');
const { loadFeatureFlags } = require('../config/featureFlags');
const { authenticateUser } = require('../middleware/auth');

const router = express.Router();

router.use(authenticateUser);

router.get('/features', (req, res, next) => {
  try {
    res.json({ features: loadFeatureFlags() });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
