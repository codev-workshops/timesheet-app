const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');
const normalServer = require('../src/server');

const REPO_ROOT = path.resolve(__dirname, '../..');
const ML_DIR = path.join(REPO_ROOT, 'ml');
const MODEL_DIR = path.join(ML_DIR, 'models', 'cod10-01f21ac1f5b4');
const CONTRACT_DIR = path.join(ML_DIR, 'serving', 'contract');
const BUNDLE_SHA256 = '42d873f72d734b0c4744fde4e76ba7da4ed8c4c05043172d42fb3c1dfaf63480';

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
    server.on('error', reject);
  });
}

async function waitForHealth(baseUrl, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/health`);
      if (res.status === 200) {
        return await res.json();
      }
    } catch {
      // Service still starting
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Timed out waiting for ml-serving /health');
}

async function main() {
  const metadata = JSON.parse(fs.readFileSync(path.join(MODEL_DIR, 'metadata.json'), 'utf8'));
  const contractReq = JSON.parse(
    fs.readFileSync(path.join(CONTRACT_DIR, 'predict_request.example.json'), 'utf8')
  );

  const pythonBin = process.env.ML_SERVING_PYTHON || path.join(ML_DIR, '.venv-serving', 'bin', 'python');
  if (!fs.existsSync(pythonBin)) {
    throw new Error(`Python venv not found at ${pythonBin}. Set up ml/.venv-serving first.`);
  }

  const mlPort = await getFreePort();
  const mlOrigin = `http://127.0.0.1:${mlPort}`;
  const ephemeralJwtSecret = crypto.randomBytes(32).toString('hex');

  const mlProc = spawn(
    pythonBin,
    ['-m', 'uvicorn', 'timesheet_serving.app:create_app', '--factory', '--host', '127.0.0.1', '--port', String(mlPort)],
    {
      cwd: ML_DIR,
      env: {
        ...process.env,
        PYTHONPATH: `${ML_DIR}:${path.join(ML_DIR, 'serving')}`,
        ML_SERVICE_JWT_SECRET: ephemeralJwtSecret,
        TIMESHEET_ML_PSEUDONYM_KEY: 'timesheet-ml-synthetic-dev-key',
        ML_MODEL_ROOT: MODEL_DIR,
        ML_MODEL_DIR: '',
        ML_MODEL_SHA256: BUNDLE_SHA256
      },
      stdio: ['ignore', 'pipe', 'pipe']
    }
  );

  let expressServer = null;
  try {
    const health = await waitForHealth(mlOrigin);
    assert.strictEqual(health.status, 'ok');
    assert.strictEqual(health.model_version, metadata.version);

    let activeCaller = 'alice.smith@example.com';
    const syntheticDb = {
      get: (_sql, params, cb) => {
        const [clientId, userEmail] = params;
        if (userEmail === 'alice.smith@example.com' && clientId === contractReq.client_id) {
          cb(null, { id: clientId });
          return;
        }
        cb(null, undefined);
      }
    };

    const app = normalServer.createApp({
      morganMiddleware: (_req, _res, next) => next(),
      predictions: {
        env: {
          ML_PREDICTIONS_ENABLED: 'true',
          ML_PREDICTIONS_SYNTHETIC_ALLOWLIST:
            'alice.smith@example.com,bob.garcia@example.com,absent.synthetic@example.com',
          ML_SERVICE_URL: mlOrigin,
          ML_SERVICE_JWT_SECRET: ephemeralJwtSecret,
          ML_SERVICE_TIMEOUT_MS: '1500'
        },
        getDb: () => syntheticDb,
        logger: () => {},
        identityVerifier: (req) => {
          req.userEmail = activeCaller;
        }
      }
    });

    expressServer = await new Promise((resolve) => {
      const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
    });
    const expressPort = expressServer.address().port;
    const predictUrl = `http://127.0.0.1:${expressPort}/api/predictions/duration`;

    const browserBody = {
      description: contractReq.description,
      clientId: contractReq.client_id,
      date: contractReq.date
    };

    // Repeat identical explicit-date request twice for Alice and compare all six fields
    activeCaller = 'alice.smith@example.com';
    const res1 = await fetch(predictUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(browserBody)
    });
    assert.strictEqual(res1.status, 200);
    const body1 = await res1.json();

    const res2 = await fetch(predictUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(browserBody)
    });
    assert.strictEqual(res2.status, 200);
    const body2 = await res2.json();

    assert.deepStrictEqual(body1, body2);
    assert.deepStrictEqual(Object.keys(body1).sort(), [
      'confidence',
      'intervalLevel',
      'lowerHours',
      'modelVersion',
      'predictedHours',
      'upperHours'
    ]);
    assert.strictEqual(body1.modelVersion, metadata.version);
    assert.strictEqual(body1.intervalLevel, 0.9);
    assert.strictEqual(body1.confidence, null);
    assert.ok(body1.lowerHours <= body1.predictedHours && body1.predictedHours <= body1.upperHours);

    // Bob (another synthetic tenant in the bundle, without clientId)
    activeCaller = 'bob.garcia@example.com';
    const resBob = await fetch(predictUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ description: contractReq.description, date: contractReq.date })
    });
    assert.strictEqual(resBob.status, 200);
    const bodyBob = await resBob.json();
    assert.strictEqual(bodyBob.modelVersion, metadata.version);

    // Verified allowlisted synthetic identity absent from the bundle -> public 503
    activeCaller = 'absent.synthetic@example.com';
    const resAbsent = await fetch(predictUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ description: contractReq.description, date: contractReq.date })
    });
    assert.strictEqual(resAbsent.status, 503);
    const bodyAbsent = await resAbsent.json();
    assert.deepStrictEqual(bodyAbsent, { error: 'Prediction unavailable' });

    console.log(
      JSON.stringify({
        smoke: 'QE11_PASS',
        modelVersion: metadata.version,
        artifactSha256: metadata.artifact_sha256,
        bundleSha256: BUNDLE_SHA256,
        repeatableSixFields: true,
        absentTenantStatus: resAbsent.status
      })
    );
  } finally {
    if (expressServer) {
      await new Promise((resolve) => expressServer.close(resolve));
    }
    mlProc.kill('SIGTERM');
    await new Promise((resolve) => mlProc.once('exit', resolve));
  }
}

main().catch((err) => {
  console.error('QE11 smoke failed:', err.message);
  process.exit(1);
});
