const { createApp } = require('../backend/src/server');
const { initializeDatabase } = require('../backend/src/database/init');

const syntheticUsers = new Set([
  'cod15-success@example.com', 'cod15-unavailable@example.com',
  'cod16-values@example.com', 'cod16-empty@example.com', 'cod16-loading@example.com', 'cod16-unavailable@example.com',
]);

function syntheticIdentity(req, res, next) {
  const email = req.get('x-user-email');
  if (!syntheticUsers.has(email)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  req.userEmail = email;
  next();
}

initializeDatabase().then(() => {
  createApp({
    verifiedPredictionIdentity: syntheticIdentity,
    predictionsHandler: (_req, res) => res.status(503).json({ error: 'Unavailable' }),
  }).listen(Number(process.env.PORT || 3001), 'localhost');
}).catch(() => {
  console.error('Failed to start synthetic test backend');
  process.exitCode = 1;
});
