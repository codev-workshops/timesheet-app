const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { cpus, release, totalmem, type } = require('node:os');
const { join } = require('node:path');
const { performance } = require('node:perf_hooks');
const { backend, date, digest, headers, mode, tenants, version } = require('./live-fixture.cjs');

const WARMUP = 50;
const MEASURED = 1000;
const LIMIT_MS = 300;
const words = 'review inventory verify report plan sprint test migration document pipeline deploy meeting repair design update '.split(' ');

function sha256(content) {
  return createHash('sha256').update(content).digest();
}

function verifyBundle() {
  const root = join(__dirname, '../ml/models', version);
  const files = ['model.joblib', 'metadata.json'].map(name => sha256(readFileSync(join(root, name))));
  const actual = sha256(Buffer.concat([Buffer.from('timesheet-ml-bundle-v1\0'), ...files])).toString('hex');
  if (actual !== digest) throw new Error('Pinned bundle digest mismatch');
  return actual;
}

function description(index) {
  const target = 20 + (index * 137) % 981;
  const start = index % words.length;
  const corpus = [...words.slice(start), ...words.slice(0, start)].join(' ');
  return corpus.repeat(Math.ceil(target / corpus.length)).slice(0, target - 1) + 'x';
}

async function post(path, email, body) {
  return fetch(`${backend}${path}`, {
    method: 'POST',
    headers: { ...headers(email), 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5_000),
  });
}

async function seedClients() {
  const clients = [];
  for (const email of tenants) {
    const response = await post('/api/clients', email, { name: 'Synthetic latency client' });
    if (response.status !== 201) throw new Error(`Fixture client creation failed: HTTP ${response.status}`);
    clients.push((await response.json()).client.id);
  }
  return clients;
}

async function predict(index, clients, tenant = index % tenants.length) {
  const body = { description: description(index), date };
  if (index % 2 === 0) body.clientId = clients[tenant];
  const start = performance.now();
  try {
    const response = await post('/api/predictions/duration', tenants[tenant], body);
    const data = await response.json();
    return {
      ms: performance.now() - start,
      status: response.status,
      pinned: data.modelVersion === version,
      retryAfter: response.headers.get('retry-after'),
    };
  } catch {
    return { ms: performance.now() - start, status: 0, pinned: false };
  }
}

async function checkDefaults(clients) {
  for (const [scenario, limit, singleTenant] of [['default-user', 60, true], ['default-ip', 120, false]]) {
    mode(scenario);
    for (let index = 0; index <= limit; index++) {
      const result = await predict(index, clients, singleTenant ? 0 : index % tenants.length);
      const last = index === limit;
      if (last ? result.status !== 429 || !/^[1-9]\d*$/.test(result.retryAfter) : result.status !== 200 || !result.pinned) {
        throw new Error(`Rate limit check failed: ${scenario}, request ${index + 1}, HTTP ${result.status}`);
      }
    }
  }
  return { user429At: 61, ip429At: 121, windowMs: 60000 };
}

async function samples(count, concurrency, start, clients) {
  const result = new Array(count);
  let assigned = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    for (;;) {
      const index = assigned++;
      if (index >= count) break;
      result[index] = await predict(start + index, clients);
    }
  }));
  return result;
}

function summarize(measured, warmup, concurrency) {
  const sorted = measured.map(sample => sample.ms).sort((a, b) => a - b);
  const percentile = fraction => Number(sorted[Math.ceil(sorted.length * fraction) - 1].toFixed(3));
  const errors = measured.filter(sample => sample.status !== 200 || !sample.pinned).length;
  const warmupErrors = warmup.filter(sample => sample.status !== 200 || !sample.pinned).length;
  return {
    concurrency, warmup: warmup.length, count: measured.length, errors, warmupErrors,
    p50Ms: percentile(0.5), p95Ms: percentile(0.95), p99Ms: percentile(0.99), maxMs: percentile(1),
  };
}

async function main() {
  const [flag, previousPath, ...extra] = process.argv.slice(2);
  if (extra.length || (flag && (flag !== '--compare' || !previousPath))) throw new Error('Use --compare <first-run.json>');
  const previous = previousPath ? JSON.parse(readFileSync(previousPath, 'utf8')) : null;
  const runner = { cpu: cpus()[0].model.trim(), logicalCpus: cpus().length, ramGiB: +(totalmem() / 2 ** 30).toFixed(2), os: `${type()} ${release()}`, node: process.version };
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', cwd: __dirname }).trim();
  const output = { commit, bundle: version, bundleSha256: verifyBundle(), runner, settings: {
    proxyIp: 100000, proxyUser: 100000, proxyWindowMs: 60000,
    proxyTimeoutMs: 1500, servicePerTenant: 100000, serviceWorkers: 10, blasThreads: 1,
  }, rateLimits: null, runs: [] };
  try {
    const clients = await seedClients();
    output.rateLimits = await checkDefaults(clients);
    mode('load');
    for (const concurrency of [1, 10]) {
      const warmup = await samples(WARMUP, concurrency, 0, clients);
      const measured = await samples(MEASURED, concurrency, WARMUP, clients);
      output.runs.push(summarize(measured, warmup, concurrency));
    }
  } finally {
    mode('normal');
  }
  if (previous) {
    if (previous.commit !== output.commit || previous.bundleSha256 !== output.bundleSha256 ||
        JSON.stringify(previous.runner) !== JSON.stringify(output.runner) ||
        JSON.stringify(previous.settings) !== JSON.stringify(output.settings)) {
      throw new Error('Comparison requires the same implementation, runner, settings and bundle');
    }
    output.stability = output.runs.map(run => {
      const old = previous.runs.find(item => item.concurrency === run.concurrency);
      if (!old?.p95Ms || old.errors || old.warmupErrors || old.p95Ms >= LIMIT_MS) {
        throw new Error('Comparison requires a successful first run');
      }
      const relativeChange = Math.abs(run.p95Ms - old.p95Ms) / old.p95Ms;
      return { concurrency: run.concurrency, percentChange: +(relativeChange * 100).toFixed(2), stable: relativeChange <= 0.2 };
    });
  }
  console.log(JSON.stringify(output, null, 2));
  if (output.runs.some(run => run.errors || run.warmupErrors || run.p95Ms >= LIMIT_MS) ||
      output.stability?.some(run => !run.stable)) process.exitCode = 1;
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
