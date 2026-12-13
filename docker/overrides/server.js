const { startTracing } = require('./tracing');

startTracing();

const express = require('express');
const cors = require('cors');
const path = require('path');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

const authRoutes = require('./routes/auth');
const clientRoutes = require('./routes/clients');
const workEntryRoutes = require('./routes/workEntries');
const reportRoutes = require('./routes/reports');

const { initializeDatabase } = require('./database/init');
const { errorHandler } = require('./middleware/errorHandler');
const { correlationId, restoreRequestContext, CORRELATION_ID_HEADER } = require('./middleware/correlationId');
const { requestLogger } = require('./middleware/requestLogger');
const { httpMetrics, metricsHandler, METRICS_PATH } = require('./middleware/metrics');
const { recordRouteBase } = require('./middleware/routeBase');
const logger = require('./observability/logger');

const app = express();
const PORT = process.env.PORT || 3001;

// Observability: correlation IDs, structured request logs, Prometheus metrics
app.use(correlationId);
app.use(requestLogger);
app.use(httpMetrics);
app.get(METRICS_PATH, metricsHandler);

// Security middleware with CSP configured for React SPA
// Note: HSTS and upgrade-insecure-requests disabled since we serve HTTP without SSL
app.use(helmet({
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
  crossOriginResourcePolicy: { policy: "cross-origin" },
  crossOriginOpenerPolicy: { policy: "unsafe-none" },
  strictTransportSecurity: false,
}));

// CORS configuration - in production, same origin so allow all
app.use(cors({
  origin: process.env.NODE_ENV === 'production' ? true : (process.env.FRONTEND_URL || 'http://localhost:5173'),
  credentials: true,
  exposedHeaders: [CORRELATION_ID_HEADER]
}));

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100 // limit each IP to 100 requests per windowMs
});
app.use(limiter);

// Body parsing
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(restoreRequestContext);

// Health check
app.get('/health', (req, res) => {
  res.status(200).json({ status: 'OK', timestamp: new Date().toISOString() });
});

// API Routes
app.use('/api/auth', recordRouteBase, authRoutes);
app.use('/api/clients', recordRouteBase, clientRoutes);
app.use('/api/work-entries', recordRouteBase, workEntryRoutes);
app.use('/api/reports', recordRouteBase, reportRoutes);

// Error handling for API routes
app.use('/api', errorHandler);

// Serve static files in production
if (process.env.NODE_ENV === 'production') {
  const publicPath = path.join(__dirname, '..', 'public');
  app.use(express.static(publicPath));
  
  // Handle React routing - serve index.html for all non-API routes
  app.get('*', (req, res) => {
    res.sendFile(path.join(publicPath, 'index.html'));
  });
} else {
  // 404 handler for development
  app.use('*', (req, res) => {
    res.status(404).json({ error: 'Route not found' });
  });
}

// Initialize database and start server
async function startServer() {
  try {
    await initializeDatabase();
    app.listen(PORT, '0.0.0.0', () => {
      logger.info('Server started', {
        port: Number(PORT),
        environment: process.env.NODE_ENV || 'development',
        healthCheck: `http://localhost:${PORT}/health`,
        metrics: `http://localhost:${PORT}${METRICS_PATH}`
      });
    });
  } catch (error) {
    logger.error('Failed to start server:', error);
    process.exit(1);
  }
}

startServer();

module.exports = app;
