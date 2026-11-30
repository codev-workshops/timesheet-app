# Remediation Report — timesheet-app

Remediates the CRITICAL and HIGH findings for timesheet-app listed in [`SECURITY_BACKLOG.md`](SECURITY_BACKLOG.md). The MEDIUM and LOW npm advisories were fixed by the same upgrades.

## Result

| Scan | Before | After |
|---|---|---|
| `backend` `npm audit` (packages) | 2 critical, 15 high, 4 moderate, 3 low | **0** |
| `frontend` `npm audit` (packages) | 0 critical, 16 high, 5 moderate, 1 low | **0** |
| `backend` ESLint security (`eslint-plugin-security`) | 3 warnings (`security/detect-non-literal-fs-filename`) | **0** (`npx eslint . --format json`) |
| `frontend` ESLint (`npx eslint . --format json`, now with `eslint-plugin-security`) | 0 | **0** |

## Direct dependency changes

| Area | Package | From | To | Why |
|---|---|---|---|---|
| backend | `express` | ^4.18.2 | ^4.22.3 | proxy-addr 2.0.8 (CRITICAL GHSA-jqcg-44mw-7w3h), body-parser, path-to-regexp, qs |
| backend | `sqlite3` | ^5.1.6 | ^6.0.1 (major) | Drops the node-gyp 8 / cacache / make-fetch-happen / tar 6 chain (CRITICAL tar advisories). No code changes needed |
| backend | `joi` | ^17.11.0 | ^17.13.9 | Direct HIGH advisories (GHSA-6h2x-m376-mqjq, GHSA-4528-x5fx-h6hg); stays on 17.x |
| backend | `jsonwebtoken` | ^9.0.2 | ^9.0.3 | jws 4.0.1 (HIGH) |
| backend | `morgan` | ^1.10.0 | ^1.12.1 | MEDIUM advisories |
| backend | `cors` | ^2.8.5 | ^2.8.6 | refresh |
| backend (dev) | `supertest` | ^6.3.3 | ^7.3.2 (major) | form-data 4.0.6 via superagent (HIGH) |
| backend (dev) | `nodemon` | ^3.0.2 | ^3.1.14 | minimatch / picomatch / brace-expansion (HIGH) |
| backend (dev) | `eslint`, `eslint-plugin-security`, `globals` | — | ^9.39.5, ^3.0.1, ^17.14.0 | New security lint for the backend |
| frontend | `axios` | ^1.13.2 | ^1.21.1 | Direct HIGH advisories (prototype pollution gadgets, SSRF, header injection, DoS) |
| frontend | `react-router-dom` | ^7.10.0 | ^7.18.7 | react-router HIGH advisories (open redirect/XSS, DoS) |
| frontend (dev) | `vite` | ^7.2.4 | ^7.3.8 | Dev-server path traversal / `server.fs.deny` bypasses; pulls fixed rollup, postcss |
| frontend (dev) | `typescript-eslint` | ^8.46.4 | ^8.74.0 | minimatch advisory in its tree |
| frontend (dev) | `eslint-plugin-security` | — | ^3.0.1 | Security rules added to `frontend/eslint.config.js` |

Remaining transitive fixes come from a lockfile refresh within existing ranges. One scoped override is used: `overrides.nodemon.minimatch: ^11.0.9` in `backend/package.json`, because the latest nodemon (3.1.14) pins minimatch ^10.2.1 and no nodemon release fixes GHSA-g3hv-75wg-m249 (MEDIUM).

## Per-package before/after (all packages flagged by the baseline `npm audit`)

### backend
| Severity | Package | Type | Before | After | Advisories |
|---|---|---|---|---|---|
| CRITICAL | `proxy-addr` | transitive | 2.0.7 | 2.0.8 | 1 |
| CRITICAL | `tar` | transitive | 6.2.1 | 7.5.24 | 12 |
| HIGH | `body-parser` | transitive | 1.20.4 | 1.20.9 | 2 |
| HIGH | `brace-expansion` | transitive | 1.1.12 | 1.1.22, 5.1.0 | 7 |
| HIGH | `browserslist` | transitive | 4.28.0 | 4.29.6 | 2 |
| HIGH | `cacache` | transitive | 15.3.0 | removed from tree | via tar |
| HIGH | `form-data` | transitive | 4.0.5 | 4.0.6 | 1 |
| HIGH | `ip-address` | transitive | 10.1.0 | removed from tree | 6 |
| HIGH | `joi` | direct | 17.13.3 | 17.13.9 | 6 |
| HIGH | `js-yaml` | transitive | 3.14.2 | 3.15.2, 4.3.2 | 4 |
| HIGH | `jws` | transitive | 3.2.2 | 4.0.1 | 1 |
| HIGH | `make-fetch-happen` | transitive | 9.1.0 | removed from tree | via cacache, http-proxy-agent |
| HIGH | `minimatch` | transitive | 3.1.2 | 11.0.9, 3.1.5 | 3 |
| HIGH | `node-gyp` | transitive | 8.4.1 | 12.4.0 | via make-fetch-happen, tar |
| HIGH | `path-to-regexp` | transitive | 0.1.12 | 0.1.13 | 1 |
| HIGH | `picomatch` | transitive | 2.3.1 | 2.3.2, 4.0.7 | 2 |
| HIGH | `sqlite3` | direct | 5.1.7 | 6.0.1 | via node-gyp, tar |
| MEDIUM | `baseline-browser-mapping` | transitive | 2.8.32 | 2.11.41 | 1 |
| MEDIUM | `express` | direct | 4.22.1 | 4.22.3 | via qs |
| MEDIUM | `morgan` | direct | 1.10.1 | 1.12.1 | 3 |
| MEDIUM | `qs` | transitive | 6.14.0 | 6.16.2, 6.17.1 | 5 |
| LOW | `@babel/core` | transitive | 7.28.5 | 7.29.16 | 1 |
| LOW | `@tootallnate/once` | transitive | 1.1.2 | removed from tree | 1 |
| LOW | `http-proxy-agent` | transitive | 4.0.1 | removed from tree | via @tootallnate/once |

### frontend
| Severity | Package | Type | Before | After | Advisories |
|---|---|---|---|---|---|
| HIGH | `axios` | direct | 1.13.2 | 1.21.1 | 35 |
| HIGH | `brace-expansion` | transitive | 1.1.12, 2.0.2 | 1.1.22, 5.1.0 | 7 |
| HIGH | `browserslist` | transitive | 4.28.0 | 4.29.6 | 2 |
| HIGH | `flatted` | transitive | 3.3.3 | 3.4.4 | 2 |
| HIGH | `form-data` | transitive | 4.0.5 | 4.0.6 | 1 |
| HIGH | `js-yaml` | transitive | 4.1.1 | 4.3.2 | 4 |
| HIGH | `minimatch` | transitive | 3.1.2, 9.0.5 | 11.0.9, 3.1.5 | 4 |
| HIGH | `nanoid` | transitive | 3.3.11 | 3.3.20 | 3 |
| HIGH | `picomatch` | transitive | 4.0.3 | 4.0.7 | 2 |
| HIGH | `postcss` | transitive | 8.5.6 | 8.5.34 | 4 |
| HIGH | `react-router` | transitive | 7.10.0 | 7.18.7 | 13 |
| HIGH | `react-router-dom` | direct | 7.10.0 | 7.18.7 | via react-router |
| HIGH | `rollup` | transitive | 4.53.3 | 4.69.0 | 1 |
| HIGH | `source-map-js` | transitive | 1.2.1 | 1.3.0 | 1 |
| HIGH | `vite` | direct | 7.2.6 | 7.3.8 | 10 |
| HIGH | `zod` | transitive | 4.1.13 | 4.6.7 | 1 |
| MEDIUM | `@humanfs/node` | transitive | 0.16.7 | 0.16.8 | 1 |
| MEDIUM | `ajv` | transitive | 6.12.6 | 6.15.0 | 1 |
| MEDIUM | `baseline-browser-mapping` | transitive | 2.8.32 | 2.11.41 | 1 |
| MEDIUM | `follow-redirects` | transitive | 1.15.11 | 1.16.3 | 1 |
| MEDIUM | `yaml` | transitive | 1.10.2, 2.8.2 | 1.10.3, 2.9.1 | 1 |
| LOW | `@babel/core` | transitive | 7.28.5 | 7.29.16 | 1 |

## ESLint security fixes

- `backend/src/routes/reports.js` (CSV export, `GET /api/reports/export/csv/:clientId`): the route wrote a temp file under `backend/temp/` and then called `fs.existsSync`, `fs.mkdirSync` and `fs.unlink` on a path built from the client name (`security/detect-non-literal-fs-filename`, CWE-22). It now builds the CSV in memory with `csv-writer`'s `createObjectCsvStringifier` and sends it with `res.attachment(filename)`. Nothing is written to disk. The filename, `Content-Disposition` and CSV body are unchanged. `Content-Type` is `text/csv; charset=utf-8`.
- Same route, from review: `description` values starting with `=`, `+`, `-`, `@`, tab or CR are prefixed with `'` so spreadsheets don't evaluate them as formulas (CSV injection, CWE-1236). An export with no entries is now just the header line, with no trailing blank line.
- `backend/src/__tests__/routes/reports.test.js`: temp-file tests replaced with in-memory tests (exact CSV body and headers, no disk writes, stringifier error returns 500, query scoped by `user_email`).
- `backend/eslint.config.js` (new) and `frontend/eslint.config.js`: `eslint-plugin-security` recommended rules, so `npx eslint . --format json` in either package covers security rules. Backend `npm run lint` added.

## Verification

- `cd backend && npm audit --json` and `cd frontend && npm audit --json`: 0 vulnerabilities at every severity.
- `cd backend && npx eslint . --format json`: 0 messages (21 files). `cd frontend && npx eslint . --format json`: 0 messages (15 files).
- `cd backend && npm test`: 8 suites, 162 tests pass.
- `cd frontend && npm run lint && npm run build`: pass.
- Backend runtime check with `node src/server.js` and curl, because the Jest tests mock sqlite: create client, create work entry, report and CSV export (200, correct headers and CSV quoting, no `temp/` directory created), PDF export, cross-user access returns 404.
- Frontend runtime check with backend and frontend dev servers: login, then Dashboard, Clients, Work Entries and Reports pages load and their API calls return 200/201 with no console errors.
- `docker/Dockerfile` (node:20-alpine) builds, and `sqlite3@6` loads inside the image.

## Known impact / follow-ups

- **sqlite3 6 prebuilt binary needs glibc 2.38 or newer.** On hosts with older glibc (for example Ubuntu 22.04, Debian bookworm `node:20` images), `require('sqlite3')` fails with `GLIBC_2.38 not found` until sqlite3 is built from source: `npm rebuild sqlite3 --build-from-source` (or `npm_config_build_from_source=true npm ci`; needs python3, make, g++). GitHub `ubuntu-latest` runners (24.04) and the Alpine Docker image use working prebuilt binaries.
- `backend/package.json` now declares `engines.node >=20.17.0`, which sqlite3 6 requires.
- Already on `main`, not changed here: `Joi.date()` turns `date` into a `Date`, which sqlite stores as epoch milliseconds, so the CSV `Date` column shows values like `1795910400000`.
