const express = require('express');
const cors = require('cors');
const path = require('node:path');
const helmet = require('helmet');
const pinoHttp = require('pino-http');
const { config } = require('./config');
const { logger } = require('./logger');

const authRoutes = require('./routes/auth');
const clientRoutes = require('./routes/clients');
const workEntryRoutes = require('./routes/workEntries');
const reportRoutes = require('./routes/reports');

const { initializeDatabase, closeDatabase } = require('./database/init');
const { isDatabaseReady } = require('./database/readiness');
const { errorHandler } = require('./middleware/errorHandler');
const { trackRequestDuration, serveMetrics } = require('./middleware/metrics');
const { limiter, isRateLimitReady, closeRateLimit } = require('./middleware/rateLimit');

const app = express();
app.set('trust proxy', config.trustProxy || false);
let draining = false;

app.use(trackRequestDuration);
app.use(pinoHttp({
  logger,
  serializers: {
    req(req) {
      const { query, ...safe } = req;
      return { ...safe, url: req.url.split('?')[0] };
    }
  },
  customLogLevel(req, res, err) {
    if (err || res.statusCode >= 500) return 'error';
    if (res.statusCode >= 400) return 'warn';
    return 'info';
  }
}));

// Security middleware
app.use(helmet({
  strictTransportSecurity: config.nodeEnv === 'production'
    ? { maxAge: 31536000, includeSubDomains: true }
    : false,
  ...(config.serveStatic && {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com"],
        imgSrc: ["'self'", "data:", "blob:"],
        connectSrc: ["'self'"],
      },
      useDefaults: false,
    },
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    crossOriginOpenerPolicy: { policy: 'unsafe-none' }
  })
}));
app.use(cors({
  origin: config.corsOrigin,
  credentials: true
}));

function liveness(req, res) {
  res.status(200).json({ status: 'OK', timestamp: new Date().toISOString() });
}

app.get('/healthz', liveness);
app.get('/health', liveness);

app.get('/readyz', async (req, res) => {
  if (!draining) {
    const ready = await Promise.all([isDatabaseReady(), isRateLimitReady()]);
    if (ready.every(Boolean) && !draining) return res.status(200).json({ status: 'OK' });
  }
  res.status(503).json({ status: 'unavailable' });
});

app.get('/metrics', serveMetrics);

// Rate limiting
app.use(limiter);

// Body parsing
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Routes
for (const [prefix, router] of [
  ['/api/auth', authRoutes],
  ['/api/clients', clientRoutes],
  ['/api/work-entries', workEntryRoutes],
  ['/api/reports', reportRoutes]
]) {
  app.use(prefix, (req, res, next) => {
    res.locals.metricsPrefix = prefix;
    next();
  }, router);
}

if (config.serveStatic) {
  app.use(express.static(config.staticDir));
  app.get(/^(?!\/api(?:\/|$))/, (req, res, next) => {
    res.sendFile(path.join(config.staticDir, 'index.html'), (error) => {
      if (error) next(error);
    });
  });
}

// Error handling
app.use(errorHandler);

// 404 handler
app.use('*', (req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

async function startServer() {
  await initializeDatabase();
  draining = false;
  const server = app.listen(config.port, '0.0.0.0', () => {
    logger.info({ port: config.port }, 'Server running');
  });

  const shutdown = () => {
    if (draining) return;
    draining = true;

    server.close(async (error) => {
      try {
        closeRateLimit();
        await closeDatabase();
        if (error) throw error;
      } catch (shutdownError) {
        logger.error({ err: shutdownError }, 'Failed to shut down server');
        process.exitCode = 1;
      }
    });
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  return server;
}

if (require.main === module) {
  startServer().catch((error) => {
    closeRateLimit();
    logger.error({ err: error }, 'Failed to start server');
    process.exitCode = 1;
  });
}

module.exports = { app, startServer };
