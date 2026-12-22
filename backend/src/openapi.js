const { version } = require('../package.json');
const { PROJECT_STATUSES } = require('./validation/schemas');

const WORK_ENTRY_CATEGORIES = [
  'development',
  'meeting',
  'review',
  'admin',
  'planning',
  'support',
  'research',
  'other'
];

const errorResponse = (description, example) => ({
  description,
  content: {
    'application/json': {
      schema: { $ref: '#/components/schemas/Error' },
      example
    }
  }
});

const openapiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'Employee Time Tracking API',
    version,
    description:
      'REST API for tracking employee billable hours across shared clients and user-scoped projects, with LLM categorization, ML duration prediction, and CSV/PDF reporting.'
  },
  servers: [
    {
      url: '/',
      description: 'Current server'
    }
  ],
  tags: [
    { name: 'Health', description: 'Service health check' },
    { name: 'Auth', description: 'Email-based authentication' },
    { name: 'Clients', description: 'Shared clients with soft archival and restoration' },
    { name: 'Work Entries', description: 'User-scoped billable time entries' },
    { name: 'Projects', description: 'User-scoped client projects' },
    { name: 'Reports', description: 'Client time reports and CSV/PDF exports' },
    { name: 'Predictions', description: 'ML-based work entry duration prediction' }
  ],
  security: [{ UserEmailAuth: [] }],
  components: {
    securitySchemes: {
      UserEmailAuth: {
        type: 'apiKey',
        in: 'header',
        name: 'x-user-email',
        description: 'User email address identifying the caller (auto-provisions unknown emails).'
      }
    },
    schemas: {
      Error: {
        type: 'object',
        required: ['error'],
        properties: {
          error: {
            type: 'string',
            example: 'Validation error'
          },
          details: {
            type: 'array',
            items: { type: 'string' },
            example: ['"name" is required']
          }
        }
      },
      HealthResponse: {
        type: 'object',
        required: ['status', 'timestamp'],
        properties: {
          status: { type: 'string', example: 'OK' },
          timestamp: { type: 'string', format: 'date-time', example: '2026-01-15T10:30:00.000Z' }
        }
      },
      LoginInput: {
        type: 'object',
        required: ['email'],
        properties: {
          email: {
            type: 'string',
            format: 'email',
            example: 'alice@example.com'
          }
        }
      },
      User: {
        type: 'object',
        required: ['email', 'createdAt'],
        properties: {
          email: { type: 'string', format: 'email', example: 'alice@example.com' },
          createdAt: { type: 'string', format: 'date-time', example: '2026-01-15T10:00:00.000Z' }
        }
      },
      ClientInput: {
        type: 'object',
        required: ['name'],
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 255, example: 'Acme Corp' },
          description: { type: 'string', maxLength: 1000, example: 'Enterprise software client' },
          department: { type: 'string', maxLength: 255, example: 'Engineering' },
          email: { type: 'string', format: 'email', maxLength: 255, example: 'billing@acme.example.com' }
        }
      },
      UpdateClientInput: {
        type: 'object',
        minProperties: 1,
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 255, example: 'Acme Corporation' },
          description: { type: 'string', maxLength: 1000, example: 'Updated client description' },
          department: { type: 'string', maxLength: 255, example: 'Platform' },
          email: { type: 'string', format: 'email', maxLength: 255, example: 'accounts@acme.example.com' }
        }
      },
      Client: {
        type: 'object',
        required: ['id', 'name', 'description', 'department', 'email', 'archived_at', 'created_at', 'updated_at'],
        properties: {
          id: { type: 'integer', example: 1 },
          name: { type: 'string', example: 'Acme Corp' },
          description: { type: 'string', nullable: true, example: 'Enterprise software client' },
          department: { type: 'string', nullable: true, example: 'Engineering' },
          email: { type: 'string', format: 'email', nullable: true, example: 'billing@acme.example.com' },
          archived_at: { type: 'string', format: 'date-time', nullable: true, example: null },
          created_at: { type: 'string', format: 'date-time', example: '2026-01-15 10:00:00' },
          updated_at: { type: 'string', format: 'date-time', example: '2026-01-15 10:00:00' }
        }
      },
      WorkEntryInput: {
        type: 'object',
        required: ['clientId', 'hours', 'date'],
        properties: {
          clientId: { type: 'integer', minimum: 1, example: 1 },
          hours: { type: 'number', exclusiveMinimum: 0, maximum: 24, example: 4.5 },
          description: { type: 'string', maxLength: 1000, example: 'Implemented OpenAPI specification and Swagger UI' },
          date: { type: 'string', format: 'date', example: '2026-01-15' }
        }
      },
      UpdateWorkEntryInput: {
        type: 'object',
        minProperties: 1,
        properties: {
          clientId: { type: 'integer', minimum: 1, example: 1 },
          hours: { type: 'number', exclusiveMinimum: 0, maximum: 24, example: 6.0 },
          description: { type: 'string', maxLength: 1000, example: 'Updated API documentation and parity tests' },
          date: { type: 'string', format: 'date', example: '2026-01-16' }
        }
      },
      DuplicateWorkEntryInput: {
        type: 'object',
        properties: {
          date: {
            type: 'string',
            format: 'date',
            description: 'Optional target calendar date (YYYY-MM-DD); defaults to server local today.',
            example: '2026-01-16'
          }
        }
      },
      WorkEntry: {
        type: 'object',
        required: ['id', 'client_id', 'hours', 'description', 'date', 'category', 'summary', 'created_at', 'updated_at', 'client_name'],
        properties: {
          id: { type: 'integer', example: 10 },
          client_id: { type: 'integer', example: 1 },
          hours: { type: 'number', example: 4.5 },
          description: { type: 'string', nullable: true, example: 'Implemented OpenAPI specification and Swagger UI' },
          date: { type: 'string', format: 'date', example: '2026-01-15' },
          category: { type: 'string', enum: WORK_ENTRY_CATEGORIES, nullable: true, example: 'development' },
          summary: { type: 'string', nullable: true, example: 'Added OpenAPI spec and Swagger UI.' },
          created_at: { type: 'string', format: 'date-time', example: '2026-01-15 14:00:00' },
          updated_at: { type: 'string', format: 'date-time', example: '2026-01-15 14:00:00' },
          client_name: { type: 'string', example: 'Acme Corp' }
        }
      },
      CategorizeResponse: {
        type: 'object',
        required: ['workEntry', 'category', 'summary', 'source', 'keptExisting'],
        properties: {
          workEntry: { $ref: '#/components/schemas/WorkEntry' },
          category: { type: 'string', enum: WORK_ENTRY_CATEGORIES, example: 'development' },
          summary: { type: 'string', nullable: true, example: 'Added OpenAPI spec and Swagger UI.' },
          source: { type: 'string', enum: ['llm', 'fallback'], example: 'llm' },
          keptExisting: { type: 'boolean', example: false }
        }
      },
      ProjectInput: {
        type: 'object',
        required: ['name', 'clientId', 'startDate'],
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 255, example: 'Website Redesign' },
          description: { type: 'string', maxLength: 1000, example: 'Refresh marketing pages and design system' },
          clientId: { type: 'integer', minimum: 1, example: 1 },
          startDate: { type: 'string', format: 'date', example: '2026-02-01' },
          status: { type: 'string', enum: PROJECT_STATUSES, default: 'active', example: 'active' }
        }
      },
      UpdateProjectInput: {
        type: 'object',
        minProperties: 1,
        properties: {
          name: { type: 'string', minLength: 1, maxLength: 255, example: 'Website Redesign Phase 2' },
          description: { type: 'string', maxLength: 1000, example: 'Accessibility and performance audit' },
          clientId: { type: 'integer', minimum: 1, example: 1 },
          startDate: { type: 'string', format: 'date', example: '2026-03-01' },
          status: { type: 'string', enum: PROJECT_STATUSES, example: 'completed' }
        }
      },
      Project: {
        type: 'object',
        required: ['id', 'name', 'description', 'client_id', 'start_date', 'status', 'created_at', 'updated_at', 'client_name'],
        properties: {
          id: { type: 'integer', example: 3 },
          name: { type: 'string', example: 'Website Redesign' },
          description: { type: 'string', nullable: true, example: 'Refresh marketing pages and design system' },
          client_id: { type: 'integer', example: 1 },
          start_date: { type: 'string', format: 'date', example: '2026-02-01' },
          status: { type: 'string', enum: PROJECT_STATUSES, example: 'active' },
          created_at: { type: 'string', format: 'date-time', example: '2026-01-15 10:00:00' },
          updated_at: { type: 'string', format: 'date-time', example: '2026-01-15 10:00:00' },
          client_name: { type: 'string', example: 'Acme Corp' }
        }
      },
      ClientReportEntry: {
        type: 'object',
        required: ['id', 'hours', 'description', 'date', 'created_at', 'updated_at'],
        properties: {
          id: { type: 'integer', example: 10 },
          hours: { type: 'number', example: 4.5 },
          description: { type: 'string', nullable: true, example: 'Implemented OpenAPI specification' },
          date: { type: 'string', format: 'date', example: '2026-01-15' },
          created_at: { type: 'string', format: 'date-time', example: '2026-01-15 14:00:00' },
          updated_at: { type: 'string', format: 'date-time', example: '2026-01-15 14:00:00' }
        }
      },
      ClientReport: {
        type: 'object',
        required: ['client', 'workEntries', 'totalHours', 'entryCount'],
        properties: {
          client: {
            type: 'object',
            required: ['id', 'name'],
            properties: {
              id: { type: 'integer', example: 1 },
              name: { type: 'string', example: 'Acme Corp' }
            }
          },
          workEntries: {
            type: 'array',
            items: { $ref: '#/components/schemas/ClientReportEntry' }
          },
          totalHours: { type: 'number', example: 12.5 },
          entryCount: { type: 'integer', example: 3 }
        }
      },
      PredictDurationResponse: {
        type: 'object',
        required: ['estimatedHours'],
        properties: {
          estimatedHours: {
            type: 'number',
            nullable: true,
            example: 3.75,
            description: 'Predicted duration in hours rounded to 2 decimal places, or null if the loaded model could not produce a finite estimate.'
          }
        }
      }
    },
    responses: {
      Unauthorized: errorResponse('Missing or malformed x-user-email header', {
        error: 'User email required in x-user-email header'
      }),
      ValidationError: errorResponse('Validation or parameter error', {
        error: 'Validation error',
        details: ['"name" is required']
      }),
      InternalError: errorResponse('Internal server error', {
        error: 'Internal server error'
      })
    }
  },
  paths: {
    '/health': {
      get: {
        tags: ['Health'],
        summary: 'Health check',
        security: [],
        responses: {
          200: {
            description: 'Service is healthy',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/HealthResponse' }
              }
            }
          }
        }
      }
    },
    '/api/auth/login': {
      post: {
        tags: ['Auth'],
        summary: 'Log in or auto-create a user by email',
        description: 'Returns 200 for an existing user and 201 when a new user is auto-created. Subject to a per-IP login rate limit (20 requests / 15 min by default).',
        security: [],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/LoginInput' }
            }
          }
        },
        responses: {
          200: {
            description: 'Existing user logged in',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['message', 'user'],
                  properties: {
                    message: { type: 'string', example: 'Login successful' },
                    user: { $ref: '#/components/schemas/User' }
                  }
                }
              }
            }
          },
          201: {
            description: 'New user auto-created and logged in',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['message', 'user'],
                  properties: {
                    message: { type: 'string', example: 'User created and logged in successfully' },
                    user: { $ref: '#/components/schemas/User' }
                  }
                }
              }
            }
          },
          400: { $ref: '#/components/responses/ValidationError' },
          429: errorResponse('Too many login attempts', {
            error: 'Too many login attempts, please try again later'
          }),
          500: { $ref: '#/components/responses/InternalError' }
        }
      }
    },
    '/api/auth/me': {
      get: {
        tags: ['Auth'],
        summary: 'Get current authenticated user',
        responses: {
          200: {
            description: 'Current user profile',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['user'],
                  properties: {
                    user: { $ref: '#/components/schemas/User' }
                  }
                }
              }
            }
          },
          401: { $ref: '#/components/responses/Unauthorized' },
          404: errorResponse('User not found', { error: 'User not found' }),
          500: { $ref: '#/components/responses/InternalError' }
        }
      }
    },
    '/api/clients': {
      get: {
        tags: ['Clients'],
        summary: 'List shared clients',
        parameters: [
          {
            name: 'includeArchived',
            in: 'query',
            required: false,
            schema: { type: 'boolean', default: false },
            description: 'Set to true to include archived clients.'
          }
        ],
        responses: {
          200: {
            description: 'List of shared clients',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['clients'],
                  properties: {
                    clients: {
                      type: 'array',
                      items: { $ref: '#/components/schemas/Client' }
                    }
                  }
                }
              }
            }
          },
          401: { $ref: '#/components/responses/Unauthorized' },
          500: { $ref: '#/components/responses/InternalError' }
        }
      },
      post: {
        tags: ['Clients'],
        summary: 'Create a shared client',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/ClientInput' }
            }
          }
        },
        responses: {
          201: {
            description: 'Client created',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['message', 'client'],
                  properties: {
                    message: { type: 'string', example: 'Client created successfully' },
                    client: { $ref: '#/components/schemas/Client' }
                  }
                }
              }
            }
          },
          400: { $ref: '#/components/responses/ValidationError' },
          401: { $ref: '#/components/responses/Unauthorized' },
          500: { $ref: '#/components/responses/InternalError' }
        }
      },
      delete: {
        tags: ['Clients'],
        summary: 'Archive all active shared clients',
        description: 'Soft-archives every active shared client without deleting historical work entries or projects.',
        responses: {
          200: {
            description: 'All active clients archived',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['message', 'archivedCount'],
                  properties: {
                    message: { type: 'string', example: 'All active clients archived successfully' },
                    archivedCount: { type: 'integer', example: 3 }
                  }
                }
              }
            }
          },
          401: { $ref: '#/components/responses/Unauthorized' },
          500: { $ref: '#/components/responses/InternalError' }
        }
      }
    },
    '/api/clients/{id}': {
      get: {
        tags: ['Clients'],
        summary: 'Get a client by ID',
        description: 'Returns the shared client, including archived clients for historical lookup.',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }
        ],
        responses: {
          200: {
            description: 'Client details',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['client'],
                  properties: {
                    client: { $ref: '#/components/schemas/Client' }
                  }
                }
              }
            }
          },
          400: errorResponse('Invalid client ID', { error: 'Invalid client ID' }),
          401: { $ref: '#/components/responses/Unauthorized' },
          404: errorResponse('Client not found', { error: 'Client not found' }),
          500: { $ref: '#/components/responses/InternalError' }
        }
      },
      put: {
        tags: ['Clients'],
        summary: 'Update a shared client',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/UpdateClientInput' }
            }
          }
        },
        responses: {
          200: {
            description: 'Client updated',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['message', 'client'],
                  properties: {
                    message: { type: 'string', example: 'Client updated successfully' },
                    client: { $ref: '#/components/schemas/Client' }
                  }
                }
              }
            }
          },
          400: { $ref: '#/components/responses/ValidationError' },
          401: { $ref: '#/components/responses/Unauthorized' },
          404: errorResponse('Client not found', { error: 'Client not found' }),
          500: { $ref: '#/components/responses/InternalError' }
        }
      },
      delete: {
        tags: ['Clients'],
        summary: 'Archive a shared client',
        description: 'Soft-archives a single client while preserving historical work entries and projects.',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }
        ],
        responses: {
          200: {
            description: 'Client archived',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['message', 'client'],
                  properties: {
                    message: { type: 'string', example: 'Client archived successfully' },
                    client: { $ref: '#/components/schemas/Client' }
                  }
                }
              }
            }
          },
          400: errorResponse('Invalid client ID', { error: 'Invalid client ID' }),
          401: { $ref: '#/components/responses/Unauthorized' },
          404: errorResponse('Client not found', { error: 'Client not found' }),
          500: { $ref: '#/components/responses/InternalError' }
        }
      }
    },
    '/api/clients/{id}/restore': {
      post: {
        tags: ['Clients'],
        summary: 'Restore an archived client',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }
        ],
        responses: {
          200: {
            description: 'Client restored',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['message', 'client'],
                  properties: {
                    message: { type: 'string', example: 'Client restored successfully' },
                    client: { $ref: '#/components/schemas/Client' }
                  }
                }
              }
            }
          },
          400: errorResponse('Invalid client ID', { error: 'Invalid client ID' }),
          401: { $ref: '#/components/responses/Unauthorized' },
          404: errorResponse('Client not found', { error: 'Client not found' }),
          500: { $ref: '#/components/responses/InternalError' }
        }
      }
    },
    '/api/work-entries': {
      get: {
        tags: ['Work Entries'],
        summary: 'List work entries for the authenticated user',
        parameters: [
          {
            name: 'clientId',
            in: 'query',
            required: false,
            schema: { type: 'integer', minimum: 1 },
            description: 'Optional client ID filter.'
          }
        ],
        responses: {
          200: {
            description: 'List of work entries',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['workEntries'],
                  properties: {
                    workEntries: {
                      type: 'array',
                      items: { $ref: '#/components/schemas/WorkEntry' }
                    }
                  }
                }
              }
            }
          },
          400: errorResponse('Invalid client ID', { error: 'Invalid client ID' }),
          401: { $ref: '#/components/responses/Unauthorized' },
          500: { $ref: '#/components/responses/InternalError' }
        }
      },
      post: {
        tags: ['Work Entries'],
        summary: 'Create a work entry',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/WorkEntryInput' }
            }
          }
        },
        responses: {
          201: {
            description: 'Work entry created',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['message', 'workEntry'],
                  properties: {
                    message: { type: 'string', example: 'Work entry created successfully' },
                    workEntry: { $ref: '#/components/schemas/WorkEntry' }
                  }
                }
              }
            }
          },
          400: { $ref: '#/components/responses/ValidationError' },
          401: { $ref: '#/components/responses/Unauthorized' },
          404: errorResponse('Referenced client does not exist', { error: 'Client not found' }),
          409: errorResponse('Referenced client is archived', { error: 'Client is archived' }),
          500: { $ref: '#/components/responses/InternalError' }
        }
      }
    },
    '/api/work-entries/{id}': {
      get: {
        tags: ['Work Entries'],
        summary: 'Get a work entry by ID',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }
        ],
        responses: {
          200: {
            description: 'Work entry details',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['workEntry'],
                  properties: {
                    workEntry: { $ref: '#/components/schemas/WorkEntry' }
                  }
                }
              }
            }
          },
          400: errorResponse('Invalid work entry ID', { error: 'Invalid work entry ID' }),
          401: { $ref: '#/components/responses/Unauthorized' },
          404: errorResponse('Work entry not found', { error: 'Work entry not found' }),
          500: { $ref: '#/components/responses/InternalError' }
        }
      },
      put: {
        tags: ['Work Entries'],
        summary: 'Update a work entry',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/UpdateWorkEntryInput' }
            }
          }
        },
        responses: {
          200: {
            description: 'Work entry updated',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['message', 'workEntry'],
                  properties: {
                    message: { type: 'string', example: 'Work entry updated successfully' },
                    workEntry: { $ref: '#/components/schemas/WorkEntry' }
                  }
                }
              }
            }
          },
          400: { $ref: '#/components/responses/ValidationError' },
          401: { $ref: '#/components/responses/Unauthorized' },
          404: errorResponse('Work entry or referenced client not found', { error: 'Work entry not found' }),
          409: errorResponse('Target client is archived', { error: 'Client is archived' }),
          500: { $ref: '#/components/responses/InternalError' }
        }
      },
      delete: {
        tags: ['Work Entries'],
        summary: 'Delete a work entry',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }
        ],
        responses: {
          200: {
            description: 'Work entry deleted',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['message'],
                  properties: {
                    message: { type: 'string', example: 'Work entry deleted successfully' }
                  }
                }
              }
            }
          },
          400: errorResponse('Invalid work entry ID', { error: 'Invalid work entry ID' }),
          401: { $ref: '#/components/responses/Unauthorized' },
          404: errorResponse('Work entry not found', { error: 'Work entry not found' }),
          500: { $ref: '#/components/responses/InternalError' }
        }
      }
    },
    '/api/work-entries/{id}/duplicate': {
      post: {
        tags: ['Work Entries'],
        summary: 'Duplicate a work entry',
        description: 'Creates a copy of an existing work entry on today\'s local date or an explicitly provided calendar date.',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }
        ],
        requestBody: {
          required: false,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/DuplicateWorkEntryInput' }
            }
          }
        },
        responses: {
          201: {
            description: 'Work entry duplicated',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['message', 'workEntry'],
                  properties: {
                    message: { type: 'string', example: 'Work entry duplicated successfully' },
                    workEntry: { $ref: '#/components/schemas/WorkEntry' }
                  }
                }
              }
            }
          },
          400: { $ref: '#/components/responses/ValidationError' },
          401: { $ref: '#/components/responses/Unauthorized' },
          404: errorResponse('Work entry or client not found', { error: 'Work entry not found' }),
          409: errorResponse('Client is archived', { error: 'Client is archived' }),
          500: { $ref: '#/components/responses/InternalError' }
        }
      }
    },
    '/api/work-entries/{id}/categorize': {
      post: {
        tags: ['Work Entries'],
        summary: 'Categorize and summarize a work entry with an LLM',
        description: 'Assigns a category and one-sentence summary via the configured LLM (or fallback when unavailable). Rate limited to 10 requests per minute per user.',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }
        ],
        responses: {
          200: {
            description: 'Work entry categorized',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/CategorizeResponse' }
              }
            }
          },
          400: errorResponse('Invalid work entry ID', { error: 'Invalid work entry ID' }),
          401: { $ref: '#/components/responses/Unauthorized' },
          404: errorResponse('Work entry not found', { error: 'Work entry not found' }),
          409: errorResponse('Work entry was edited during categorization', {
            error: 'Work entry was edited during categorization; please categorize it again'
          }),
          429: errorResponse('Per-user categorization rate limit exceeded (10 requests/minute)', {
            error: 'Too many categorization requests: limit is 10 per minute, please try again shortly'
          }),
          500: { $ref: '#/components/responses/InternalError' }
        }
      }
    },
    '/api/projects': {
      get: {
        tags: ['Projects'],
        summary: 'List projects for the authenticated user',
        parameters: [
          {
            name: 'clientId',
            in: 'query',
            required: false,
            schema: { type: 'integer', minimum: 1 },
            description: 'Optional client ID filter.'
          },
          {
            name: 'status',
            in: 'query',
            required: false,
            schema: { type: 'string', enum: PROJECT_STATUSES },
            description: 'Optional project status filter.'
          }
        ],
        responses: {
          200: {
            description: 'List of projects',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['projects'],
                  properties: {
                    projects: {
                      type: 'array',
                      items: { $ref: '#/components/schemas/Project' }
                    }
                  }
                }
              }
            }
          },
          400: { $ref: '#/components/responses/ValidationError' },
          401: { $ref: '#/components/responses/Unauthorized' },
          500: { $ref: '#/components/responses/InternalError' }
        }
      },
      post: {
        tags: ['Projects'],
        summary: 'Create a project',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/ProjectInput' }
            }
          }
        },
        responses: {
          201: {
            description: 'Project created',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['message', 'project'],
                  properties: {
                    message: { type: 'string', example: 'Project created successfully' },
                    project: { $ref: '#/components/schemas/Project' }
                  }
                }
              }
            }
          },
          400: { $ref: '#/components/responses/ValidationError' },
          401: { $ref: '#/components/responses/Unauthorized' },
          404: errorResponse('Referenced client does not exist', { error: 'Client not found' }),
          409: errorResponse('Referenced client is archived', { error: 'Client is archived' }),
          500: { $ref: '#/components/responses/InternalError' }
        }
      }
    },
    '/api/projects/{id}': {
      get: {
        tags: ['Projects'],
        summary: 'Get a project by ID',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }
        ],
        responses: {
          200: {
            description: 'Project details',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['project'],
                  properties: {
                    project: { $ref: '#/components/schemas/Project' }
                  }
                }
              }
            }
          },
          400: errorResponse('Invalid project ID', { error: 'Invalid project ID' }),
          401: { $ref: '#/components/responses/Unauthorized' },
          404: errorResponse('Project not found', { error: 'Project not found' }),
          500: { $ref: '#/components/responses/InternalError' }
        }
      },
      put: {
        tags: ['Projects'],
        summary: 'Update a project',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/UpdateProjectInput' }
            }
          }
        },
        responses: {
          200: {
            description: 'Project updated',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['message', 'project'],
                  properties: {
                    message: { type: 'string', example: 'Project updated successfully' },
                    project: { $ref: '#/components/schemas/Project' }
                  }
                }
              }
            }
          },
          400: { $ref: '#/components/responses/ValidationError' },
          401: { $ref: '#/components/responses/Unauthorized' },
          404: errorResponse('Project or referenced client not found', { error: 'Project not found' }),
          409: errorResponse('Target client is archived', { error: 'Client is archived' }),
          500: { $ref: '#/components/responses/InternalError' }
        }
      },
      delete: {
        tags: ['Projects'],
        summary: 'Delete a project',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }
        ],
        responses: {
          200: {
            description: 'Project deleted',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['message'],
                  properties: {
                    message: { type: 'string', example: 'Project deleted successfully' }
                  }
                }
              }
            }
          },
          400: errorResponse('Invalid project ID', { error: 'Invalid project ID' }),
          401: { $ref: '#/components/responses/Unauthorized' },
          404: errorResponse('Project not found', { error: 'Project not found' }),
          500: { $ref: '#/components/responses/InternalError' }
        }
      }
    },
    '/api/reports/client/{clientId}': {
      get: {
        tags: ['Reports'],
        summary: 'Get hourly report for a client',
        parameters: [
          { name: 'clientId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }
        ],
        responses: {
          200: {
            description: 'Client hourly report for the authenticated user',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/ClientReport' }
              }
            }
          },
          400: errorResponse('Invalid client ID', { error: 'Invalid client ID' }),
          401: { $ref: '#/components/responses/Unauthorized' },
          404: errorResponse('Client not found', { error: 'Client not found' }),
          500: { $ref: '#/components/responses/InternalError' }
        }
      }
    },
    '/api/reports/export/csv/{clientId}': {
      get: {
        tags: ['Reports'],
        summary: 'Export client report as CSV',
        parameters: [
          { name: 'clientId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }
        ],
        responses: {
          200: {
            description: 'CSV attachment containing the user\'s work entries for the client',
            content: {
              'text/csv': {
                schema: { type: 'string' },
                example: 'Date,Hours,Description,Created At\n2026-01-15,4.5,Implemented OpenAPI spec,2026-01-15 14:00:00\n'
              }
            }
          },
          400: errorResponse('Invalid client ID', { error: 'Invalid client ID' }),
          401: { $ref: '#/components/responses/Unauthorized' },
          404: errorResponse('Client not found', { error: 'Client not found' }),
          500: { $ref: '#/components/responses/InternalError' }
        }
      }
    },
    '/api/reports/export/pdf/{clientId}': {
      get: {
        tags: ['Reports'],
        summary: 'Export client report as PDF',
        parameters: [
          { name: 'clientId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }
        ],
        responses: {
          200: {
            description: 'PDF attachment containing the user\'s work entries for the client',
            content: {
              'application/pdf': {
                schema: { type: 'string', format: 'binary' }
              }
            }
          },
          400: errorResponse('Invalid client ID', { error: 'Invalid client ID' }),
          401: { $ref: '#/components/responses/Unauthorized' },
          404: errorResponse('Client not found', { error: 'Client not found' }),
          500: { $ref: '#/components/responses/InternalError' }
        }
      }
    },
    '/api/predict-duration': {
      get: {
        tags: ['Predictions'],
        summary: 'Predict work entry duration in hours',
        description: 'Uses the loaded ML regression model to estimate billable hours. Returns 200 with estimatedHours: null if the model is loaded but cannot produce a finite prediction, and 503 only if no model artifact is loaded.',
        parameters: [
          {
            name: 'clientId',
            in: 'query',
            required: true,
            schema: { type: 'integer', minimum: 1 },
            description: 'Client ID for the planned work entry.'
          },
          {
            name: 'category',
            in: 'query',
            required: false,
            schema: { type: 'string', maxLength: 100 },
            description: 'Optional work entry category.'
          },
          {
            name: 'description',
            in: 'query',
            required: false,
            schema: { type: 'string', maxLength: 1000 },
            description: 'Optional work entry description.'
          },
          {
            name: 'summary',
            in: 'query',
            required: false,
            schema: { type: 'string', maxLength: 500 },
            description: 'Optional work entry summary.'
          },
          {
            name: 'date',
            in: 'query',
            required: false,
            schema: { type: 'string', format: 'date' },
            description: 'Optional calendar date (YYYY-MM-DD); defaults to today (UTC).'
          }
        ],
        responses: {
          200: {
            description: 'Predicted duration in hours (or null when prediction is unavailable)',
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/PredictDurationResponse' }
              }
            }
          },
          400: { $ref: '#/components/responses/ValidationError' },
          401: { $ref: '#/components/responses/Unauthorized' },
          503: errorResponse('ML model artifact is not loaded', { error: 'Model not available' }),
          500: { $ref: '#/components/responses/InternalError' }
        }
      }
    }
  }
};

module.exports = openapiSpec;
