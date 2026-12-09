const VALID_LEVELS = new Set(['debug', 'info', 'warn', 'error']);

function logAudit(level, action, details = {}) {
  const resolvedLevel = VALID_LEVELS.has(level) ? level : 'info';
  const entry = {
    timestamp: new Date().toISOString(),
    level: resolvedLevel,
    action,
    ...details
  };
  console[resolvedLevel](`[AUDIT] ${JSON.stringify(entry)}`);
}

module.exports = {
  logAudit
};
