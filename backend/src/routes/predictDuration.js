const express = require('express');
const { getDatabase } = require('../database/init');
const { authenticateUser } = require('../middleware/auth');
const { predictDurationSchema } = require('../validation/schemas');
const { getLoadedModel, predictDuration } = require('../ml/durationModel');

const router = express.Router();

// All routes require authentication
router.use(authenticateUser);

router.get('/', (req, res, next) => {
  const { error, value } = predictDurationSchema.validate(req.query);
  if (error) {
    return next(error);
  }

  const model = getLoadedModel();
  if (!model) {
    return res.status(503).json({ error: 'Model not available' });
  }

  const date = value.date || new Date().toISOString().slice(0, 10);
  const db = getDatabase();

  db.get(
    'SELECT department FROM clients WHERE id = ?',
    [value.clientId],
    (err, clientRow) => {
      if (err) {
        console.error('Database error:', err);
        return res.status(500).json({ error: 'Internal server error' });
      }

      const estimatedHours = predictDuration(
        {
          clientId: value.clientId,
          clientDepartment: clientRow ? clientRow.department : '',
          category: value.category,
          description: value.description,
          summary: value.summary,
          date
        },
        model
      );

      if (estimatedHours === null) {
        return res.status(503).json({ error: 'Model not available' });
      }

      return res.json({ estimatedHours });
    }
  );
});

module.exports = router;
