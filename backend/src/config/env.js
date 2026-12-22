// Positive integer from the environment, or the fallback when unset/invalid.
// Number() (not parseInt) so values like "1e6" are not truncated to 1.
function envPositiveInt(name, fallback) {
  const raw = process.env[name];
  const parsed = raw === undefined || raw.trim() === '' ? Number.NaN : Number(raw);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

module.exports = { envPositiveInt };
