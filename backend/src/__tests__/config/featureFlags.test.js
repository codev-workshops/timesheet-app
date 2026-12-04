const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadFeatureFlags, isEnabled, envKeyToFlagName, parseBoolean } = require('../../config/featureFlags');

describe('feature flags', () => {
  let tmpDir;
  let flagsFile;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flags-'));
    flagsFile = path.join(tmpDir, 'flags.json');
    fs.writeFileSync(flagsFile, JSON.stringify({ darkMode: false, betaReports: true, label: 'x' }));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  test('reads boolean flags from the JSON file', () => {
    expect(loadFeatureFlags({ filePath: flagsFile, env: {} })).toEqual({
      darkMode: false,
      betaReports: true,
    });
  });

  test('environment variables override the file and add new flags', () => {
    const flags = loadFeatureFlags({
      filePath: flagsFile,
      env: { FEATURE_DARK_MODE: 'true', FEATURE_BETA_REPORTS: 'off', FEATURE_NEW_THING: '1', PORT: '1' },
    });
    expect(flags).toEqual({ darkMode: true, betaReports: false, newThing: true });
  });

  test('ignores unparseable environment values', () => {
    const flags = loadFeatureFlags({ filePath: flagsFile, env: { FEATURE_DARK_MODE: 'maybe' } });
    expect(flags.darkMode).toBe(false);
  });

  test('missing file yields only environment flags', () => {
    const flags = loadFeatureFlags({
      filePath: path.join(tmpDir, 'missing.json'),
      env: { FEATURE_DARK_MODE: 'yes' },
    });
    expect(flags).toEqual({ darkMode: true });
  });

  test('rejects a file that is not a JSON object', () => {
    fs.writeFileSync(flagsFile, '[true]');
    expect(() => loadFeatureFlags({ filePath: flagsFile, env: {} })).toThrow(/must contain a JSON object/);
  });

  test('isEnabled is false for unknown flags', () => {
    expect(isEnabled('betaReports', { filePath: flagsFile, env: {} })).toBe(true);
    expect(isEnabled('unknown', { filePath: flagsFile, env: {} })).toBe(false);
  });

  test('helpers', () => {
    expect(envKeyToFlagName('FEATURE_DARK_MODE')).toBe('darkMode');
    expect(parseBoolean(' TRUE ')).toBe(true);
    expect(parseBoolean('no')).toBe(false);
    expect(parseBoolean('')).toBeUndefined();
  });

  test('ships dark mode disabled by default', () => {
    expect(loadFeatureFlags({ env: {} })).toEqual({ darkMode: false });
  });
});
