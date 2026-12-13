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
- `date` (DATE)
- `created_at` (DATETIME)
- `updated_at` (DATETIME)

## Development

- `npm run dev` - Start development server with nodemon
- `npm test` - Run tests (when implemented)
- `npm start` - Start production server

## Health Check

The API includes a health check endpoint at `/health` that returns server status and timestamp.

## Observability

### Structured logging
Logs are written to stdout as JSON by Winston (`src/observability/logger.js`). Every request gets a correlation ID: an incoming `x-correlation-id` (or `x-request-id`) header is reused when it matches `[A-Za-z0-9._:-]{1,128}`, otherwise a UUID is generated. The ID is returned in the `x-correlation-id` response header and added to every log line written while handling the request, together with the OpenTelemetry `traceId`/`spanId`. Each request also produces one `HTTP request completed` entry with method, route, status code and duration.

```json
{"level":"info","message":"HTTP request completed","correlationId":"9f1c...","traceId":"c6ba...","spanId":"c62a...","method":"POST","route":"/api/clients","statusCode":201,"durationMs":9.6,"service":"timesheet-backend","timestamp":"..."}
```

Set the level with `LOG_LEVEL` (`error`, `warn`, `info`, `debug`).

### Prometheus metrics
`GET /metrics` exposes Prometheus metrics via `prom-client`. It is mounted before the rate limiter and is not itself counted. Set `METRICS_AUTH_TOKEN` to require `Authorization: Bearer <token>`.

| Metric | Type | Labels |
| --- | --- | --- |
| `http_requests_total` | counter | `method`, `route`, `status_code` |
| `http_request_duration_seconds` | histogram | `method`, `route`, `status_code` |
| `http_request_errors_total` | counter (5xx only) | `method`, `route`, `status_code` |

Default Node.js process metrics (CPU, memory, event loop lag, GC) are included. `route` is the Express route template (e.g. `/api/clients/:id`), or `unmatched` for 404s. Example queries:

```promql
sum(rate(http_requests_total[5m]))                                   # request rate
sum(rate(http_request_errors_total[5m])) / sum(rate(http_requests_total[5m]))  # error rate
histogram_quantile(0.95, sum by (le, route) (rate(http_request_duration_seconds_bucket[5m])))  # p95 latency
```

### OpenTelemetry tracing
`src/tracing.js` starts the OpenTelemetry Node SDK with HTTP and Express auto-instrumentation before Express loads. Configure it with the standard `OTEL_*` variables:

- `OTEL_EXPORTER_OTLP_ENDPOINT=http://collector:4318` exports spans over OTLP/HTTP. Without an exporter or endpoint, spans are still created (so logs carry trace IDs) but not exported.
- `OTEL_TRACES_EXPORTER=console` prints spans to stdout for debugging.
- `OTEL_SERVICE_NAME` (default `timesheet-backend`), `OTEL_SDK_DISABLED=true` to turn tracing off.

`/health` and `/metrics` are not traced.
