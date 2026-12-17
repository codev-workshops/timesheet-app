const express = require('express');
const { getDatabase } = require('../database/init');
const { authenticateUser } = require('../middleware/auth');
const { clientSchema, updateClientSchema } = require('../validation/schemas');

const router = express.Router();

// All routes require authentication
router.use(authenticateUser);

const CLIENT_COLUMNS = 'id, name, description, department, email, hourly_rate, currency, billing_address, tax_id, created_at, updated_at';

function isValidIsoDate(str) {
  if (typeof str !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return false;
  }
  const [year, month, day] = str.split('-').map(Number);
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() + 1 === month &&
    d.getUTCDate() === day
  );
}

// Get all clients for authenticated user
router.get('/', (req, res) => {
  const db = getDatabase();
  
  db.all(
    `SELECT ${CLIENT_COLUMNS} FROM clients WHERE user_email = ? ORDER BY name`,
    [req.userEmail],
    (err, rows) => {
      if (err) {
        console.error('Database error:', err);
        return res.status(500).json({ error: 'Internal server error' });
      }
      
      res.json({ clients: rows });
    }
  );
});

// Get unbilled work entries for a client within a date range
router.get('/:id/unbilled', (req, res) => {
  const clientId = parseInt(req.params.id, 10);

  if (isNaN(clientId) || !/^\d+$/.test(req.params.id)) {
    return res.status(400).json({ error: 'Invalid client ID' });
  }

  const { start, end } = req.query;

  if (!start || !end || !isValidIsoDate(start) || !isValidIsoDate(end)) {
    return res.status(400).json({ error: 'Valid start and end dates (YYYY-MM-DD) are required' });
  }

  if (start > end) {
    return res.status(400).json({ error: 'start date must be less than or equal to end date' });
  }

  const db = getDatabase();

  db.get(
    'SELECT id, name, hourly_rate, currency, billing_address, tax_id FROM clients WHERE id = ? AND user_email = ?',
    [clientId, req.userEmail],
    (err, client) => {
      if (err) {
        console.error('Database error:', err);
        return res.status(500).json({ error: 'Internal server error' });
      }

      if (!client) {
        return res.status(404).json({ error: 'Client not found' });
      }

      const normalizedDateExpr = `CASE WHEN typeof(we.date) IN ('integer', 'real') THEN date(we.date / 1000, 'unixepoch') ELSE substr(we.date, 1, 10) END`;

      db.all(
        `SELECT we.id,
                ${normalizedDateExpr} AS date,
                we.hours,
                we.description
         FROM work_entries we
         WHERE we.client_id = ?
           AND we.user_email = ?
           AND (${normalizedDateExpr}) >= ?
           AND (${normalizedDateExpr}) <= ?
           AND NOT EXISTS (
             SELECT 1
             FROM invoice_line_items ili
             JOIN invoices inv ON ili.invoice_id = inv.id
             WHERE ili.work_entry_id = we.id
               AND inv.status != 'void'
           )
         ORDER BY date ASC, we.id ASC`,
        [clientId, req.userEmail, start, end],
        (err, rows) => {
          if (err) {
            console.error('Database error:', err);
            return res.status(500).json({ error: 'Internal server error' });
          }

          const roundCurrency = (v) => Math.round(Number((Number(v) * 100).toPrecision(12))) / 100;
          const rate = client.hourly_rate != null ? Number(client.hourly_rate) : null;
          const workEntries = rows.map((entry) => {
            const hours = Number(entry.hours);
            const amount = rate ? roundCurrency(hours * rate) : 0;
            return {
              id: entry.id,
              date: typeof entry.date === 'number'
                ? new Date(entry.date).toISOString().split('T')[0]
                : String(entry.date).slice(0, 10),
              hours,
              description: entry.description,
              rate,
              amount
            };
          });

          const totalHours = roundCurrency(workEntries.reduce((sum, e) => sum + e.hours, 0));
          const subtotal = roundCurrency(workEntries.reduce((sum, e) => sum + e.amount, 0));

          res.json({
            client: {
              id: client.id,
              name: client.name,
              hourly_rate: client.hourly_rate,
              currency: client.currency,
              billing_address: client.billing_address,
              tax_id: client.tax_id
            },
            periodStart: start,
            periodEnd: end,
            workEntries,
            totalHours,
            subtotal
          });
        }
      );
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
  
  db.get(
    `SELECT ${CLIENT_COLUMNS} FROM clients WHERE id = ? AND user_email = ?`,
    [clientId, req.userEmail],
    (err, row) => {
      if (err) {
        console.error('Database error:', err);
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

    const {
      name,
      description,
      department,
      email,
      hourlyRate,
      currency,
      billingAddress,
      taxId
    } = value;
    const db = getDatabase();

    db.run(
      'INSERT INTO clients (name, description, department, email, hourly_rate, currency, billing_address, tax_id, user_email) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [
        name,
        description || null,
        department || null,
        email || null,
        hourlyRate !== undefined ? hourlyRate : null,
        currency || 'USD',
        billingAddress || null,
        taxId || null,
        req.userEmail
      ],
      function(err) {
        if (err) {
          console.error('Database error:', err);
          return res.status(500).json({ error: 'Failed to create client' });
        }

        // Return the created client
        db.get(
          `SELECT ${CLIENT_COLUMNS} FROM clients WHERE id = ?`,
          [this.lastID],
          (err, row) => {
            if (err) {
              console.error('Database error:', err);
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
    db.get(
      'SELECT id FROM clients WHERE id = ? AND user_email = ?',
      [clientId, req.userEmail],
      (err, row) => {
        if (err) {
          console.error('Database error:', err);
          return res.status(500).json({ error: 'Internal server error' });
        }

        if (!row) {
          return res.status(404).json({ error: 'Client not found' });
        }

        // Build update query dynamically
        const updates = [];
        const values = [];

        if (value.name !== undefined) {
          updates.push('name = ?');
          values.push(value.name);
        }

        if (value.description !== undefined) {
          updates.push('description = ?');
          values.push(value.description || null);
        }

        if (value.department !== undefined) {
          updates.push('department = ?');
          values.push(value.department || null);
        }

        if (value.email !== undefined) {
          updates.push('email = ?');
          values.push(value.email || null);
        }

        if (value.hourlyRate !== undefined) {
          updates.push('hourly_rate = ?');
          values.push(value.hourlyRate);
        }

        if (value.currency !== undefined) {
          updates.push('currency = ?');
          values.push(value.currency);
        }

        if (value.billingAddress !== undefined) {
          updates.push('billing_address = ?');
          values.push(value.billingAddress || null);
        }

        if (value.taxId !== undefined) {
          updates.push('tax_id = ?');
          values.push(value.taxId || null);
        }

        updates.push('updated_at = CURRENT_TIMESTAMP');
        values.push(clientId, req.userEmail);

        const query = `UPDATE clients SET ${updates.join(', ')} WHERE id = ? AND user_email = ?`;

        db.run(query, values, function(err) {
          if (err) {
            console.error('Database error:', err);
            return res.status(500).json({ error: 'Failed to update client' });
          }

          // Return updated client
          db.get(
            `SELECT ${CLIENT_COLUMNS} FROM clients WHERE id = ?`,
            [clientId],
            (err, row) => {
              if (err) {
                console.error('Database error:', err);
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
  
  db.run(
    'DELETE FROM clients WHERE user_email = ?',
    [req.userEmail],
    function(err) {
      if (err) {
        console.error('Database error:', err);
        return res.status(500).json({ error: 'Failed to delete clients' });
      }
      
      res.json({ 
        message: 'All clients deleted successfully',
        deletedCount: this.changes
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
  db.get(
    'SELECT id FROM clients WHERE id = ? AND user_email = ?',
    [clientId, req.userEmail],
    (err, row) => {
      if (err) {
        console.error('Database error:', err);
        return res.status(500).json({ error: 'Internal server error' });
      }
      
      if (!row) {
        return res.status(404).json({ error: 'Client not found' });
      }
      
      // Delete client (work entries will be deleted due to CASCADE)
      db.run(
        'DELETE FROM clients WHERE id = ? AND user_email = ?',
        [clientId, req.userEmail],
        function(err) {
          if (err) {
            console.error('Database error:', err);
            return res.status(500).json({ error: 'Failed to delete client' });
          }
          
          res.json({ message: 'Client deleted successfully' });
        }
      );
    }
  );
});

module.exports = router;
