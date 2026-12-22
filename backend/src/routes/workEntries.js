const express = require('express');
const { logger } = require('../logger');
const { getDatabase } = require('../database/init');
const { authenticateUser } = require('../middleware/auth');
const { workEntrySchema, updateWorkEntrySchema } = require('../validation/schemas');

const router = express.Router();

// All routes require authentication
router.use(authenticateUser);

// Get all work entries for authenticated user (with optional client filter)
router.get('/', (req, res) => {
  const { clientId } = req.query;
  const db = getDatabase();
  
  let query = `
    SELECT we.id, we.client_id, we.hours::float8 AS hours, we.description, we.date::text AS date,
           we.created_at, we.updated_at, c.name as client_name
    FROM work_entries we
    JOIN clients c ON we.client_id = c.id AND we.user_email = c.user_email
    WHERE we.user_email = $1
  `;
  
  const params = [req.userEmail];
  
  if (clientId) {
    const clientIdNum = parseInt(clientId);
    if (isNaN(clientIdNum)) {
      return res.status(400).json({ error: 'Invalid client ID' });
    }
    query += ' AND we.client_id = $2';
    params.push(clientIdNum);
  }
  
  query += ' ORDER BY we.date DESC, we.created_at DESC';
  
  db.queryRows(query, params, (err, rows) => {
    if (err) {
      (req.log ?? logger).error({ err }, 'Database error');
      return res.status(500).json({ error: 'Internal server error' });
    }
    
    res.json({ workEntries: rows });
  });
});

// Get specific work entry
router.get('/:id', (req, res) => {
  const workEntryId = parseInt(req.params.id);
  
  if (isNaN(workEntryId)) {
    return res.status(400).json({ error: 'Invalid work entry ID' });
  }
  
  const db = getDatabase();
  
  db.queryOne(
    `SELECT we.id, we.client_id, we.hours::float8 AS hours, we.description, we.date::text AS date,
            we.created_at, we.updated_at, c.name as client_name
     FROM work_entries we
     JOIN clients c ON we.client_id = c.id AND we.user_email = c.user_email
     WHERE we.id = $1 AND we.user_email = $2`,
    [workEntryId, req.userEmail],
    (err, row) => {
      if (err) {
        (req.log ?? logger).error({ err }, 'Database error');
        return res.status(500).json({ error: 'Internal server error' });
      }
      
      if (!row) {
        return res.status(404).json({ error: 'Work entry not found' });
      }
      
      res.json({ workEntry: row });
    }
  );
});

// Create new work entry
router.post('/', (req, res, next) => {
  try {
    const { error, value } = workEntrySchema.validate(req.body);
    if (error) {
      return next(error);
    }

    const { clientId, hours, description, date } = value;
    const db = getDatabase();

    // Verify client exists and belongs to user
    db.queryOne(
      'SELECT id FROM clients WHERE id = $1 AND user_email = $2',
      [clientId, req.userEmail],
      (err, row) => {
        if (err) {
          (req.log ?? logger).error({ err }, 'Database error');
          return res.status(500).json({ error: 'Internal server error' });
        }

        if (!row) {
          return res.status(400).json({ error: 'Client not found or does not belong to user' });
        }

        // Create work entry
        db.query(
          'INSERT INTO work_entries (client_id, user_email, hours, description, date) VALUES ($1, $2, $3, $4, $5) RETURNING id',
          [clientId, req.userEmail, hours, description || null, date.toISOString().slice(0, 10)],
          (err, result) => {
            if (err) {
              (req.log ?? logger).error({ err }, 'Database error');
              return res.status(500).json({ error: 'Failed to create work entry' });
            }

            // Return the created work entry with client name
            db.queryOne(
              `SELECT we.id, we.client_id, we.hours::float8 AS hours, we.description, we.date::text AS date,
                      we.created_at, we.updated_at, c.name as client_name
               FROM work_entries we
               JOIN clients c ON we.client_id = c.id AND we.user_email = c.user_email
               WHERE we.id = $1 AND we.user_email = $2`,
              [result.rows[0].id, req.userEmail],
              (err, row) => {
                if (err) {
                  (req.log ?? logger).error({ err }, 'Database error');
                  return res.status(500).json({ error: 'Work entry created but failed to retrieve' });
                }

                res.status(201).json({
                  message: 'Work entry created successfully',
                  workEntry: row
                });
              }
            );
          }
        );
      }
    );
  } catch (error) {
    next(error);
  }
});

// Update work entry
router.put('/:id', (req, res, next) => {
  try {
    const workEntryId = parseInt(req.params.id);
    
    if (isNaN(workEntryId)) {
      return res.status(400).json({ error: 'Invalid work entry ID' });
    }

    const { error, value } = updateWorkEntrySchema.validate(req.body);
    if (error) {
      return next(error);
    }

    const db = getDatabase();

    // Check if work entry exists and belongs to user
    db.queryOne(
      'SELECT id FROM work_entries WHERE id = $1 AND user_email = $2',
      [workEntryId, req.userEmail],
      (err, row) => {
        if (err) {
          (req.log ?? logger).error({ err }, 'Database error');
          return res.status(500).json({ error: 'Internal server error' });
        }

        if (!row) {
          return res.status(404).json({ error: 'Work entry not found' });
        }

        // If clientId is being updated, verify it belongs to user
        if (value.clientId) {
          db.queryOne(
            'SELECT id FROM clients WHERE id = $1 AND user_email = $2',
            [value.clientId, req.userEmail],
            (err, clientRow) => {
              if (err) {
                (req.log ?? logger).error({ err }, 'Database error');
                return res.status(500).json({ error: 'Internal server error' });
              }

              if (!clientRow) {
                return res.status(400).json({ error: 'Client not found or does not belong to user' });
              }

              performUpdate();
            }
          );
        } else {
          performUpdate();
        }

        function performUpdate() {
          // Build update query dynamically
          const updates = [];
          const values = [];

          if (value.clientId !== undefined) {
            updates.push(`client_id = $${values.length + 1}`);
            values.push(value.clientId);
          }

          if (value.hours !== undefined) {
            updates.push(`hours = $${values.length + 1}`);
            values.push(value.hours);
          }

          if (value.description !== undefined) {
            updates.push(`description = $${values.length + 1}`);
            values.push(value.description || null);
          }

          if (value.date !== undefined) {
            updates.push(`date = $${values.length + 1}`);
            values.push(value.date.toISOString().slice(0, 10));
          }

          updates.push('updated_at = CURRENT_TIMESTAMP');
          values.push(workEntryId, req.userEmail);

          const query = `UPDATE work_entries SET ${updates.join(', ')}
            WHERE id = $${values.length - 1} AND user_email = $${values.length}`;

          db.query(query, values, (err) => {
            if (err) {
              (req.log ?? logger).error({ err }, 'Database error');
              return res.status(500).json({ error: 'Failed to update work entry' });
            }

            // Return updated work entry with client name
            db.queryOne(
              `SELECT we.id, we.client_id, we.hours::float8 AS hours, we.description, we.date::text AS date,
                      we.created_at, we.updated_at, c.name as client_name
               FROM work_entries we
               JOIN clients c ON we.client_id = c.id AND we.user_email = c.user_email
               WHERE we.id = $1 AND we.user_email = $2`,
              [workEntryId, req.userEmail],
              (err, row) => {
                if (err) {
                  (req.log ?? logger).error({ err }, 'Database error');
                  return res.status(500).json({ error: 'Work entry updated but failed to retrieve' });
                }

                res.json({
                  message: 'Work entry updated successfully',
                  workEntry: row
                });
              }
            );
          });
        }
      }
    );
  } catch (error) {
    next(error);
  }
});

// Delete work entry
router.delete('/:id', (req, res) => {
  const workEntryId = parseInt(req.params.id);
  
  if (isNaN(workEntryId)) {
    return res.status(400).json({ error: 'Invalid work entry ID' });
  }
  
  const db = getDatabase();
  
  // Check if work entry exists and belongs to user
  db.queryOne(
    'SELECT id FROM work_entries WHERE id = $1 AND user_email = $2',
    [workEntryId, req.userEmail],
    (err, row) => {
      if (err) {
        (req.log ?? logger).error({ err }, 'Database error');
        return res.status(500).json({ error: 'Internal server error' });
      }
      
      if (!row) {
        return res.status(404).json({ error: 'Work entry not found' });
      }
      
      // Delete work entry
      db.query(
        'DELETE FROM work_entries WHERE id = $1 AND user_email = $2',
        [workEntryId, req.userEmail],
        (err) => {
          if (err) {
            (req.log ?? logger).error({ err }, 'Database error');
            return res.status(500).json({ error: 'Failed to delete work entry' });
          }
          
          res.json({ message: 'Work entry deleted successfully' });
        }
      );
    }
  );
});

module.exports = router;
