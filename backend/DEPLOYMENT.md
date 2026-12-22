# Production Deployment Guide

## ⚠️ Important Security & Data Considerations

### Database
Provision a PostgreSQL database and supply its connection URL through
`DATABASE_URL`. Migrations run on startup by default. To apply them separately,
run `npm run migrate` before starting the app with `MIGRATE_ON_START=false`.

### Authentication Security
Production requires OIDC, an explicit CORS allowlist, and a shared Redis
instance for rate limiting. See the root README for Kubernetes and OIDC setup.
JWT tokens expire after 24 hours.

## Environment Configuration

1. **Copy environment variables:**
```bash
cp .env.example .env
```

2. **Set strong JWT secret:**
```bash
# Generate a secure random secret (32+ characters recommended)
JWT_SECRET=$(openssl rand -base64 32)
```

3. **Update .env file:**
```bash
NODE_ENV=production
PORT=3001
CORS_ORIGINS=https://your-frontend-domain.com
JWT_SECRET=your-generated-secret-key-here
DATABASE_URL=postgres://user:password@database.example.com:5432/timesheet
REDIS_URL=rediss://redis.example.com:6379
AUTH_MODE=oidc
OIDC_ISSUER_URL=https://identity.example.com
OIDC_CLIENT_ID=timesheet
OIDC_CLIENT_SECRET=your-oidc-client-secret
OIDC_REDIRECT_URI=https://your-frontend-domain.com/api/auth/oidc/callback
```

## Production Deployment Steps

### Option 1: Simple PM2 Deployment
```bash
# Install PM2 globally
npm install -g pm2

# Install dependencies
npm install --production

# Start with PM2
pm2 start src/server.js --name "time-tracker-api"

# Save PM2 configuration
pm2 save
pm2 startup
```

### Option 2: Docker Deployment
```dockerfile
FROM node:22-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci --only=production

COPY src/ ./src/
COPY migrations/ ./migrations/

EXPOSE 3001

CMD ["node", "src/server.js"]
```

### Option 3: Systemd Service
Create `/etc/systemd/system/time-tracker.service`:
```ini
[Unit]
Description=Time Tracker API
After=network.target

[Service]
Type=simple
User=nodejs
WorkingDirectory=/path/to/app
ExecStart=/usr/bin/node src/server.js
Restart=always
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
```

## Security Hardening

1. **Use HTTPS in production**
2. **Set up proper CORS for your domain**
3. **Consider rate limiting adjustments**
4. **Monitor for unusual authentication patterns**
5. **Regular security updates for dependencies**

## Monitoring & Logging

- Collect Pino JSON logs from stdout. Set `LOG_LEVEL` to adjust verbosity.
- Use `/healthz` for liveness and `/readyz` for readiness. The legacy `/health` endpoint aliases liveness.
- Scrape Prometheus metrics at `/metrics` and restrict access at the network or proxy layer.

## Scaling Considerations

- API instances can share one PostgreSQL database; size connection capacity for all replicas
- Consider load balancer for multiple frontend instances

## Backup Strategy

Set up regular PostgreSQL backups and test restores before deploying.
