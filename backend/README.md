# Time Tracking Backend API

A Node.js/Express backend API for employee time tracking backed by PostgreSQL.

## Features

- **User Authentication**: Simple email-based authentication
- **Client Management**: CRUD operations for clients
- **Work Entry Management**: Track hourly work for different clients
- **Reporting**: Generate and export reports in CSV/PDF formats
- **Data Validation**: Input validation using Joi
- **Security**: Rate limiting, CORS, and security headers

## API Endpoints

### Authentication
- `POST /api/auth/login` - User login with email
- `GET /api/auth/me` - Get current user info

### Clients
- `GET /api/clients` - Get all clients for authenticated user
- `POST /api/clients` - Create new client
- `GET /api/clients/:id` - Get specific client
- `PUT /api/clients/:id` - Update client
- `DELETE /api/clients/:id` - Delete client

### Work Entries
- `GET /api/work-entries` - Get all work entries (with optional client filter)
- `POST /api/work-entries` - Create new work entry
- `GET /api/work-entries/:id` - Get specific work entry
- `PUT /api/work-entries/:id` - Update work entry
- `DELETE /api/work-entries/:id` - Delete work entry

### Reports
- `GET /api/reports/client/:clientId` - Get hourly report for specific client
- `GET /api/reports/export/csv/:clientId` - Export client report as CSV
- `GET /api/reports/export/pdf/:clientId` - Export client report as PDF

## Installation

1. Install dependencies:
```bash
npm install
```

2. Copy the environment template, set `JWT_SECRET` to a private value, and set
   `DATABASE_URL` to a PostgreSQL connection URL in `.env`:
```bash
cp .env.example .env
openssl rand -hex 32
```

3. Start the development server:
```bash
npm run dev
```

4. For production:
```bash
npm start
```

The server applies migrations at startup. For a separate migration step, run
`npm run migrate` and start the server with `MIGRATE_ON_START=false`.

## Authentication

Production requires OIDC with PKCE. Start sign-in at `GET /api/auth/oidc/start`;
the callback verifies the ID token and the frontend exchanges the protected
session cookie for an app JWT. Only `AUTH_MODE=dev` accepts an email at
`POST /api/auth/login`. App tokens expire after 24 hours.

Example:
```
Authorization: Bearer <token>
```

## Database Schema

### Users
- `email` (TEXT, PRIMARY KEY)
- `created_at` (DATETIME)

### Clients
- `id` (INTEGER, PRIMARY KEY)
- `name` (TEXT, NOT NULL)
- `description` (TEXT)
- `user_email` (TEXT, FOREIGN KEY)
- `created_at` (DATETIME)
- `updated_at` (DATETIME)

### Work Entries
- `id` (INTEGER, PRIMARY KEY)
- `client_id` (INTEGER, FOREIGN KEY)
- `user_email` (TEXT, FOREIGN KEY)
- `hours` (DECIMAL)
- `description` (TEXT)
- `date` (DATE)
- `created_at` (DATETIME)
- `updated_at` (DATETIME)

## Development

- `npm run dev` - Start development server with nodemon
- `npm test` - Run tests (when implemented)
- `npm start` - Start production server

## Observability

- `GET /healthz` returns liveness without checking the database; `GET /health` is an alias.
- `GET /readyz` returns 503 if PostgreSQL or configured Redis is unavailable or shutdown is draining connections.
- `GET /metrics` exposes Prometheus metrics.
- `LOG_LEVEL` controls Pino logging (default: `info`). Logs are pretty-printed only in development.
