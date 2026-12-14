# Time Tracking Backend API

A Node.js/Express backend API for employee time tracking application with SQLite in-memory database.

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
- `POST /api/work-entries/:id/categorize` - Categorize and summarize a work entry using an OpenAI-compatible LLM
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

2. Copy environment variables:
```bash
cp .env.example .env
```

3. Start the development server:
```bash
npm run dev
```

4. For production:
```bash
npm start
```

## Authentication

The API uses simple email-based authentication. Include the user's email in the `x-user-email` header for all authenticated requests.

Example:
```
x-user-email: user@company.com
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
- `category` (TEXT)
- `summary` (TEXT)
- `date` (DATE)
- `created_at` (DATETIME)
- `updated_at` (DATETIME)

## LLM Categorization

Work entries with a non-empty description can be categorized and summarized via an OpenAI-compatible chat completions API (`POST {LLM_BASE_URL}/chat/completions`).

### Environment Variables
- `LLM_API_KEY` - API key for the OpenAI-compatible provider (required for live LLM calls)
- `LLM_BASE_URL` - Base URL for the API (default: `https://api.openai.com/v1`)
- `LLM_MODEL` - Model identifier (default: `gpt-4o-mini`)

### Endpoint
- `POST /api/work-entries/:id/categorize`
  - Requires `x-user-email` authentication header and a non-empty `description` on the work entry (returns `400` if empty, `404` if not found).
  - Persists `category` and `summary` on `work_entries` and returns `{ "workEntry": { ... } }`.

### Categories
The model is prompted to return strict JSON `{ "category", "summary" }` using one of the fixed categories:
- `development`
- `meeting`
- `review`
- `admin`
- `support`
- `other`

Unknown categories returned by the model are coerced to `other`.

### Rate Limiting
- Limited to **10 requests per minute per user** (keyed by `x-user-email`).
- Exceeding the limit returns HTTP `429` with `{ "error": "Too many categorization requests. Please try again in a minute." }`.

### Fallback Behavior
If `LLM_API_KEY` is unset, or if the LLM request fails, times out (10 seconds), or returns unparseable JSON, the service logs the failure and falls back to `{ "category": "other", "summary": "<original description>" }` (truncated to 200 characters) instead of failing the request.

## Development

- `npm run dev` - Start development server with nodemon
- `npm test` - Run tests (when implemented)
- `npm start` - Start production server

## Health Check

The API includes a health check endpoint at `/health` that returns server status and timestamp.
