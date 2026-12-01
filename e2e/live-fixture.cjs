const { createHmac } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { mkdirSync, renameSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const tenants = ['alice.smith@example.com', 'bob.garcia@example.com', 'carol.brown@example.com'];
const version = 'cod10-01f21ac1f5b4';
const digest = '42d873f72d734b0c4744fde4e76ba7da4ed8c4c05043172d42fb3c1dfaf63480';
const backend = 'http://127.0.0.1:3001';
const control = join(__dirname, '.cod20');
const cookieName = 'cod20_fixture';
const date = '2024-02-29';
const canaries = ['Dorian Examplecanary', 'qe-privacy-marker@example.invalid', '202-555-0148', 'https://privacy-marker.example.invalid/path'];

function privateText(value) {
  const markers = [...canaries, process.env.ML_SERVICE_JWT_SECRET, process.env.TIMESHEET_ML_PSEUDONYM_KEY, process.env.COD20_FIXTURE_KEY];
  return markers.some(marker => marker && value.includes(marker)) ||
    /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/.test(value);
}

function credential(email) {
  const key = process.env.COD20_FIXTURE_KEY;
  if (!tenants.includes(email) || !key || key.length < 32) {
    throw new Error('Synthetic QE requires an ephemeral fixture key and an allowlisted identity');
  }
  return createHmac('sha256', key).update(email).digest('hex');
}

function headers(email) {
  return { 'x-user-email': email, cookie: `${cookieName}=${credential(email)}` };
}

function mode(value) {
  mkdirSync(control, { recursive: true });
  writeFileSync(join(control, 'pending'), value);
  renameSync(join(control, 'pending'), join(control, 'mode'));
}

function compose(...args) {
  return execFileSync('docker', [
    'compose', '-p', 'timesheet-cod20', '-f', '../ml/serving/compose.yml', '-f', 'live-compose.yml', ...args,
  ], { cwd: __dirname, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024 });
}

if (require.main === module) {
  try {
    switch (process.argv[2]) {
      case 'up':
        mode('normal');
        credential(tenants[0]);
        compose('up', '--build', '--wait');
        console.log('COD-20 synthetic Compose harness ready');
        break;
      case 'down':
        compose('down');
        break;
      default:
        throw new Error('Use up or down');
    }
  } catch {
    console.error('COD-20 harness command failed; check fixture environment and Compose service health');
    process.exitCode = 1;
  }
}

module.exports = { backend, canaries, compose, cookieName, credential, date, digest, headers, mode, privateText, tenants, version };
