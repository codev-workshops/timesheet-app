const request = require('supertest');
const express = require('express');
const projectRoutes = require('../../routes/projects');
const { getDatabase } = require('../../database/init');
const { errorHandler } = require('../../middleware/errorHandler');

jest.mock('../../database/init');
jest.mock('../../middleware/auth', () => ({
  authenticateUser: (req, res, next) => {
    req.userEmail = req.headers['x-user-email'] || 'test@example.com';
    next();
  }
}));

const app = express();
app.use(express.json());
app.use('/api/projects', projectRoutes);
app.use(errorHandler);

describe('Project Routes', () => {
  let mockDb;
  let debugSpy;
  let infoSpy;
  let warnSpy;
  let errorSpy;

  beforeEach(() => {
    mockDb = {
      all: jest.fn(),
      get: jest.fn(),
      run: jest.fn()
    };
    getDatabase.mockReturnValue(mockDb);
    debugSpy = jest.spyOn(console, 'debug').mockImplementation();
    infoSpy = jest.spyOn(console, 'info').mockImplementation();
    warnSpy = jest.spyOn(console, 'warn').mockImplementation();
    errorSpy = jest.spyOn(console, 'error').mockImplementation();
  });

  afterEach(() => {
    debugSpy.mockRestore();
    infoSpy.mockRestore();
    warnSpy.mockRestore();
    errorSpy.mockRestore();
    jest.clearAllMocks();
  });

  describe('GET /api/projects', () => {
    test('should return all projects with client_name', async () => {
      const mockProjects = [
        {
          id: 1,
          name: 'Website Redesign',
          description: 'Revamp corporate site',
          client_id: 1,
          client_name: 'Client A',
          start_date: '2025-01-15',
          status: 'active',
          created_at: '2025-01-15',
          updated_at: '2025-01-15'
        },
        {
          id: 2,
          name: 'Mobile App',
          description: null,
          client_id: 2,
          client_name: 'Client B',
          start_date: '2025-02-01',
          status: 'on-hold',
          created_at: '2025-02-01',
          updated_at: '2025-02-01'
        }
      ];

      mockDb.all.mockImplementation((query, params, callback) => {
        callback(null, mockProjects);
      });

      const response = await request(app)
        .get('/api/projects')
        .set('x-user-email', 'alice@example.com');

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ projects: mockProjects });
      expect(mockDb.all).toHaveBeenCalledWith(
        expect.stringContaining('JOIN clients c ON p.client_id = c.id'),
        [],
        expect.any(Function)
      );
      expect(debugSpy).toHaveBeenCalledWith(expect.stringContaining('"action":"PROJECT_LIST"'));
      expect(debugSpy).toHaveBeenCalledWith(expect.stringContaining('"userEmail":"alice@example.com"'));
    });

    test('should return empty array when no projects exist', async () => {
      mockDb.all.mockImplementation((query, params, callback) => {
        callback(null, []);
      });

      const response = await request(app).get('/api/projects');

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ projects: [] });
    });

    test('should handle database error', async () => {
      mockDb.all.mockImplementation((query, params, callback) => {
        callback(new Error('Database error'), null);
      });

      const response = await request(app).get('/api/projects');

      expect(response.status).toBe(500);
      expect(response.body).toEqual({ error: 'Internal server error' });
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('"action":"PROJECT_LIST_FAILED"'));
    });
  });

  describe('GET /api/projects/:id', () => {
    test('should return specific project', async () => {
      const mockProject = {
        id: 1,
        name: 'Website Redesign',
        description: 'Revamp site',
        client_id: 1,
        client_name: 'Client A',
        start_date: '2025-01-15',
        status: 'active'
      };

      mockDb.get.mockImplementation((query, params, callback) => {
        callback(null, mockProject);
      });

      const response = await request(app).get('/api/projects/1');

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ project: mockProject });
      expect(debugSpy).toHaveBeenCalledWith(expect.stringContaining('"action":"PROJECT_READ"'));
    });

    test('should return 404 if project not found', async () => {
      mockDb.get.mockImplementation((query, params, callback) => {
        callback(null, null);
      });

      const response = await request(app).get('/api/projects/999');

      expect(response.status).toBe(404);
      expect(response.body).toEqual({ error: 'Project not found' });
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('"action":"PROJECT_READ_NOT_FOUND"'));
    });

    test('should return 400 for invalid project ID', async () => {
      const response = await request(app).get('/api/projects/invalid');

      expect(response.status).toBe(400);
      expect(response.body).toEqual({ error: 'Invalid project ID' });
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('"action":"PROJECT_READ_INVALID_ID"'));
    });

    test('should handle database error', async () => {
      mockDb.get.mockImplementation((query, params, callback) => {
        callback(new Error('Database error'), null);
      });

      const response = await request(app).get('/api/projects/1');

      expect(response.status).toBe(500);
      expect(response.body).toEqual({ error: 'Internal server error' });
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('"action":"PROJECT_READ_FAILED"'));
    });
  });

  describe('POST /api/projects', () => {
    test('should create new project with valid data', async () => {
      const newProject = {
        name: 'New Project',
        description: 'Project details',
        clientId: 1,
        startDate: '2025-03-01',
        status: 'active'
      };
      const createdProject = {
        id: 1,
        name: 'New Project',
        description: 'Project details',
        client_id: 1,
        client_name: 'Client A',
        start_date: '2025-03-01',
        status: 'active',
        created_at: '2025-03-01',
        updated_at: '2025-03-01'
      };

      mockDb.get.mockImplementationOnce((query, params, callback) => {
        callback(null, { id: 1 });
      });

      mockDb.run.mockImplementation(function(query, params, callback) {
        this.lastID = 1;
        callback.call(this, null);
      });

      mockDb.get.mockImplementationOnce((query, params, callback) => {
        callback(null, createdProject);
      });

      const response = await request(app)
        .post('/api/projects')
        .send(newProject);

      expect(response.status).toBe(201);
      expect(response.body.message).toBe('Project created successfully');
      expect(response.body.project).toEqual(createdProject);
      expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining('"action":"PROJECT_CREATE"'));
    });

    test('should create project without description', async () => {
      const newProject = {
        name: 'Minimal Project',
        clientId: 1,
        startDate: '2025-03-01',
        status: 'on-hold'
      };
      const createdProject = {
        id: 2,
        name: 'Minimal Project',
        description: null,
        client_id: 1,
        client_name: 'Client A',
        start_date: '2025-03-01',
        status: 'on-hold'
      };

      mockDb.get.mockImplementationOnce((query, params, callback) => {
        callback(null, { id: 1 });
      });

      mockDb.run.mockImplementation(function(query, params, callback) {
        this.lastID = 2;
        callback.call(this, null);
      });

      mockDb.get.mockImplementationOnce((query, params, callback) => {
        callback(null, createdProject);
      });

      const response = await request(app)
        .post('/api/projects')
        .send(newProject);

      expect(response.status).toBe(201);
      expect(response.body.project).toEqual(createdProject);
    });

    test('should return 400 for missing name', async () => {
      const response = await request(app)
        .post('/api/projects')
        .send({
          clientId: 1,
          startDate: '2025-03-01',
          status: 'active'
        });

      expect(response.status).toBe(400);
      expect(response.body.error).toBe('Validation error');
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('"action":"PROJECT_CREATE_VALIDATION_FAILED"'));
    });

    test('should return 400 for bad status', async () => {
      const response = await request(app)
        .post('/api/projects')
        .send({
          name: 'Bad Status Project',
          clientId: 1,
          startDate: '2025-03-01',
          status: 'archived'
        });

      expect(response.status).toBe(400);
      expect(response.body.error).toBe('Validation error');
    });

    test('should return 400 for bad clientId', async () => {
      const response = await request(app)
        .post('/api/projects')
        .send({
          name: 'Bad Client Project',
          clientId: -5,
          startDate: '2025-03-01',
          status: 'active'
        });

      expect(response.status).toBe(400);
      expect(response.body.error).toBe('Validation error');
    });

    test('should return 400 when referenced client does not exist', async () => {
      mockDb.get.mockImplementationOnce((query, params, callback) => {
        callback(null, null);
      });

      const response = await request(app)
        .post('/api/projects')
        .send({
          name: 'Orphan Project',
          clientId: 999,
          startDate: '2025-03-01',
          status: 'active'
        });

      expect(response.status).toBe(400);
      expect(response.body).toEqual({ error: 'Client not found' });
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('"action":"PROJECT_CREATE_INVALID_CLIENT"'));
    });

    test('should return 409 on SQLITE_CONSTRAINT error during insert', async () => {
      mockDb.get.mockImplementationOnce((query, params, callback) => {
        callback(null, { id: 1 });
      });

      mockDb.run.mockImplementation((query, params, callback) => {
        const err = new Error('SQLITE_CONSTRAINT: FOREIGN KEY constraint failed');
        err.code = 'SQLITE_CONSTRAINT';
        callback(err);
      });

      const response = await request(app)
        .post('/api/projects')
        .send({
          name: 'FK Fail Project',
          clientId: 1,
          startDate: '2025-03-01',
          status: 'active'
        });

      expect(response.status).toBe(409);
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('"action":"PROJECT_CREATE_CONSTRAINT_ERROR"'));
    });

    test('should handle database insert error', async () => {
      mockDb.get.mockImplementationOnce((query, params, callback) => {
        callback(null, { id: 1 });
      });

      mockDb.run.mockImplementation((query, params, callback) => {
        callback(new Error('Insert failed'));
      });

      const response = await request(app)
        .post('/api/projects')
        .send({
          name: 'Test Project',
          clientId: 1,
          startDate: '2025-03-01',
          status: 'active'
        });

      expect(response.status).toBe(500);
      expect(response.body).toEqual({ error: 'Failed to create project' });
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('"action":"PROJECT_CREATE_FAILED"'));
    });
  });

  describe('PUT /api/projects/:id', () => {
    test('should perform partial update on project', async () => {
      const updatedProject = {
        id: 1,
        name: 'Updated Project',
        description: 'Old Desc',
        client_id: 1,
        client_name: 'Client A',
        start_date: '2025-01-15',
        status: 'completed'
      };

      mockDb.get.mockImplementationOnce((query, params, callback) => {
        callback(null, { id: 1 });
      });

      mockDb.run.mockImplementation((query, params, callback) => {
        callback(null);
      });

      mockDb.get.mockImplementationOnce((query, params, callback) => {
        callback(null, updatedProject);
      });

      const response = await request(app)
        .put('/api/projects/1')
        .send({ name: 'Updated Project', status: 'completed' });

      expect(response.status).toBe(200);
      expect(response.body.message).toBe('Project updated successfully');
      expect(response.body.project).toEqual(updatedProject);
      expect(mockDb.run).toHaveBeenCalledWith(
        expect.stringContaining('updated_at = CURRENT_TIMESTAMP'),
        expect.arrayContaining(['Updated Project', 'completed', 1]),
        expect.any(Function)
      );
      expect(infoSpy).toHaveBeenCalledWith(expect.stringContaining('"action":"PROJECT_UPDATE"'));
    });

    test('should validate new clientId when updating clientId', async () => {
      mockDb.get
        .mockImplementationOnce((query, params, callback) => {
          callback(null, { id: 1 });
        })
        .mockImplementationOnce((query, params, callback) => {
          callback(null, null);
        });

      const response = await request(app)
        .put('/api/projects/1')
        .send({ clientId: 999 });

      expect(response.status).toBe(400);
      expect(response.body).toEqual({ error: 'Client not found' });
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('"action":"PROJECT_UPDATE_INVALID_CLIENT"'));
    });

    test('should return 404 if project not found', async () => {
      mockDb.get.mockImplementation((query, params, callback) => {
        callback(null, null);
      });

      const response = await request(app)
        .put('/api/projects/999')
        .send({ name: 'Updated' });

      expect(response.status).toBe(404);
      expect(response.body).toEqual({ error: 'Project not found' });
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('"action":"PROJECT_UPDATE_NOT_FOUND"'));
    });

    test('should return 400 for invalid project ID', async () => {
      const response = await request(app)
        .put('/api/projects/invalid')
        .send({ name: 'Updated' });

      expect(response.status).toBe(400);
      expect(response.body).toEqual({ error: 'Invalid project ID' });
    });

    test('should return 400 for empty update', async () => {
      const response = await request(app)
        .put('/api/projects/1')
        .send({});

      expect(response.status).toBe(400);
      expect(response.body.error).toBe('Validation error');
    });

    test('should return 400 for invalid status on update', async () => {
      const response = await request(app)
        .put('/api/projects/1')
        .send({ status: 'invalid-status' });

      expect(response.status).toBe(400);
      expect(response.body.error).toBe('Validation error');
    });
  });

  describe('DELETE /api/projects/:id', () => {
    test('should delete existing project', async () => {
      mockDb.get.mockImplementation((query, params, callback) => {
        callback(null, { id: 1 });
      });

      mockDb.run.mockImplementation((query, params, callback) => {
        callback(null);
      });

      const response = await request(app).delete('/api/projects/1');

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ message: 'Project deleted successfully' });
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('"action":"PROJECT_DELETE"'));
    });

    test('should return 404 if project not found', async () => {
      mockDb.get.mockImplementation((query, params, callback) => {
        callback(null, null);
      });

      const response = await request(app).delete('/api/projects/999');

      expect(response.status).toBe(404);
      expect(response.body).toEqual({ error: 'Project not found' });
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('"action":"PROJECT_DELETE_NOT_FOUND"'));
    });

    test('should return 400 for invalid project ID', async () => {
      const response = await request(app).delete('/api/projects/invalid');

      expect(response.status).toBe(400);
      expect(response.body).toEqual({ error: 'Invalid project ID' });
    });

    test('should return 409 when delete is FK-restricted', async () => {
      mockDb.get.mockImplementation((query, params, callback) => {
        callback(null, { id: 1 });
      });

      mockDb.run.mockImplementation((query, params, callback) => {
        const err = new Error('SQLITE_CONSTRAINT: FOREIGN KEY constraint failed');
        err.code = 'SQLITE_CONSTRAINT';
        callback(err);
      });

      const response = await request(app).delete('/api/projects/1');

      expect(response.status).toBe(409);
      expect(response.body).toEqual({ error: 'Cannot delete project due to existing references' });
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('"action":"PROJECT_DELETE_CONFLICT"'));
    });

    test('should handle database delete error', async () => {
      mockDb.get.mockImplementation((query, params, callback) => {
        callback(null, { id: 1 });
      });

      mockDb.run.mockImplementation((query, params, callback) => {
        callback(new Error('Delete failed'));
      });

      const response = await request(app).delete('/api/projects/1');

      expect(response.status).toBe(500);
      expect(response.body).toEqual({ error: 'Failed to delete project' });
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('"action":"PROJECT_DELETE_FAILED"'));
    });
  });
});
