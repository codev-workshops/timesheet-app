require('dotenv').config();
const { createApp } = require('./app');
const { initializeDatabase } = require('./database/init');

const app = createApp();
const PORT = process.env.PORT || 3001;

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

void startServer();

module.exports = app;
