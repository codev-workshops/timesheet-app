#!/usr/bin/env node
/**
 * Performance benchmark script for timesheet-app backend.
 * Seeds 1 user, 50 clients, and 10,000 work entries in the in-memory SQLite DB,
 * then times all endpoints over 50 iterations (after 5 warmup runs) using both
 * the server-side X-Response-Time header and client-side wall-clock time.
 *
 * Usage:
 *   node scripts/benchmark.js --output benchmark-baseline.json
 */

process.env.RATE_LIMIT_MAX = '100000';
process.env.DISABLE_ACCESS_LOGS = 'true';
process.env.DISABLE_TIMING_LOGS = 'true';

const fs = require('fs');
const http = require('http');
const path = require('path');

const app = require('../src/server');
const { getDatabase, closeDatabase } = require('../src/database/init');

const USER_EMAIL = 'benchmark@example.com';
const NUM_CLIENTS = 50;
const NUM_WORK_ENTRIES = 10000;
const WARMUP_RUNS = 5;
const MEASURED_RUNS = 50;

function parseArgs() {
  const args = process.argv.slice(2);
  let outputPath = path.join(__dirname, '..', 'benchmark-results.json');
  for (let i = 0; i < args.length; i++) {
    if ((args[i] === '--output' || args[i] === '-o') && args[i + 1]) {
      outputPath = path.resolve(process.cwd(), args[i + 1]);
      i++;
    }
  }
  return { outputPath };
}

function runSql(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function onRun(err) {
      if (err) reject(err);
      else resolve(this);
    });
  });
}

function allSql(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
}

async function seedDatabase() {
  const db = getDatabase();

  await runSql(db, 'BEGIN TRANSACTION');
  try {
    await runSql(db, 'INSERT INTO users (email) VALUES (?)', [USER_EMAIL]);

    const clientIds = [];
    for (let i = 1; i <= NUM_CLIENTS; i++) {
      const padded = String(i).padStart(3, '0');
      const res = await runSql(
        db,
        'INSERT INTO clients (name, description, department, email, user_email) VALUES (?, ?, ?, ?, ?)',
        [
          `Client ${padded}`,
          `Benchmark client description ${padded}`,
          `Dept ${(i % 5) + 1}`,
          `client${padded}@example.com`,
          USER_EMAIL
        ]
      );
      clientIds.push(res.lastID);
    }

    const stmt = db.prepare(
      'INSERT INTO work_entries (client_id, user_email, hours, description, date) VALUES (?, ?, ?, ?, ?)'
    );

    const startDate = new Date('2024-01-01T00:00:00Z').getTime();
    const dayMs = 24 * 60 * 60 * 1000;

    for (let i = 0; i < NUM_WORK_ENTRIES; i++) {
      const clientId = clientIds[i % clientIds.length];
      const hours = Number((0.5 + (i % 16) * 0.5).toFixed(2));
      const dayOffset = i % 730;
      const dateStr = new Date(startDate + dayOffset * dayMs).toISOString().slice(0, 10);
      const description = `Task #${i + 1}: feature work, review & "testing"`;
      await new Promise((resolve, reject) => {
        stmt.run([clientId, USER_EMAIL, hours, description, dateStr], (err) => {
          if (err) reject(err);
          else resolve();
        });
      });
    }

    await new Promise((resolve, reject) => {
      stmt.finalize((err) => {
        if (err) reject(err);
        else resolve();
      });
    });

    await runSql(db, 'COMMIT');
    return { clientIds };
  } catch (err) {
    await runSql(db, 'ROLLBACK');
    throw err;
  }
}

const agent = new http.Agent({ keepAlive: true, maxSockets: 10 });

function httpRequest(port, method, urlPath, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const payload = body !== null ? JSON.stringify(body) : null;
    const reqHeaders = {
      'x-user-email': USER_EMAIL,
      ...headers
    };
    if (payload !== null) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }

    const startNs = process.hrtime.bigint();
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        headers: reqHeaders,
        agent
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const wallMs = Number(process.hrtime.bigint() - startNs) / 1e6;
          const rawHeader = res.headers['x-response-time'];
          if (!rawHeader || !/^\d+\.\d+ms$/.test(rawHeader)) {
            return reject(
              new Error(`Missing or invalid X-Response-Time header on ${method} ${urlPath}: ${rawHeader}`)
            );
          }
          const serverMs = parseFloat(rawHeader.replace('ms', ''));
          const text = Buffer.concat(chunks).toString('utf8');
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: text,
            serverMs,
            wallMs
          });
        });
      }
    );

    req.on('error', reject);
    if (payload !== null) {
      req.write(payload);
    }
    req.end();
  });
}

function summarize(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const avg = sum / sorted.length;
  const p50Index = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.5));
  const p95Index = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);
  return {
    avgMs: Number(avg.toFixed(3)),
    p50Ms: Number(sorted[p50Index].toFixed(3)),
    p95Ms: Number(sorted[p95Index].toFixed(3)),
    minMs: Number(sorted[0].toFixed(3)),
    maxMs: Number(sorted[sorted.length - 1].toFixed(3))
  };
}

async function benchmarkEndpoint(name, fn) {
  for (let i = 0; i < WARMUP_RUNS; i++) {
    await fn(i, true);
  }

  const serverSamples = [];
  const wallSamples = [];

  for (let i = 0; i < MEASURED_RUNS; i++) {
    const res = await fn(i, false);
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Unexpected status ${res.status} for ${name}: ${res.body.slice(0, 200)}`);
    }
    serverSamples.push(res.serverMs);
    wallSamples.push(res.wallMs);
  }

  return {
    endpoint: name,
    iterations: MEASURED_RUNS,
    warmup: WARMUP_RUNS,
    server: summarize(serverSamples),
    wall: summarize(wallSamples)
  };
}

async function main() {
  const { outputPath } = parseArgs();
  const server = await app.startServer(0, '127.0.0.1');
  const port = server.address().port;

  try {
    console.log(`Seeding database: 1 user, ${NUM_CLIENTS} clients, ${NUM_WORK_ENTRIES} work_entries...`);
    const { clientIds } = await seedDatabase();
    const targetClientId = clientIds[0];

    // Verify 404 also sets X-Response-Time header
    const notFoundRes = await httpRequest(port, 'GET', '/api/non-existent-route');
    if (notFoundRes.status !== 404) {
      throw new Error(`Expected 404 for non-existent route, got ${notFoundRes.status}`);
    }

    const createdClientIds = [];
    const createdWorkEntryIds = [];
    const results = [];

    results.push(
      await benchmarkEndpoint('GET /health', () =>
        httpRequest(port, 'GET', '/health')
      )
    );

    results.push(
      await benchmarkEndpoint('GET /api/clients', () =>
        httpRequest(port, 'GET', '/api/clients')
      )
    );

    results.push(
      await benchmarkEndpoint('POST /api/clients', async (i, isWarmup) => {
        const res = await httpRequest(port, 'POST', '/api/clients', {
          name: `Bench Client ${isWarmup ? 'W' : 'M'}-${i}`,
          description: 'Benchmark created client',
          department: 'Engineering',
          email: `bench-client-${i}@example.com`
        });
        const parsed = JSON.parse(res.body);
        createdClientIds.push(parsed.client.id);
        return res;
      })
    );

    results.push(
      await benchmarkEndpoint('PUT /api/clients/:id', (i) => {
        const id = createdClientIds[i % createdClientIds.length];
        return httpRequest(port, 'PUT', `/api/clients/${id}`, {
          name: `Updated Bench Client ${i}`,
          description: `Updated description ${i}`
        });
      })
    );

    let deleteClientCursor = 0;
    results.push(
      await benchmarkEndpoint('DELETE /api/clients/:id', () => {
        const id = createdClientIds[deleteClientCursor++];
        return httpRequest(port, 'DELETE', `/api/clients/${id}`);
      })
    );

    results.push(
      await benchmarkEndpoint('GET /api/work-entries', () =>
        httpRequest(port, 'GET', '/api/work-entries')
      )
    );

    results.push(
      await benchmarkEndpoint('GET /api/work-entries?clientId=X', () =>
        httpRequest(port, 'GET', `/api/work-entries?clientId=${targetClientId}`)
      )
    );

    results.push(
      await benchmarkEndpoint('POST /api/work-entries', async (i, isWarmup) => {
        const res = await httpRequest(port, 'POST', '/api/work-entries', {
          clientId: targetClientId,
          hours: 2.5,
          description: `Bench entry ${isWarmup ? 'W' : 'M'}-${i}`,
          date: '2026-06-15'
        });
        const parsed = JSON.parse(res.body);
        createdWorkEntryIds.push(parsed.workEntry.id);
        return res;
      })
    );

    results.push(
      await benchmarkEndpoint('PUT /api/work-entries/:id', (i) => {
        const id = createdWorkEntryIds[i % createdWorkEntryIds.length];
        return httpRequest(port, 'PUT', `/api/work-entries/${id}`, {
          hours: 3.5,
          description: `Updated bench entry ${i}`
        });
      })
    );

    let deleteEntryCursor = 0;
    results.push(
      await benchmarkEndpoint('DELETE /api/work-entries/:id', () => {
        const id = createdWorkEntryIds[deleteEntryCursor++];
        return httpRequest(port, 'DELETE', `/api/work-entries/${id}`);
      })
    );

    results.push(
      await benchmarkEndpoint('GET /api/reports/client/:clientId', () =>
        httpRequest(port, 'GET', `/api/reports/client/${targetClientId}`)
      )
    );

    results.push(
      await benchmarkEndpoint('GET /api/reports/export/csv/:clientId', () =>
        httpRequest(port, 'GET', `/api/reports/export/csv/${targetClientId}`)
      )
    );

    // Collect EXPLAIN QUERY PLAN for main queries
    const db = getDatabase();
    const explainQueries = {
      clients_list: {
        sql: 'SELECT id, name, description, department, email, created_at, updated_at FROM clients WHERE user_email = ? ORDER BY name',
        params: [USER_EMAIL]
      },
      work_entries_unfiltered: {
        sql: `SELECT we.id, we.client_id, we.hours, we.description, we.date, we.created_at, we.updated_at, c.name as client_name
              FROM work_entries we JOIN clients c ON we.client_id = c.id
              WHERE we.user_email = ? ORDER BY we.date DESC, we.created_at DESC`,
        params: [USER_EMAIL]
      },
      work_entries_filtered: {
        sql: `SELECT we.id, we.client_id, we.hours, we.description, we.date, we.created_at, we.updated_at, c.name as client_name
              FROM work_entries we JOIN clients c ON we.client_id = c.id
              WHERE we.user_email = ? AND we.client_id = ? ORDER BY we.date DESC, we.created_at DESC`,
        params: [USER_EMAIL, targetClientId]
      },
      reports_client_entries: {
        sql: `SELECT id, hours, description, date, created_at, updated_at
              FROM work_entries WHERE client_id = ? AND user_email = ? ORDER BY date DESC`,
        params: [targetClientId, USER_EMAIL]
      },
      reports_client_totals: {
        sql: `SELECT COALESCE(SUM(hours), 0) AS total_hours, COUNT(*) AS entry_count
              FROM work_entries WHERE client_id = ? AND user_email = ?`,
        params: [targetClientId, USER_EMAIL]
      }
    };

    const queryPlans = {};
    for (const [key, q] of Object.entries(explainQueries)) {
      const planRows = await allSql(db, `EXPLAIN QUERY PLAN ${q.sql}`, q.params);
      queryPlans[key] = planRows.map((r) => r.detail);
    }

    const report = {
      timestamp: new Date().toISOString(),
      dataset: {
        users: 1,
        clients: NUM_CLIENTS,
        workEntries: NUM_WORK_ENTRIES,
        targetClientEntries: NUM_WORK_ENTRIES / NUM_CLIENTS
      },
      config: {
        warmupRuns: WARMUP_RUNS,
        measuredRuns: MEASURED_RUNS
      },
      endpoints: results,
      queryPlans
    };

    fs.writeFileSync(outputPath, JSON.stringify(report, null, 2) + '\n', 'utf8');

    console.log('\nBenchmark Results (sorted by server avg ms DESC):');
    const sorted = [...results].sort((a, b) => b.server.avgMs - a.server.avgMs);
    for (const r of sorted) {
      console.log(
        `  ${r.endpoint.padEnd(40)} server avg=${String(r.server.avgMs).padStart(7)}ms  p95=${String(r.server.p95Ms).padStart(7)}ms  | wall avg=${String(r.wall.avgMs).padStart(7)}ms  p95=${String(r.wall.p95Ms).padStart(7)}ms`
      );
    }
    console.log(`\nSaved benchmark results to ${outputPath}`);
  } finally {
    agent.destroy();
    await new Promise((resolve) => server.close(resolve));
    await closeDatabase();
  }
}

main().catch((err) => {
  console.error('Benchmark failed:', err);
  process.exit(1);
});
