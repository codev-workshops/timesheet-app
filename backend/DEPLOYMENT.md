# Production Deployment Guide

## Important Security & Data Considerations

### Data Persistence
- By default (`DATABASE_PATH=:memory:`), SQLite runs in memory and data is lost on restart.
- Set `DATABASE_PATH=/app/data/timesheet.db` with a persistent volume (Docker volume or Kubernetes RWO PVC) to persist data across restarts.
- SQLite is single-writer: run a single replica (`replicas: 1`). Horizontal scaling requires migrating to an external database such as PostgreSQL.

### Authentication Security
- Email-only authentication assumes a trusted network environment.
- `JWT_SECRET` is required when `NODE_ENV=production` — the server fails fast on startup if it is missing.
- Consider integrating with company SSO for production use.

## Environment Variable Reference

### Backend

| Variable | Default | Required in Prod | Description |
|----------|---------|------------------|-------------|
| `PORT` | `3001` | No | HTTP listen port (binds to `0.0.0.0`) |
| `NODE_ENV` | `development` | No | Runtime environment (`development`, `production`, `test`) |
| `FRONTEND_URL` | `http://localhost:5173` (dev), same-origin (prod) | No | Allowed CORS origin |
| `DATABASE_PATH` | `:memory:` | No | SQLite database path (`:memory:` or file path like `/app/data/timesheet.db`) |
| `JWT_SECRET` | dev fallback | **Yes** | Secret key for JWT signing |
| `JWT_EXPIRES_IN` | `24h` | No | JWT token expiration |
| `RATE_LIMIT_WINDOW_MS` | `900000` | No | Rate-limit window in milliseconds |
| `RATE_LIMIT_MAX` | `100` | No | Max requests per IP per window |
| `BODY_LIMIT` | `10mb` | No | Max JSON body size |
| `LOG_LEVEL` | `info` | No | HTTP log verbosity (`info`, `debug`, `silent`) |

### Frontend

| Variable | Default | Description |
|----------|---------|-------------|
| `VITE_API_URL` | `""` (same-origin) / `http://localhost:3001` (Vite dev proxy) | Backend API URL |
| `VITE_API_TIMEOUT` | `10000` | API request timeout in milliseconds |

## Health & Readiness Endpoints

- `GET /health` — Liveness probe (`200 OK` while the process is responsive).
- `GET /ready` — Readiness probe (`200 OK` when SQLite is initialized, `503 Service Unavailable` otherwise).
- Both endpoints are registered before rate limiting so container/orchestrator health checks are never throttled.
- Graceful shutdown handles `SIGTERM` and `SIGINT`, closing the HTTP server and SQLite connection via `closeDatabase()` before exiting.

## Deployment Options

### Option 1: Docker

Build the unified all-in-one image (frontend static build + Express API + SQLite) from the repository root:

```bash
docker build -f docker/Dockerfile -t timesheet-app:latest .
docker run -d \
  --name timesheet-app \
  -p 3001:3001 \
  -e JWT_SECRET="$(openssl rand -base64 32)" \
  -v timesheet-data:/app/data \
  timesheet-app:latest
```

### Option 2: Docker Compose (Local Production-Like Stack)

From the repository root:

```bash
JWT_SECRET="$(openssl rand -base64 32)" docker compose up --build
```

Data persists in the `timesheet-data` named volume mounted at `/app/data`.

### Option 3: Kubernetes (Kustomize)

Manifests are in `k8s/` (`namespace.yaml`, `configmap.yaml`, `secret.yaml`, `pvc.yaml`, `deployment.yaml`, `service.yaml`, `ingress.yaml`, `kustomization.yaml`).

1. Validate manifests:
```bash
kubectl apply -k k8s/ --dry-run=client
```

2. Deploy to the cluster:
```bash
kubectl apply -k k8s/
```

3. Populate the real `JWT_SECRET` (never commit real secrets to `k8s/secret.yaml` — use Sealed Secrets, External Secrets Operator, or `kubectl`):
```bash
kubectl create secret generic timesheet-secrets \
  -n timesheet \
  --from-literal=JWT_SECRET="$(openssl rand -base64 32)" \
  --dry-run=client -o yaml | kubectl apply -f -
```

4. Restart deployment if it started before the real secret was applied, and check status:
```bash
kubectl -n timesheet rollout restart deployment/timesheet-app
kubectl -n timesheet rollout status deployment/timesheet-app
```

## Security Hardening

1. Terminate TLS at your Ingress controller or load balancer.
2. Rotate `JWT_SECRET` via your secret manager.
3. Tune `RATE_LIMIT_WINDOW_MS` and `RATE_LIMIT_MAX` for your traffic profile.
4. Back up the SQLite database file (`/app/data/timesheet.db`) regularly.
