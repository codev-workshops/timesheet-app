const path = require('path');
const { createApp } = require('./app');
const { initializeDatabase } = require('./database/init');

const PORT = process.env.PORT || 3001;

// CORS: in production the frontend is served same-origin, so no cross-origin access unless FRONTEND_URL is set
const corsOrigin = process.env.FRONTEND_URL
  || (process.env.NODE_ENV === 'production' ? false : 'http://localhost:5173');

// Security middleware with CSP configured for React SPA
// Note: HSTS and upgrade-insecure-requests disabled since we serve HTTP without SSL
const app = createApp({
  helmetOptions: {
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
    crossOriginOpenerPolicy: { policy: 'unsafe-none' },
    strictTransportSecurity: false,
  },
  corsOrigin,
  staticDir: process.env.NODE_ENV === 'production'
    ? path.join(__dirname, '..', 'public')
    : undefined,
});

// Initialize database and start server
async function startServer() {
  try {
    await initializeDatabase();
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`Server running on port ${PORT}`);
      console.log(`Health check: http://localhost:${PORT}/health`);
      console.log(`Environment: ${process.env.NODE_ENV || 'development'}`);
    });
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
}

void startServer();

module.exports = app;
