const express = require('express');
const { getDatabase } = require('../database/init');
const { authenticateUser } = require('../middleware/auth');
const { projectSchema, updateProjectSchema } = require('../validation/schemas');
const { logAudit } = require('../utils/auditLogger');

const router = express.Router();

// All routes require authentication (projects are shared across users)
router.use(authenticateUser);

function formatStartDate(startDate) {
  if (startDate instanceof Date) {
    return startDate.toISOString().split('T')[0];
  }
  return startDate;
}

function isConstraintError(err) {
  return Boolean(
    err && (
      (err.code && err.code.startsWith('SQLITE_CONSTRAINT')) ||
      (err.message && err.message.includes('SQLITE_CONSTRAINT'))
    )
  );
}

// Get all projects
router.get('/', (req, res) => {
  const db = getDatabase();

  db.all(
    `SELECT p.id, p.name, p.description, p.client_id, p.start_date, p.status,
            p.created_at, p.updated_at, c.name as client_name
     FROM projects p
     JOIN clients c ON p.client_id = c.id
     ORDER BY p.name`,
    [],
    (err, rows) => {
      if (err) {
        logAudit('error', 'PROJECT_LIST_FAILED', {
          resource: 'project',
          userEmail: req.userEmail,
          error: err.message
        });
        console.error('Database error:', err);
        return res.status(500).json({ error: 'Internal server error' });
      }

      logAudit('debug', 'PROJECT_LIST', {
        resource: 'project',
        userEmail: req.userEmail,
        count: rows.length
      });
      res.json({ projects: rows });
    }
  );
});

// Get specific project
router.get('/:id', (req, res) => {
  const projectId = parseInt(req.params.id, 10);

  if (isNaN(projectId)) {
    logAudit('warn', 'PROJECT_READ_INVALID_ID', {
      resource: 'project',
      userEmail: req.userEmail,
      rawId: req.params.id
    });
    return res.status(400).json({ error: 'Invalid project ID' });
  }

  const db = getDatabase();

  db.get(
    `SELECT p.id, p.name, p.description, p.client_id, p.start_date, p.status,
            p.created_at, p.updated_at, c.name as client_name
     FROM projects p
     JOIN clients c ON p.client_id = c.id
     WHERE p.id = ?`,
    [projectId],
    (err, row) => {
      if (err) {
        logAudit('error', 'PROJECT_READ_FAILED', {
          resource: 'project',
          resourceId: projectId,
          userEmail: req.userEmail,
          error: err.message
        });
        console.error('Database error:', err);
        return res.status(500).json({ error: 'Internal server error' });
      }

      if (!row) {
        logAudit('warn', 'PROJECT_READ_NOT_FOUND', {
          resource: 'project',
          resourceId: projectId,
          userEmail: req.userEmail
        });
        return res.status(404).json({ error: 'Project not found' });
      }

      logAudit('debug', 'PROJECT_READ', {
        resource: 'project',
        resourceId: projectId,
        userEmail: req.userEmail
      });
      res.json({ project: row });
    }
  );
});

// Create new project
router.post('/', (req, res, next) => {
  try {
    const { error, value } = projectSchema.validate(req.body);
    if (error) {
      logAudit('warn', 'PROJECT_CREATE_VALIDATION_FAILED', {
        resource: 'project',
        userEmail: req.userEmail,
        details: error.details.map((d) => d.message)
      });
      return next(error);
    }

    const { name, description, clientId, startDate, status } = value;
    const formattedStartDate = formatStartDate(startDate);
    const db = getDatabase();

    // Verify client exists
    db.get(
      'SELECT id FROM clients WHERE id = ?',
      [clientId],
      (err, clientRow) => {
        if (err) {
          logAudit('error', 'PROJECT_CREATE_FAILED', {
            resource: 'project',
            userEmail: req.userEmail,
            clientId,
            error: err.message
          });
          console.error('Database error:', err);
          return res.status(500).json({ error: 'Internal server error' });
        }

        if (!clientRow) {
          logAudit('warn', 'PROJECT_CREATE_INVALID_CLIENT', {
            resource: 'project',
            userEmail: req.userEmail,
            clientId
          });
          return res.status(400).json({ error: 'Client not found' });
        }

        db.run(
          'INSERT INTO projects (name, description, client_id, start_date, status) VALUES (?, ?, ?, ?, ?)',
          [name, description || null, clientId, formattedStartDate, status],
          function(err) {
            if (err) {
              if (isConstraintError(err)) {
                logAudit('warn', 'PROJECT_CREATE_CONSTRAINT_ERROR', {
                  resource: 'project',
                  userEmail: req.userEmail,
                  clientId,
                  error: err.message
                });
                return res.status(409).json({ error: 'Invalid client reference or constraint violation' });
              }
              logAudit('error', 'PROJECT_CREATE_FAILED', {
                resource: 'project',
                userEmail: req.userEmail,
                clientId,
                error: err.message
              });
              console.error('Database error:', err);
              return res.status(500).json({ error: 'Failed to create project' });
            }

            const createdId = this.lastID;
            db.get(
              `SELECT p.id, p.name, p.description, p.client_id, p.start_date, p.status,
                      p.created_at, p.updated_at, c.name as client_name
               FROM projects p
               JOIN clients c ON p.client_id = c.id
               WHERE p.id = ?`,
              [createdId],
              (err, row) => {
                if (err) {
                  logAudit('error', 'PROJECT_CREATE_RETRIEVE_FAILED', {
                    resource: 'project',
                    resourceId: createdId,
                    userEmail: req.userEmail,
                    error: err.message
                  });
                  console.error('Database error:', err);
                  return res.status(500).json({ error: 'Project created but failed to retrieve' });
                }

                logAudit('info', 'PROJECT_CREATE', {
                  resource: 'project',
                  resourceId: createdId,
                  userEmail: req.userEmail,
                  name,
                  clientId,
                  status
                });
                res.status(201).json({
                  message: 'Project created successfully',
                  project: row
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

// Update project
router.put('/:id', (req, res, next) => {
  try {
    const projectId = parseInt(req.params.id, 10);

    if (isNaN(projectId)) {
      logAudit('warn', 'PROJECT_UPDATE_INVALID_ID', {
        resource: 'project',
        userEmail: req.userEmail,
        rawId: req.params.id
      });
      return res.status(400).json({ error: 'Invalid project ID' });
    }

    const { error, value } = updateProjectSchema.validate(req.body);
    if (error) {
      logAudit('warn', 'PROJECT_UPDATE_VALIDATION_FAILED', {
        resource: 'project',
        resourceId: projectId,
        userEmail: req.userEmail,
        details: error.details.map((d) => d.message)
      });
      return next(error);
    }

    const db = getDatabase();

    // Check if project exists
    db.get(
      'SELECT id FROM projects WHERE id = ?',
      [projectId],
      (err, row) => {
        if (err) {
          logAudit('error', 'PROJECT_UPDATE_FAILED', {
            resource: 'project',
            resourceId: projectId,
            userEmail: req.userEmail,
            error: err.message
          });
          console.error('Database error:', err);
          return res.status(500).json({ error: 'Internal server error' });
        }

        if (!row) {
          logAudit('warn', 'PROJECT_UPDATE_NOT_FOUND', {
            resource: 'project',
            resourceId: projectId,
            userEmail: req.userEmail
          });
          return res.status(404).json({ error: 'Project not found' });
        }

        const performUpdate = () => {
          const updates = [];
          const values = [];
          const updatedFields = [];

          if (value.name !== undefined) {
            updates.push('name = ?');
            values.push(value.name);
            updatedFields.push('name');
          }

          if (value.description !== undefined) {
            updates.push('description = ?');
            values.push(value.description || null);
            updatedFields.push('description');
          }

          if (value.clientId !== undefined) {
            updates.push('client_id = ?');
            values.push(value.clientId);
            updatedFields.push('clientId');
          }

          if (value.startDate !== undefined) {
            updates.push('start_date = ?');
            values.push(formatStartDate(value.startDate));
            updatedFields.push('startDate');
          }

          if (value.status !== undefined) {
            updates.push('status = ?');
            values.push(value.status);
            updatedFields.push('status');
          }

          updates.push('updated_at = CURRENT_TIMESTAMP');
          values.push(projectId);

          const query = `UPDATE projects SET ${updates.join(', ')} WHERE id = ?`;

          db.run(query, values, function(err) {
            if (err) {
              if (isConstraintError(err)) {
                logAudit('warn', 'PROJECT_UPDATE_CONSTRAINT_ERROR', {
                  resource: 'project',
                  resourceId: projectId,
                  userEmail: req.userEmail,
                  error: err.message
                });
                return res.status(409).json({ error: 'Invalid client reference or constraint violation' });
              }
              logAudit('error', 'PROJECT_UPDATE_FAILED', {
                resource: 'project',
                resourceId: projectId,
                userEmail: req.userEmail,
                error: err.message
              });
              console.error('Database error:', err);
              return res.status(500).json({ error: 'Failed to update project' });
            }

            db.get(
              `SELECT p.id, p.name, p.description, p.client_id, p.start_date, p.status,
                      p.created_at, p.updated_at, c.name as client_name
               FROM projects p
               JOIN clients c ON p.client_id = c.id
               WHERE p.id = ?`,
              [projectId],
              (err, updatedRow) => {
                if (err) {
                  logAudit('error', 'PROJECT_UPDATE_RETRIEVE_FAILED', {
                    resource: 'project',
                    resourceId: projectId,
                    userEmail: req.userEmail,
                    error: err.message
                  });
                  console.error('Database error:', err);
                  return res.status(500).json({ error: 'Project updated but failed to retrieve' });
                }

                logAudit('info', 'PROJECT_UPDATE', {
                  resource: 'project',
                  resourceId: projectId,
                  userEmail: req.userEmail,
                  updatedFields
                });
                res.json({
                  message: 'Project updated successfully',
                  project: updatedRow
                });
              }
            );
          });
        };

        if (value.clientId !== undefined) {
          db.get(
            'SELECT id FROM clients WHERE id = ?',
            [value.clientId],
            (err, clientRow) => {
              if (err) {
                logAudit('error', 'PROJECT_UPDATE_FAILED', {
                  resource: 'project',
                  resourceId: projectId,
                  userEmail: req.userEmail,
                  clientId: value.clientId,
                  error: err.message
                });
                console.error('Database error:', err);
                return res.status(500).json({ error: 'Internal server error' });
              }

              if (!clientRow) {
                logAudit('warn', 'PROJECT_UPDATE_INVALID_CLIENT', {
                  resource: 'project',
                  resourceId: projectId,
                  userEmail: req.userEmail,
                  clientId: value.clientId
                });
                return res.status(400).json({ error: 'Client not found' });
              }

              performUpdate();
            }
          );
        } else {
          performUpdate();
        }
      }
    );
  } catch (error) {
    next(error);
  }
});

// Delete project
router.delete('/:id', (req, res) => {
  const projectId = parseInt(req.params.id, 10);

  if (isNaN(projectId)) {
    logAudit('warn', 'PROJECT_DELETE_INVALID_ID', {
      resource: 'project',
      userEmail: req.userEmail,
      rawId: req.params.id
    });
    return res.status(400).json({ error: 'Invalid project ID' });
  }

  const db = getDatabase();

  // Check if project exists
  db.get(
    'SELECT id FROM projects WHERE id = ?',
    [projectId],
    (err, row) => {
      if (err) {
        logAudit('error', 'PROJECT_DELETE_FAILED', {
          resource: 'project',
          resourceId: projectId,
          userEmail: req.userEmail,
          error: err.message
        });
        console.error('Database error:', err);
        return res.status(500).json({ error: 'Internal server error' });
      }

      if (!row) {
        logAudit('warn', 'PROJECT_DELETE_NOT_FOUND', {
          resource: 'project',
          resourceId: projectId,
          userEmail: req.userEmail
        });
        return res.status(404).json({ error: 'Project not found' });
      }

      db.run(
        'DELETE FROM projects WHERE id = ?',
        [projectId],
        function(err) {
          if (err) {
            if (isConstraintError(err)) {
              logAudit('warn', 'PROJECT_DELETE_CONFLICT', {
                resource: 'project',
                resourceId: projectId,
                userEmail: req.userEmail,
                error: err.message
              });
              return res.status(409).json({ error: 'Cannot delete project due to existing references' });
            }
            logAudit('error', 'PROJECT_DELETE_FAILED', {
              resource: 'project',
              resourceId: projectId,
              userEmail: req.userEmail,
              error: err.message
            });
            console.error('Database error:', err);
            return res.status(500).json({ error: 'Failed to delete project' });
          }

          logAudit('warn', 'PROJECT_DELETE', {
            resource: 'project',
            resourceId: projectId,
            userEmail: req.userEmail
          });
          res.json({ message: 'Project deleted successfully' });
        }
      );
    }
  );
});

module.exports = router;
