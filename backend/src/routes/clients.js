const express = require('express');
const { logger } = require('../logger');
const { getDatabase } = require('../database/init');
const { authenticateUser } = require('../middleware/auth');
const { clientSchema, updateClientSchema } = require('../validation/schemas');

const router = express.Router();

// All routes require authentication
router.use(authenticateUser);

// Get all clients for authenticated user
router.get('/', (req, res) => {
  const db = getDatabase();
  
  db.queryRows(
    'SELECT id, name, description, department, email, created_at, updated_at FROM clients WHERE user_email = $1 ORDER BY name',
    [req.userEmail],
    (err, rows) => {
      if (err) {
        (req.log ?? logger).error({ err }, 'Database error');
        return res.status(500).json({ error: 'Internal server error' });
      }
      
      res.json({ clients: rows });
    }
  );
});

// Get specific client
router.get('/:id', (req, res) => {
  const clientId = parseInt(req.params.id);
  
  if (isNaN(clientId)) {
    return res.status(400).json({ error: 'Invalid client ID' });
  }
  
  const db = getDatabase();
  
  db.queryOne(
    'SELECT id, name, description, department, email, created_at, updated_at FROM clients WHERE id = $1 AND user_email = $2',
    [clientId, req.userEmail],
    (err, row) => {
      if (err) {
        (req.log ?? logger).error({ err }, 'Database error');
        return res.status(500).json({ error: 'Internal server error' });
      }
      
      if (!row) {
        return res.status(404).json({ error: 'Client not found' });
      }
      
      res.json({ client: row });
    }
  );
});

// Create new client
router.post('/', (req, res, next) => {
  try {
    const { error, value } = clientSchema.validate(req.body);
    if (error) {
      return next(error);
    }

    const { name, description, department, email } = value;
    const db = getDatabase();

    db.query(
      'INSERT INTO clients (name, description, department, email, user_email) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [name, description || null, department || null, email || null, req.userEmail],
      (err, result) => {
        if (err) {
          (req.log ?? logger).error({ err }, 'Database error');
          return res.status(500).json({ error: 'Failed to create client' });
        }

        // Return the created client
        db.queryOne(
          'SELECT id, name, description, department, email, created_at, updated_at FROM clients WHERE id = $1 AND user_email = $2',
          [result.rows[0].id, req.userEmail],
          (err, row) => {
            if (err) {
              (req.log ?? logger).error({ err }, 'Database error');
              return res.status(500).json({ error: 'Client created but failed to retrieve' });
            }

            res.status(201).json({ 
              message: 'Client created successfully',
              client: row 
            });
          }
        );
      }
    );
  } catch (error) {
    next(error);
  }
});

// Update client
router.put('/:id', (req, res, next) => {
  try {
    const clientId = parseInt(req.params.id);
    
    if (isNaN(clientId)) {
      return res.status(400).json({ error: 'Invalid client ID' });
    }

    const { error, value } = updateClientSchema.validate(req.body);
    if (error) {
      return next(error);
    }

    const db = getDatabase();

    // Check if client exists and belongs to user
    db.queryOne(
      'SELECT id FROM clients WHERE id = $1 AND user_email = $2',
      [clientId, req.userEmail],
      (err, row) => {
        if (err) {
          (req.log ?? logger).error({ err }, 'Database error');
          return res.status(500).json({ error: 'Internal server error' });
        }

        if (!row) {
          return res.status(404).json({ error: 'Client not found' });
        }

        // Build update query dynamically
        const updates = [];
        const values = [];

        if (value.name !== undefined) {
          updates.push(`name = $${values.length + 1}`);
          values.push(value.name);
        }

        if (value.description !== undefined) {
          updates.push(`description = $${values.length + 1}`);
          values.push(value.description || null);
        }

        if (value.department !== undefined) {
          updates.push(`department = $${values.length + 1}`);
          values.push(value.department || null);
        }

        if (value.email !== undefined) {
          updates.push(`email = $${values.length + 1}`);
          values.push(value.email || null);
        }

        updates.push('updated_at = CURRENT_TIMESTAMP');
        values.push(clientId, req.userEmail);

        const query = `UPDATE clients SET ${updates.join(', ')}
          WHERE id = $${values.length - 1} AND user_email = $${values.length}`;

        db.query(query, values, (err) => {
          if (err) {
            (req.log ?? logger).error({ err }, 'Database error');
            return res.status(500).json({ error: 'Failed to update client' });
          }

          // Return updated client
          db.queryOne(
            'SELECT id, name, description, department, email, created_at, updated_at FROM clients WHERE id = $1 AND user_email = $2',
            [clientId, req.userEmail],
            (err, row) => {
              if (err) {
                (req.log ?? logger).error({ err }, 'Database error');
                return res.status(500).json({ error: 'Client updated but failed to retrieve' });
              }

              res.json({
                message: 'Client updated successfully',
                client: row
              });
            }
          );
        });
      }
    );
  } catch (error) {
    next(error);
  }
});

// Delete all clients for authenticated user
router.delete('/', (req, res) => {
  const db = getDatabase();
  
  db.query(
    'DELETE FROM clients WHERE user_email = $1',
    [req.userEmail],
    (err, result) => {
      if (err) {
        (req.log ?? logger).error({ err }, 'Database error');
        return res.status(500).json({ error: 'Failed to delete clients' });
      }
      
      res.json({ 
        message: 'All clients deleted successfully',
        deletedCount: result.rowCount
      });
    }
  );
});

// Delete client
router.delete('/:id', (req, res) => {
  const clientId = parseInt(req.params.id);
  
  if (isNaN(clientId)) {
    return res.status(400).json({ error: 'Invalid client ID' });
  }
  
  const db = getDatabase();
  
  // Check if client exists and belongs to user
  db.queryOne(
    'SELECT id FROM clients WHERE id = $1 AND user_email = $2',
    [clientId, req.userEmail],
    (err, row) => {
      if (err) {
        (req.log ?? logger).error({ err }, 'Database error');
        return res.status(500).json({ error: 'Internal server error' });
      }
      
      if (!row) {
        return res.status(404).json({ error: 'Client not found' });
      }
      
      // Delete client (work entries will be deleted due to CASCADE)
      db.query(
        'DELETE FROM clients WHERE id = $1 AND user_email = $2',
        [clientId, req.userEmail],
        (err) => {
          if (err) {
            (req.log ?? logger).error({ err }, 'Database error');
            return res.status(500).json({ error: 'Failed to delete client' });
          }
          
          res.json({ message: 'Client deleted successfully' });
        }
      );
    }
  );
});

module.exports = router;
