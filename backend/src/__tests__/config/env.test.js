const { envPositiveInt } = require('../../config/env');

describe('config/env envPositiveInt', () => {
  const NAME = 'TEST_ENV_POSITIVE_INT';

  afterEach(() => {
    delete process.env[NAME];
  });

  it('returns the fallback when the variable is unset or blank', () => {
    expect(envPositiveInt(NAME, 100)).toBe(100);
    process.env[NAME] = '  ';
    expect(envPositiveInt(NAME, 100)).toBe(100);
  });

  it.each([
    ['1000000', 1000000],
    ['1e6', 1000000],
    [' 250 ', 250],
  ])('parses %p as %p', (raw, expected) => {
    process.env[NAME] = raw;
    expect(envPositiveInt(NAME, 100)).toBe(expected);
  });

  it.each(['0', '-5', '1.5', 'abc', '10abc', 'Infinity', '1e400'])(
    'returns the fallback for invalid value %p',
    (raw) => {
      process.env[NAME] = raw;
      expect(envPositiveInt(NAME, 20)).toBe(20);
    }
  );
});
