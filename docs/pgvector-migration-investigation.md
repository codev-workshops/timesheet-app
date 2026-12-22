# PostgreSQL and pgvector migration investigation

**Recommendation:** Migrate the existing API to PostgreSQL behind repository interfaces first. For Aurora, select a supported minor release that bundles pgvector 0.8.x and validate that exact pair in staging. Add embeddings and turn on semantic search separately. The Devin VM proved that HNSW works, but its Docker image used pgvector 1.0.0, not Aurora's version.

## 1. License, hosting, and AWS compatibility

[pgvector's PostgreSQL License](https://github.com/pgvector/pgvector/blob/v1.0.0/LICENSE) permits use, copying, modification, and distribution without a license fee, provided the notices and disclaimers are retained. HNSW is included in the same open-source extension: [the changelog](https://github.com/pgvector/pgvector/blob/v1.0.0/CHANGELOG.md) first lists it in **0.5.0**, and [the extension control file](https://github.com/pgvector/pgvector/blob/v1.0.0/vector.control) lists both HNSW and IVFFlat. There is no separate HNSW add-on or license fee. Hosting, operations, and any embedding-model or provider fees are separate.

| Deployment | Pricing model | pgvector availability and examples |
| --- | --- | --- |
| [Aurora PostgreSQL](https://aws.amazon.com/rds/aurora/pricing/) | Provisioned instance time (on-demand or reserved) or Serverless v2 capacity (ACU-hours), plus cluster storage. Aurora Standard meters I/O requests; I/O-Optimized has different compute/storage rates and no per-request read/write I/O charge. Account for replicas, backup storage, transfer, and Extended Support if applicable. | AWS bundles approved versions per engine minor. Documented examples: **16.15 / 17.11 / 18.6 → 0.8.2**, **16.13 → 0.8.1**, **16.11 → 0.8.0**, **16.1 → 0.5.1** (all HNSW). **15.4 → 0.5.0** is a historical HNSW boundary; **15.3 → 0.4.1** does not have it. |
| [RDS for PostgreSQL](https://aws.amazon.com/rds/postgresql/pricing/) | Provisioned instance time (on-demand or reserved), plus allocated storage and, depending on configuration, provisioned IOPS/throughput. Account for Multi-AZ, replicas, backup storage, transfer, and Extended Support. | Also AWS-bundled, but not the same matrix as Aurora. Documented examples: **16.16 / 17.12 / 18.7 → 0.8.6**, **16.15 → 0.8.2**, **16.2 → 0.5.1** (all HNSW); **16.1 → 0.4.4** does not have it. |
| Self-managed PostgreSQL | No PostgreSQL or pgvector license fee. Pay for compute, disks, I/O, backups, networking, and the work to run, upgrade, monitor, and recover the database. | Install a compatible package, build from the upstream tag, or use a pinned image. The [upstream 1.0.0 README](https://github.com/pgvector/pgvector/tree/v1.0.0) lists PostgreSQL **15+**; 1.0.0 dropped PostgreSQL 13/14 support, so consult older release requirements if maintaining those. HNSW requires pgvector **≥ 0.5.0**. |

Version examples come from the [Aurora extension matrix](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraPostgreSQLReleaseNotes/AuroraPostgreSQL.Extensions.html) and the [RDS extension matrix](https://docs.aws.amazon.com/AmazonRDS/latest/PostgreSQLReleaseNotes/postgresql-extensions.html), checked on 2026-12-22. These are documented engine/extension pairs, not claims that old minors are still orderable, that every Region offers the same minors, or that an upgraded database already has the listed extension version. No AWS cluster was provisioned or priced for a specific Region, instance class, or workload.

**Aurora setup and release gate.** Use a migration role with the privileges needed to run `CREATE EXTENSION IF NOT EXISTS vector;` in each application database; the application role should not need those privileges. On engines that expose [`rds.allowed_extensions`](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/Appendix.PostgreSQL.CommonDBATasks.html), check the effective parameter: if the list is restricted instead of `*`, include **`vector`**, the SQL extension name. Managed services do not allow installing an arbitrary upstream build. Ordinary pgvector/HNSW does **not** require adding `vector` to `shared_preload_libraries`: [AWS's Aurora setup](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/AuroraPostgreSQL.VectorDB.html) uses `CREATE EXTENSION`, and the local test below succeeded with an empty preload list. No Aurora parameter group was exercised.

On the target Aurora writer, check the available and installed versions separately. Plan and test `ALTER EXTENSION vector UPDATE` (or an explicit target version) if upgrading; [engine upgrades do not automatically upgrade installed extensions](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/USER_UpgradeDBInstance.PostgreSQL.html#USER_UpgradeDBInstance.Upgrading.ExtensionUpgrades).

```sql
SHOW server_version;
SHOW rds.allowed_extensions;
SELECT version, installed FROM pg_available_extension_versions
WHERE name = 'vector';
SELECT extversion FROM pg_extension WHERE extname = 'vector';
```

## 2. Devin VM: Docker smoke test and recall

Docker and its daemon were usable. Commands and output (pull progress omitted):

```text
$ docker --version
Docker version 29.10.0, build fdd4b8e
$ docker compose version
Docker Compose version v5.8.0
$ docker info --format '{{.ServerVersion}}'
29.10.0
$ docker pull pgvector/pgvector:pg16
Digest: sha256:e6d8e5e37ceb25639628e11ca011b90ff6f2b7beb9c2698b2575f3b0038a4c30
Status: Downloaded newer image for pgvector/pgvector:pg16
docker.io/pgvector/pgvector:pg16
$ docker run --detach --name timesheet-pgvector-investigation --network none -e POSTGRES_HOST_AUTH_METHOD=trust --tmpfs /var/lib/postgresql/data pgvector/pgvector:pg16
7c5f70e2cb2d83f5344992bdb8f55664407780549b5575fc6d64be469d458d5f
$ docker exec timesheet-pgvector-investigation pg_isready -U postgres
/var/run/postgresql:5432 - no response
$ docker exec timesheet-pgvector-investigation pg_isready -U postgres
/var/run/postgresql:5432 - accepting connections
$ docker exec timesheet-pgvector-investigation createdb -U postgres timesheet_vector
```

The first readiness probe ran before initialization; the next succeeded. The container was isolated (`--network none`, no published port), used disposable storage, and used trust only for this test. No host PostgreSQL install was needed. For a reproducible run, use the digest rather than the floating tag; for parity, pin/test the actual Aurora pgvector version as well.

```bash
docker exec -i timesheet-pgvector-investigation psql -X -U postgres -d timesheet_vector -v ON_ERROR_STOP=1 <<'SQL'
SHOW server_version;
SHOW shared_preload_libraries;
CREATE EXTENSION vector;
SELECT extversion FROM pg_extension WHERE extname = 'vector';
CREATE TABLE smoke (id integer PRIMARY KEY, embedding vector(3) NOT NULL);
INSERT INTO smoke VALUES (1, '[1,0,0]'), (2, '[1,1,0]'), (3, '[0,1,0]');
CREATE INDEX smoke_hnsw ON smoke USING hnsw (embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);
SET enable_seqscan = off;
EXPLAIN (COSTS OFF)
SELECT id FROM smoke ORDER BY embedding <=> '[1,0,0]'::vector LIMIT 3;
SELECT id, round((embedding <=> '[1,0,0]'::vector)::numeric, 6) AS distance
FROM smoke ORDER BY embedding <=> '[1,0,0]'::vector LIMIT 3;
SQL
```

Selected output (disabling sequential scans here demonstrates the index path on a three-row table; it is not a production setting):

```text
         server_version
---------------------------------
 16.16 (Debian 16.16-1.pgdg13+1)
(1 row)

 shared_preload_libraries
--------------------------

(1 row)

CREATE EXTENSION
 extversion
------------
 1.0.0
(1 row)

CREATE TABLE
INSERT 0 3
CREATE INDEX
SET
                     QUERY PLAN
-----------------------------------------------------
 Limit
   ->  Index Scan using smoke_hnsw on smoke
         Order By: (embedding <=> '[1,0,0]'::vector)
(3 rows)

 id | distance
----+----------
  1 | 0.000000
  2 | 0.292893
  3 | 1.000000
(3 rows)
```

### Small ANN vs exact benchmark

10,000 synthetic 64-dimensional vectors, 100 independent queries, cosine distance, top 10 each. The benchmark seeds data generation, but index builds and runs need not produce identical recall across versions or environments.

```bash
docker exec -i timesheet-pgvector-investigation psql -X -U postgres -d timesheet_vector -v ON_ERROR_STOP=1 <<'SQL'
SELECT setseed(0.42);
CREATE TABLE bench (id integer PRIMARY KEY, embedding vector(64) NOT NULL);
INSERT INTO bench
SELECT i, array_agg(random() * 2 - 1 ORDER BY j)::vector
FROM generate_series(1, 10000) i CROSS JOIN generate_series(1, 64) j
GROUP BY i ORDER BY i;
CREATE TEMP TABLE queries AS
SELECT i AS qid, array_agg(random() * 2 - 1 ORDER BY j)::vector(64) AS v
FROM generate_series(1, 100) i CROSS JOIN generate_series(1, 64) j
GROUP BY i ORDER BY i;
CREATE INDEX bench_hnsw ON bench USING hnsw (embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);
ANALYZE bench;
SET enable_indexscan = off;
SET enable_indexonlyscan = off;
SET enable_bitmapscan = off;
EXPLAIN (COSTS OFF)
SELECT q.qid, n.id FROM queries q CROSS JOIN LATERAL
  (SELECT id FROM bench ORDER BY embedding <=> q.v LIMIT 10) n;
CREATE TEMP TABLE exact AS
SELECT q.qid, n.id FROM queries q CROSS JOIN LATERAL
  (SELECT id FROM bench ORDER BY embedding <=> q.v LIMIT 10) n;
RESET enable_indexscan;
RESET enable_indexonlyscan;
RESET enable_bitmapscan;
SET hnsw.ef_search = 40;
EXPLAIN (COSTS OFF)
SELECT q.qid, n.id FROM queries q CROSS JOIN LATERAL
  (SELECT id FROM bench ORDER BY embedding <=> q.v LIMIT 10) n;
CREATE TEMP TABLE ann AS
SELECT 40 AS ef_search, q.qid, n.id FROM queries q CROSS JOIN LATERAL
  (SELECT id FROM bench ORDER BY embedding <=> q.v LIMIT 10) n;
SET hnsw.ef_search = 100;
INSERT INTO ann
SELECT 100, q.qid, n.id FROM queries q CROSS JOIN LATERAL
  (SELECT id FROM bench ORDER BY embedding <=> q.v LIMIT 10) n;
SELECT ef_search, count(*) AS returned, count(exact.id) AS hits,
       round(count(exact.id)::numeric / (SELECT count(*) FROM exact), 4) AS recall_at_10
FROM ann LEFT JOIN exact USING (qid, id) GROUP BY ef_search ORDER BY ef_search;
SQL
```

Selected output:

```text
                     QUERY PLAN
-----------------------------------------------------
 Nested Loop
   ->  Seq Scan on queries q
   ->  Limit
         ->  Sort
               Sort Key: ((bench.embedding <=> q.v))
               ->  Seq Scan on bench
(6 rows)

                    QUERY PLAN
--------------------------------------------------
 Nested Loop
   ->  Seq Scan on queries q
   ->  Limit
         ->  Index Scan using bench_hnsw on bench
               Order By: (embedding <=> q.v)
(5 rows)

 ef_search | returned | hits | recall_at_10
-----------+----------+------+--------------
        40 |     1000 |  790 |       0.7900
       100 |     1000 |  954 |       0.9540
(2 rows)
```

Recall@10 is the overlap with exact top-10 results divided by the 1,000 exact result slots. Increasing `ef_search` improved recall from **79.0% to 95.4%** in this run. This is an unfiltered synthetic check, not a production recall or latency claim.

After testing, `docker rm -f timesheet-pgvector-investigation` printed `timesheet-pgvector-investigation` and removed the disposable container.

## 3. Migration design

### Preserve the API before introducing semantic search

1. Put async repositories for users, clients, work entries, and reports between Express and the drivers. Keep Joi validation and response mapping in the API layer. Port the existing SQLite operations first, including `routes/auth.js`, `middleware/auth.js`, and the JSON/CSV/PDF paths in `routes/reports.js`; then add a `pg` pool-backed implementation. During parity testing, run the same app and contracts with either repository. Keep the health/startup and database lifecycle behavior explicit.
2. Bind values with `?` in SQLite and `$1`, `$2`, etc. in PostgreSQL; construct update columns only from the existing allowlisted fields. Constrain reads, joins, updates, and deletes by the requesting `user_email`, including the follow-up reads after creates and updates. Check related ownership in the same transaction or a single statement, use `RETURNING` instead of SQLite's `this.lastID`, and use `rowCount` where the API returns deletion counts. Use conflict-safe user creation (e.g. insert with `ON CONFLICT DO NOTHING`, then select if needed), preserving login's new/existing 201/200 and its response fields.
3. Keep HTTP types stable: the UI adds `hours` as a number, so don't leak `pg`'s default string for `NUMERIC`. Keep exact arithmetic in the database or cents/decimal arithmetic in the repository, then serialize numbers at the API boundary. Define timezone-safe DTOs for `DATE` and `TIMESTAMPTZ`; capture current response formats (including login's differing timestamp forms) and agree on any intentional normalization. Test client-name collation and same-date ordering rather than assuming SQLite and PostgreSQL behave identically on ties. Preserve the existing optional `clientId` filter and descending work date/creation order.
4. Identify the actual source of record. `backend/src/database/init.js` uses `:memory:`; the Docker override uses `DATABASE_PATH` (falling back to `:memory:`). An in-memory database cannot be recovered from a file after exit. The Docker override explicitly enables FK enforcement; the default initializer does not. A runtime `PRAGMA foreign_keys` against the unmodified default initializer returned `{ foreign_keys: 0 }` on this VM. Treat enforced cascades as the intended contract; establish the parity baseline with FKs enabled and check exported data for existing orphans or cross-tenant links rather than silently deleting them.
5. Rehearse from a consistent snapshot; for cutover, pause writes, take a final snapshot/export, import and validate, then switch the connection and run API smoke tests before resuming writes. Retain the SQLite snapshot during the rollback window. A simple switch back is safe only before accepting PostgreSQL writes; define replay/reconciliation or a rollback cutoff for later failures. Delay embeddings until relational parity is signed off.

### Recommended PostgreSQL DDL

Use 32-bit identities to preserve existing numeric API IDs **if** the source IDs and sequence headroom fit. If they do not, use `bigint` consistently for IDs and FK columns, with an explicit JSON/JavaScript safe-integer policy. The composite client FK preserves the client cascade and enforces tenant agreement; the separate user FK preserves the direct user cascade. Audit legacy data before adding those constraints.

```sql
CREATE TABLE users (
  email text PRIMARY KEY,
  created_at timestamptz DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE clients (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name text NOT NULL,
  description text,
  department text,
  email text,
  user_email text NOT NULL REFERENCES users (email) ON DELETE CASCADE,
  created_at timestamptz DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (id, user_email)
);

CREATE TABLE work_entries (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  client_id integer NOT NULL,
  user_email text NOT NULL REFERENCES users (email) ON DELETE CASCADE,
  hours numeric(5,2) NOT NULL,
  description text,
  date date NOT NULL,
  created_at timestamptz DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (id, user_email),
  FOREIGN KEY (client_id, user_email)
    REFERENCES clients (id, user_email) ON DELETE CASCADE
);

CREATE INDEX idx_clients_user_email ON clients (user_email);
CREATE INDEX idx_work_entries_client_id ON work_entries (client_id);
CREATE INDEX idx_work_entries_user_email ON work_entries (user_email);
CREATE INDEX idx_work_entries_date ON work_entries (date);
CREATE INDEX idx_work_entries_user_email_date ON work_entries (user_email, date DESC);
```

Keep updating `updated_at` explicitly on writes. Preserve IDs on import with `INSERT … OVERRIDING SYSTEM VALUE`; advance each identity to the next unused ID above both the imported maximum and, if present, the SQLite `sqlite_sequence` high-water mark. Do not assume a SQLite type declaration proves the stored format: for example, the real sqlite3 driver bound the Joi-coerced `Date` for `2026-12-22` as `{ bound_date: 1797897600000, storage_class: 'real' }`. Inspect actual export rows by storage class; handle epoch milliseconds and ISO/date text explicitly, interpret default SQLite timestamps as UTC, and flag unexpected dates, nulls, and excessive precision instead of silently truncating or rounding.

### Embeddings and HNSW

Use a separate table and rollout migration. The example chooses `N = 1536` only as a starting point; pin the chosen model/version and use its actual output dimension. A `vector` HNSW index supports at most 2,000 dimensions. Keep one active model and metric per table/index; stage model or dimension changes in a separate table/index, then switch traffic after backfill. Do not compare embeddings across models.

```sql
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE work_entry_embeddings (
  work_entry_id integer PRIMARY KEY,
  user_email text NOT NULL,
  embedding vector(1536) NOT NULL,
  model_version text NOT NULL,
  embedded_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (work_entry_id, user_email)
    REFERENCES work_entries (id, user_email) ON DELETE CASCADE
);

CREATE INDEX idx_work_entry_embeddings_user_email
  ON work_entry_embeddings (user_email);
CREATE INDEX idx_work_entry_embeddings_cosine_hnsw
  ON work_entry_embeddings USING hnsw (embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);
```

`m = 16` is the default connection limit (higher generally costs more memory/storage); `ef_construction = 64` is the default construction candidate list (higher generally costs build/insert time for better recall). Start at the defaults rather than tuning on synthetic data. Benchmark query-time `hnsw.ef_search` at 40 (default), 100, and other candidates on real workloads; higher values usually trade latency for recall.

Write an outbox job in the same transaction as a description create/change. Invalidate the old embedding in that transaction so changed or cleared descriptions aren't returned with stale vectors. A worker claims and retries jobs with bounded backoff and failure tracking, computes outside the transaction, then checks the entry still exists and the tenant and description revision/model still match before an idempotent upsert. Use a monotonic per-entry revision or an equivalent generation token, not just a seconds-resolution timestamp. Skip blank descriptions, reject zero vectors for cosine search, and backfill in batches using the same workflow. Monitor pending/failed jobs and embedding coverage. Approve any external model provider and its data handling before sending work descriptions.

Query with the authenticated tenant, a parameterized vector, and the bare distance expression in ascending order to let the planner consider the index:

```sql
SELECT work_entry_id, embedding <=> $2::vector AS distance
FROM work_entry_embeddings
WHERE user_email = $1
ORDER BY embedding <=> $2::vector
LIMIT $3;
```

A global HNSW scan can apply the tenant filter after retrieving candidates, so a selective tenant can get fewer than `k` results even when it owns at least `k`. PostgreSQL may instead use the tenant B-tree and sort exactly, which is often preferable for small tenants. On pgvector 0.8.x, test transaction-local `hnsw.iterative_scan = strict_order` and larger `ef_search` on the actual Aurora version (iterative scans default to on in 1.0.0, not on the documented Aurora versions). Retain an exact tenant-scoped fallback for small or underfilled searches. Keep tenant predicates regardless of planner or fallback choice.

Both DDL blocks ran successfully on the local PostgreSQL 16.16 / pgvector 1.0.0 container. A two-tenant data check rejected a cross-tenant client reference and verified cascades from client and user deletion through work entries and embeddings. This does not substitute for API parity or an Aurora test. The current middleware trusts the `x-user-email` header; tenant predicates do not authenticate that identity. Before exposing semantic search, ensure the tenant comes from a verified identity or a trusted gateway that authenticates the caller and sets the header.

### Existing tests and verification checklist

`backend/package.json` runs Jest via `npm test`; it also defines watch, verbose, coverage, coverage HTML, and CI variants. `backend/jest.config.js` loads `src/__tests__/setup.js`, which mocks sqlite3 globally. The eight suites cover auth/client/work-entry/report routes (Supertest with database mocks; several also mock auth), database initialization, auth/error middleware, and Joi schemas. Reports include totals and CSV/PDF paths. The current checkout has no PostgreSQL tests or tracked end-to-end test suite; the Jest suite is not evidence that even the SQLite SQL, ownership predicates, or cascade constraints execute correctly.

```text
$ cd backend && npm test
Test Suites: 8 passed, 8 total
Tests:       161 passed, 161 total
Snapshots:   0 total
Time:        2.345 s
Ran all test suites.
```

- [ ] Keep existing unit tests and add a separate unmocked Jest/Supertest project (no global sqlite3 mock). Run the same HTTP contract against real SQLite with foreign keys enabled and a fresh PostgreSQL database created by migrations. Use two tenants and deterministic fixtures.
- [ ] Test first/existing login and auth-middleware user creation (including concurrent requests), invalid/missing email, and response shapes and status codes.
- [ ] Test client create/list/detail/update/delete/delete-all, work-entry create/list/detail/update/delete, validation errors, and cross-tenant read/write/delete/client reassignment. Verify both payloads and underlying rows, including numeric hours and date/timestamp serialization.
- [ ] Test optional client filtering, descending work-entry date/creation order, name ordering and ties, and report tenant scope, entry counts, fractional/empty totals, and CSV/PDF output.
- [ ] Delete a client and a user in each relational adapter; verify all intended dependents disappear and other tenants' rows remain. On PostgreSQL also verify embedding cascade on entry, client, and user deletion; test async retries, stale jobs, and edits/clears/deletes during in-flight generation.
- [ ] Rehearse data copy with users → clients → work entries; detect orphans, tenant mismatches, invalid/unexpected values, and ID overflow before import. Compare per-table and per-tenant row counts, canonical checksums (rows sorted by primary key with agreed NULL, decimal, and UTC encoding), representative record samples, joined ownership and report totals, then insert a new row to verify each identity starts above the retained IDs.
- [ ] On the exact Aurora engine/extension pair, check privileges, `CREATE EXTENSION`, migration/rollback, and `EXPLAIN (ANALYZE, BUFFERS)` for representative tenant-scoped vector queries. Compare ANN IDs against exact results with the **same tenant filter, model, and cosine metric**, disabling index paths only in the exact baseline as needed and checking the plan. Measure recall@k as overlap divided by available exact results (up to k), report underfilled result rate, p50/p95 latency, and index size/build time. Use representative tenant sizes, embedding dimensions, and update rates, with agreed recall/latency gates before enabling search.
