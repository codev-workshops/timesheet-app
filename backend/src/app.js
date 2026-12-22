const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');
const swaggerUi = require('swagger-ui-express');

const authRoutes = require('./routes/auth');
const clientRoutes = require('./routes/clients');
const workEntryRoutes = require('./routes/workEntries');
const reportRoutes = require('./routes/reports');
const projectRoutes = require('./routes/projects');
const predictDurationRoutes = require('./routes/predictDuration');
const openapiSpec = require('./openapi');

const { errorHandler } = require('./middleware/errorHandler');
const { envPositiveInt } = require('./config/env');

function createApp(options = {}) {
  const {
    helmetOptions,
    corsOrigin = process.env.FRONTEND_URL || 'http://localhost:5173',
    staticDir
  } = options;

  const app = express();

  // Interactive API documentation: mounted before helmet (default CSP blocks Swagger UI inline
  // scripts) and before the global rate limiter (exempt docs assets from the 100/15min budget).
  app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(openapiSpec));

  // Security middleware
  app.use(helmetOptions ? helmet(helmetOptions) : helmet());
  app.use(cors({
    origin: corsOrigin,
    credentials: true
  }));

  // Rate limiting (limits are overridable for load testing, see load-tests/README.md)
  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: envPositiveInt('RATE_LIMIT_MAX', 100) // requests per IP per windowMs
  });
  app.use(limiter);

  // Stricter limit on login: the endpoint auto-creates accounts (see SECURITY.md)
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: envPositiveInt('LOGIN_RATE_LIMIT_MAX', 20),
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many login attempts, please try again later' }
  });
  app.use('/api/auth/login', loginLimiter);

  // Logging
  app.use(morgan('combined'));

  // Body parsing
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));

  // Health check
  app.get('/health', (req, res) => {
    res.status(200).json({ status: 'OK', timestamp: new Date().toISOString() });
  });

  // API routes
  app.use('/api/auth', authRoutes);
  app.use('/api/clients', clientRoutes);
  app.use('/api/work-entries', workEntryRoutes);
  app.use('/api/reports', reportRoutes);
  app.use('/api/projects', projectRoutes);
  app.use('/api/predict-duration', predictDurationRoutes);

  // Optional static file serving + React SPA fallback (used in Docker production image)
  if (staticDir) {
    app.use(express.static(staticDir));
    app.get('*', (req, res, next) => {
      if (req.path === '/api' || req.path.startsWith('/api/')) {
        return next();
      }
      res.sendFile(path.join(staticDir, 'index.html'));
    });
  }

  // Error handling
  app.use(errorHandler);

  // 404 handler
  app.use('*', (req, res) => {
    res.status(404).json({ error: 'Route not found' });
  });

  return app;
}

module.exports = {
  createApp
};
