const fs = require('fs');
const config = require('./index');

const ENV_PREFIX = 'FEATURE_';

// FEATURE_DARK_MODE -> darkMode
function envKeyToFlagName(key) {
  return key
    .slice(ENV_PREFIX.length)
    .toLowerCase()
    .replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
}

function parseBoolean(raw) {
  const normalized = String(raw).trim().toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(normalized)) return true;
  if (['false', '0', 'no', 'off'].includes(normalized)) return false;
  return undefined;
}

function readFlagsFile(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return {};
  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Feature flags file ${filePath} must contain a JSON object`);
  }
  return Object.fromEntries(
    Object.entries(parsed).filter(([, value]) => typeof value === 'boolean')
  );
}

// JSON file defaults, overridden by FEATURE_<NAME>=true|false environment variables.
function loadFeatureFlags({ filePath = config.featureFlagsFile, env = process.env } = {}) {
  const flags = readFlagsFile(filePath);
  for (const [key, raw] of Object.entries(env)) {
    if (!key.startsWith(ENV_PREFIX) || key.length === ENV_PREFIX.length) continue;
    const value = parseBoolean(raw);
    if (value !== undefined) flags[envKeyToFlagName(key)] = value;
  }
  return flags;
}

function isEnabled(name, options) {
  return loadFeatureFlags(options)[name] === true;
}

module.exports = { loadFeatureFlags, isEnabled, envKeyToFlagName, parseBoolean };
