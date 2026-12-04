const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadFeatureFlags, toEnvName } = require('../../config/featureFlags');
const { logger } = require('../../utils/logger');

describe('feature flags', () => {
  let tmpDir;
  let warnSpy;

  const writeFlags = (content) => {
    const file = path.join(tmpDir, 'flags.json');
    fs.writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
    return file;
  };

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flags-'));
    warnSpy = jest.spyOn(logger, 'warn').mockImplementation();
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    warnSpy.mockRestore();
  });

  test('ships darkMode off by default', () => {
    expect(loadFeatureFlags({ env: {} })).toEqual({ darkMode: false });
  });

  test.each([
    ['darkMode', 'FEATURE_DARK_MODE'],
    ['reports', 'FEATURE_REPORTS'],
    ['csvExportV2', 'FEATURE_CSV_EXPORT_V2'],
  ])('maps %s to %s', (flag, envName) => {
    expect(toEnvName(flag)).toBe(envName);
  });

  test('reads defaults from the JSON file', () => {
    const file = writeFlags({ darkMode: true, betaReports: false });

    expect(loadFeatureFlags({ file, env: {} })).toEqual({ darkMode: true, betaReports: false });
  });

  test.each(['true', 'TRUE', '1', 'on', 'yes'])('env value %s turns a flag on', (value) => {
    const file = writeFlags({ darkMode: false });

    expect(loadFeatureFlags({ file, env: { FEATURE_DARK_MODE: value } }).darkMode).toBe(true);
  });

  test.each(['false', '0', 'off', 'no'])('env value %s turns a flag off', (value) => {
    const file = writeFlags({ darkMode: true });

    expect(loadFeatureFlags({ file, env: { FEATURE_DARK_MODE: value } }).darkMode).toBe(false);
  });

  test('keeps the file default and warns on an invalid env value', () => {
    const file = writeFlags({ darkMode: true });

    expect(loadFeatureFlags({ file, env: { FEATURE_DARK_MODE: 'maybe' } }).darkMode).toBe(true);
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('FEATURE_DARK_MODE="maybe"'));
  });

  test('ignores an empty env value', () => {
    const file = writeFlags({ darkMode: true });

    expect(loadFeatureFlags({ file, env: { FEATURE_DARK_MODE: '' } }).darkMode).toBe(true);
  });

  test('ignores env variables for flags missing from the file', () => {
    const file = writeFlags({ darkMode: false });

    expect(loadFeatureFlags({ file, env: { FEATURE_UNKNOWN: 'true' } })).toEqual({ darkMode: false });
  });

  test('skips non-boolean values in the file with a warning', () => {
    const file = writeFlags({ darkMode: 'yes', reports: true });

    expect(loadFeatureFlags({ file, env: {} })).toEqual({ reports: true });
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('"darkMode"'));
  });

  test('throws when the file is missing', () => {
    expect(() => loadFeatureFlags({ file: path.join(tmpDir, 'missing.json'), env: {} }))
      .toThrow(/Cannot load feature flags/);
  });

  test('throws when the file is not valid JSON', () => {
    const file = writeFlags('{ darkMode: ');

    expect(() => loadFeatureFlags({ file, env: {} })).toThrow(/Cannot load feature flags/);
  });

  test('throws when the file does not hold an object', () => {
    const file = writeFlags([true]);

    expect(() => loadFeatureFlags({ file, env: {} })).toThrow(/must contain a JSON object/);
  });

  test('returns a frozen object', () => {
    expect(Object.isFrozen(loadFeatureFlags({ env: {} }))).toBe(true);
  });
});

describe('getFeatureFlags / isFeatureEnabled', () => {
  const originalEnv = process.env.FEATURE_DARK_MODE;

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env.FEATURE_DARK_MODE;
    } else {
      process.env.FEATURE_DARK_MODE = originalEnv;
    }
    jest.resetModules();
  });

  test('loads flags once from the configured file and process.env', () => {
    process.env.FEATURE_DARK_MODE = 'true';
    jest.resetModules();
    const { getFeatureFlags, isFeatureEnabled } = require('../../config/featureFlags');

    expect(getFeatureFlags()).toEqual({ darkMode: true });
    expect(isFeatureEnabled('darkMode')).toBe(true);
    expect(isFeatureEnabled('unknown')).toBe(false);

    process.env.FEATURE_DARK_MODE = 'false';
    expect(isFeatureEnabled('darkMode')).toBe(true);
  });
});
