const express = require('express');
const { getDatabase } = require('../database/init');
const { authenticateUser } = require('../middleware/auth');
const { predictionAccuracyQuerySchema } = require('../validation/schemas');

const router = express.Router();

const WITHIN_TOLERANCE_HOURS = 0.5;

router.use(authenticateUser);

// Compare predicted vs actual hours for the authenticated user's entries.
// Differences are computed in integer hundredths so the ±0.5h boundary is exact.
router.get('/accuracy', (req, res, next) => {
  const { error, value } = predictionAccuracyQuerySchema.validate(req.query);
  if (error) {
    return next(error);
  }

  let query = `
    SELECT COUNT(*) AS count,
           AVG(ABS(ROUND(hours * 100) - ROUND(predicted_hours * 100))) / 100.0 AS mae,
           SUM(CASE WHEN ABS(ROUND(hours * 100) - ROUND(predicted_hours * 100)) <= ? THEN 1 ELSE 0 END) AS within_count
    FROM work_entries
    WHERE user_email = ? AND predicted_hours IS NOT NULL
  `;
  const params = [WITHIN_TOLERANCE_HOURS * 100, req.userEmail];

  if (value.modelVersion) {
    query += ' AND prediction_model_version = ?';
    params.push(value.modelVersion);
  }

  const db = getDatabase();
  db.get(query, params, (err, row) => {
    if (err) {
      console.error('Database error:', err);
      return res.status(500).json({ error: 'Internal server error' });
    }

    const count = row ? Number(row.count) || 0 : 0;
    const round = (n) => Math.round(n * 10000) / 10000;

    res.json({
      count,
      mae: count > 0 ? round(Number(row.mae)) : null,
      withinHalfHourRate: count > 0 ? round(Number(row.within_count) / count) : null,
      toleranceHours: WITHIN_TOLERANCE_HOURS,
      modelVersion: value.modelVersion || null
    });
  });
});

module.exports = router;
