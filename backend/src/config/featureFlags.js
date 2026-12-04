const fs = require('fs');
const { config } = require('./index');
const { logger } = require('../utils/logger');

const TRUE_VALUES = new Set(['true', '1', 'on', 'yes']);
const FALSE_VALUES = new Set(['false', '0', 'off', 'no']);

let cachedFlags = null;

// darkMode -> FEATURE_DARK_MODE
function toEnvName(flagName) {
  return `FEATURE_${flagName.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase()}`;
}

function parseBoolean(raw) {
  const normalized = String(raw).trim().toLowerCase();
  if (TRUE_VALUES.has(normalized)) {
    return true;
  }
  if (FALSE_VALUES.has(normalized)) {
    return false;
  }
  return undefined;
}

function readFlagDefaults(file) {
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`Cannot load feature flags from ${file}: ${error.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Feature flags file ${file} must contain a JSON object`);
  }

  const defaults = {};
  Object.entries(parsed).forEach(([name, value]) => {
    if (typeof value === 'boolean') {
      defaults[name] = value;
    } else {
      logger.warn(`Ignoring feature flag "${name}" in ${file}: value must be true or false`);
    }
  });
  return defaults;
}

function loadFeatureFlags({ file = config.featureFlagsFile, env = process.env } = {}) {
  const flags = {};
  Object.entries(readFlagDefaults(file)).forEach(([name, defaultValue]) => {
    const envName = toEnvName(name);
    const raw = env[envName];
    if (raw === undefined || raw === '') {
      flags[name] = defaultValue;
      return;
    }
    const override = parseBoolean(raw);
    if (override === undefined) {
      logger.warn(`Ignoring ${envName}="${raw}": expected true or false`);
      flags[name] = defaultValue;
    } else {
      flags[name] = override;
    }
  });
  return Object.freeze(flags);
}

function getFeatureFlags() {
  if (!cachedFlags) {
    cachedFlags = loadFeatureFlags();
  }
  return cachedFlags;
}

function isFeatureEnabled(name) {
  return getFeatureFlags()[name] === true;
}

module.exports = {
  loadFeatureFlags,
  getFeatureFlags,
  isFeatureEnabled,
  toEnvName,
};
