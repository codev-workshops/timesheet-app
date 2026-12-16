# Production Deployment Guide

## ⚠️ Important Security & Data Considerations

### Data Persistence Warning
**This application uses SQLite in-memory database as specified in requirements.** 
- All data will be lost when the server restarts
- Not suitable for production use without modification
- For production, consider switching to file-based SQLite or a proper database

### Authentication Security
- Email-only authentication assumes trusted network environment
- No password protection - anyone with a valid company email can access
- Consider integrating with company SSO for production use
- JWT tokens expire after 24 hours

## Environment Configuration

Configuration is loaded by `src/config/index.js` based on `NODE_ENV` (`development`, `staging`, or `production`; defaults to `development`). At startup it loads `backend/.env.<NODE_ENV>` first, falling back to `backend/.env`. Shell-provided environment variables always take precedence.

In `staging` and `production`, the server fails fast on startup if any of these required variables are missing:
- `JWT_SECRET`
- `DATABASE_URL`
- `SENDGRID_API_KEY`

1. **Generate a strong JWT secret:**
```bash
openssl rand -base64 32
```

2. **Local development (only):**
```bash
cp .env.example .env
```
Templates for staging and production are provided in `.env.staging.example` and `.env.production.example`. Never commit real `.env*` files.

### Injecting Secrets at Runtime (Staging & Production)

The Docker image (`docker/Dockerfile`) sets `ENV NODE_ENV=production` and intentionally contains **no secrets**. Always inject secrets at runtime, and set `NODE_ENV=staging` for staging deployments:

- **`docker run -e` (Production):**
```bash
docker run -d -p 3001:3001 \
  -e NODE_ENV=production \
  -e FRONTEND_URL=https://timesheet.example.com \
  -e JWT_SECRET="$JWT_SECRET" \
  -e DATABASE_URL="$DATABASE_URL" \
  -e SENDGRID_API_KEY="$SENDGRID_API_KEY" \
  timesheet-app:latest
```

- **`docker run -e` (Staging — override `NODE_ENV=staging`):**
```bash
docker run -d -p 3001:3001 \
  -e NODE_ENV=staging \
  -e FRONTEND_URL=https://staging.timesheet.example.com \
  -e JWT_SECRET="$STAGING_JWT_SECRET" \
  -e DATABASE_URL="$STAGING_DATABASE_URL" \
  -e SENDGRID_API_KEY="$STAGING_SENDGRID_API_KEY" \
  timesheet-app:latest
```

- **Docker Compose (`env_file`):**
```yaml
services:
  timesheet-app:
    image: timesheet-app:latest
    environment:
      NODE_ENV: staging # or production
    env_file:
      - /etc/timesheet-app/secrets.env # stored outside the repo on the host
```

- **AWS Secrets Manager (ECS / EKS):**
  Store `JWT_SECRET`, `DATABASE_URL`, and `SENDGRID_API_KEY` as environment-scoped secrets (e.g., `timesheet-app/staging/*` and `timesheet-app/production/*`) and inject them via ECS task definition `secrets` (`valueFrom: arn:aws:secretsmanager:...`) or the External Secrets Operator on Kubernetes, while setting `NODE_ENV=staging` or `NODE_ENV=production` in the container environment.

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
FROM node:18-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci --only=production

COPY src/ ./src/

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

- Application logs go to console
- Consider using Winston or similar for structured logging
- Set up log rotation for production
- Monitor server health via `/health` endpoint

## Scaling Considerations

- In-memory database cannot be scaled horizontally
- Consider load balancer for multiple frontend instances
- Database persistence required for horizontal scaling

## Backup Strategy

**Not applicable for in-memory database** - data is ephemeral.
For production with persistent storage, implement regular database backups.
