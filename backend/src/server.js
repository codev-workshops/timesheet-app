const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');

const authRoutes = require('./routes/auth');
const clientRoutes = require('./routes/clients');
const workEntryRoutes = require('./routes/workEntries');
const reportRoutes = require('./routes/reports');
const { createPredictionsHandler, createPredictionAccuracyRouter } = require('./routes/predictions');

const { initializeDatabase } = require('./database/init');
const { errorHandler } = require('./middleware/errorHandler');
const { accessLogFormat } = require('./middleware/requestLogging');

const PORT = process.env.PORT || 3001;

function createApp(options = {}) {
  const app = express();

  // Security middleware
  app.use(helmet());
  app.use(cors({
    origin: process.env.FRONTEND_URL || 'http://localhost:5173',
    credentials: true
  }));

  // Dedicated ML prediction proxy: mounted before global limiter, morgan, and 10mb body parsers
  const predictionsHandler = options.predictionsHandler || createPredictionsHandler(options.predictions);
  app.all('/api/predictions/duration', predictionsHandler);

  // Rate limiting
  const limiter = rateLimit({
    windowMs: options.globalRateLimitWindowMs || 15 * 60 * 1000, // 15 minutes
    max: options.globalRateLimitMax || 100 // limit each IP to 100 requests per windowMs
  });
  app.use(limiter);

  // Logging
  app.use(options.morganMiddleware || morgan(accessLogFormat));

  // Body parsing
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true }));

  // Health check
  app.get('/health', (req, res) => {
    res.status(200).json({ status: 'OK', timestamp: new Date().toISOString() });
  });

  // Routes
  app.use('/api/auth', authRoutes);
  app.use('/api/clients', clientRoutes);
  app.use('/api/work-entries', options.verifiedPredictionIdentity
    ? workEntryRoutes.createWorkEntryRouter(options.verifiedPredictionIdentity)
    : workEntryRoutes);
  app.use('/api/reports', reportRoutes);
  app.use('/api/predictions', createPredictionAccuracyRouter(options.verifiedPredictionIdentity));

  // Error handling
  app.use(options.errorHandler || errorHandler);

  // 404 handler
  app.use('*', (req, res) => {
    res.status(404).json({ error: 'Route not found' });
  });

  return app;
}

const app = createApp();

// Initialize database and start server
async function startServer() {
  try {
    await initializeDatabase();
    app.listen(PORT, () => {
      console.log(`Server running on port ${PORT}`);
      console.log(`Health check: http://localhost:${PORT}/health`);
    });
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
}

if (require.main === module) {
  startServer();
}

app.createApp = createApp;
module.exports = app;
