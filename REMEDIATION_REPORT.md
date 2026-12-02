# Remediation Report: timesheet-app (CRITICAL and HIGH findings)

Base branch: `develop` @ `447bddf` (the repo has no `develop-asiri`). The consolidated findings for both repositories are in [`SECURITY_BACKLOG.md`](SECURITY_BACKLOG.md).

## Result

| Scope | Before: critical / high / moderate / low (packages) | After |
|---|---|---|
| `frontend` | 1 / 16 / 5 / 1 | 0 / 0 / 0 / 0 |
| `backend` | 3 / 15 / 4 / 3 | 0 / 1 / 0 / 0 |

Counted per advisory, CRITICAL + HIGH went from **92 to 16**. The 16 left are all against one transitive build-time package, `tar` (see [Residual risk](#residual-risk)).

| Scope | Severity (per advisory) | Before | After |
|---|---|---|---|
| `frontend` | CRITICAL | 1 | 0 |
| `frontend` | HIGH | 51 | 0 |
| `frontend` | MEDIUM | 47 | 0 |
| `frontend` | LOW | 3 | 0 |
| `backend` | CRITICAL | 3 | 0 |
| `backend` | HIGH | 37 | 16 |
| `backend` | MEDIUM | 22 | 1 |
| `backend` | LOW | 6 | 0 |

ESLint: the repo's own config (`frontend/eslint.config.js`) reports 0 findings before and after. It has no security rules, so an `eslint-plugin-security` / `eslint-plugin-no-unsanitized` pass was also run over `backend/src` and `frontend/src`. It reports 3 MEDIUM findings and no CRITICAL or HIGH ones, so no lint fix was in scope (details below).

## What changed

Only manifests and lockfiles changed; no application code changed.

**`backend/package.json`**
- `sqlite3` `^5.1.6` → `^6.0.1` (major). This is the only fix for the CRITICAL `tar` 6.x chain and the HIGH `node-gyp` 8 / `make-fetch-happen` / `cacache` / `ip-address` chain pulled in by sqlite3 5. The JS API is unchanged and all backend tests pass.
- `joi` → `^17.13.9`, `express` → `^4.22.3`, `morgan` → `^1.12.1`: raises the floors to the patched versions so a fresh resolve cannot pick a vulnerable release.

**`frontend/package.json`**
- `axios` → `^1.21.1`, `react-router-dom` → `^7.18.7`, `vite` (dev) → `^7.3.8`: raises the floors to the patched versions.

**Lockfiles** (`backend/package-lock.json`, `frontend/package-lock.json`): refreshed with `npm audit fix` (no `--force`). This moved transitive packages to patched in-range versions, e.g. `cross-spawn` 7.1.2, `proxy-addr` 2.0.8, `body-parser` 1.20.9, `path-to-regexp` 0.1.13, `jws` 3.2.3, `rollup` 4.69.2, `postcss` 8.5.34.

## Fixed CRITICAL and HIGH findings

"Advisories" counts the CRITICAL/HIGH advisories against the installed version before the change. CVSS is the highest score among them (v3.1 where GitHub publishes one, else v4.0).

| Severity | Scope | Package | Before | After | Advisories | Max CVSS | CVE / GHSA IDs | Status |
|---|---|---|---|---|---|---|---|---|
| CRITICAL | `backend` | cross-spawn | 7.0.6 | 7.1.2 | 1 | 9.2 (v4.0) | CVE-2026-137199 | Fixed |
| CRITICAL | `frontend` | cross-spawn | 7.0.6 | 7.1.2 | 1 | 9.2 (v4.0) | CVE-2026-137199 | Fixed |
| CRITICAL | `backend` | proxy-addr | 2.0.7 | 2.0.8 | 1 | 9.1 (v3.1) | CVE-2026-90711 | Fixed |
| CRITICAL | `backend` | tar | 6.2.1 | 7.5.24 | 17 | 7.5 (v3.1) | CVE-2026-140234, CVE-2026-140236, CVE-2026-140238, CVE-2026-140239, CVE-2026-140240, CVE-2026-140244, CVE-2026-140246, CVE-2026-140247, CVE-2026-23745, CVE-2026-23950, CVE-2026-24842, CVE-2026-26960, CVE-2026-29786, CVE-2026-31802, CVE-2026-59873, CVE-2026-59874, CVE-2026-73566 | Residual (see below) |
| HIGH | `frontend` | flatted | 3.3.3 | 3.5.1 | 2 | 8.9 (v4.0) | CVE-2026-32141, CVE-2026-33228 | Fixed |
| HIGH | `frontend` | rollup | 4.53.3 | 4.69.2 | 1 | 8.8 (v4.0) | CVE-2026-27606 | Fixed |
| HIGH | `backend` | minimatch | 3.1.2 | 3.1.5 | 3 | 8.7 (v4.0) | CVE-2026-26996, CVE-2026-27903, CVE-2026-27904 | Fixed |
| HIGH | `frontend` | axios | 1.13.2 | 1.21.1 | 13 | 8.7 (v3.1) | CVE-2026-101898, CVE-2026-101901, CVE-2026-25639, CVE-2026-42033, CVE-2026-42035, CVE-2026-42043, CVE-2026-42264, CVE-2026-44486, CVE-2026-44487, CVE-2026-44488, CVE-2026-44494, CVE-2026-44495, CVE-2026-44496 | Fixed |
| HIGH | `frontend` | minimatch | 3.1.2, 9.0.5 | 11.0.10, 3.1.5 | 3 | 8.7 (v4.0) | CVE-2026-26996, CVE-2026-27903, CVE-2026-27904 | Fixed |
| HIGH | `frontend` | react-router | 7.10.0 | 7.18.7 | 10 | 8.7 (v4.0) | CVE-2026-139995, CVE-2026-139996, CVE-2026-139998, CVE-2026-21884, CVE-2026-22029, CVE-2026-33245, CVE-2026-34077, CVE-2026-42211, CVE-2026-42342, CVE-2026-55685 | Fixed |
| HIGH | `frontend` | vite | 7.2.6 | 7.3.8 | 3 | 8.2 (v4.0) | CVE-2026-112942, CVE-2026-39363, CVE-2026-39364 | Fixed |
| HIGH | `backend` | ip-address | 10.1.0 | removed | 1 | 7.7 (v4.0) | CVE-2026-69192 | Fixed |
| HIGH | `backend` | body-parser | 1.20.4 | 1.20.9 | 1 | 7.5 (v3.1) | CVE-2026-111181 | Fixed |
| HIGH | `backend` | brace-expansion | 1.1.12 | 1.1.22 | 5 | 7.5 (v3.1) | CVE-2026-102276, CVE-2026-102278, CVE-2026-13149, CVE-2026-14257, CVE-2026-69152 | Fixed |
| HIGH | `backend` | browserslist | 4.28.0 | 4.29.6 | 2 | 7.5 (v3.1) | CVE-2026-73088, CVE-2026-73089 | Fixed |
| HIGH | `backend` | form-data | 4.0.5 | 4.0.6 | 1 | 7.5 (v3.1) | CVE-2026-12143 | Fixed |
| HIGH | `backend` | joi | 17.13.3 | 17.13.9 | 2 | 7.5 (v3.1) | CVE-2026-118772, CVE-2026-92599 | Fixed |
| HIGH | `backend` | js-yaml | 3.14.2 | 3.15.2 | 3 | 7.5 (v3.1) | CVE-2026-59869, CVE-2026-84375, GHSA-5p4m-2wfm-xmqj | Fixed |
| HIGH | `backend` | jws | 3.2.2 | 3.2.3 | 1 | 7.5 (v3.1) | CVE-2025-65945 | Fixed |
| HIGH | `backend` | path-to-regexp | 0.1.12 | 0.1.13 | 1 | 7.5 (v3.1) | CVE-2026-4867 | Fixed |
| HIGH | `backend` | picomatch | 2.3.1 | 2.3.2, 4.0.7 | 1 | 7.5 (v3.1) | CVE-2026-33671 | Fixed |
| HIGH | `frontend` | brace-expansion | 1.1.12, 2.0.2 | 1.1.22, 5.1.2 | 5 | 7.5 (v3.1) | CVE-2026-102276, CVE-2026-102278, CVE-2026-13149, CVE-2026-14257, CVE-2026-69152 | Fixed |
| HIGH | `frontend` | browserslist | 4.28.0 | 4.29.6 | 2 | 7.5 (v3.1) | CVE-2026-73088, CVE-2026-73089 | Fixed |
| HIGH | `frontend` | form-data | 4.0.5 | 4.0.6 | 1 | 7.5 (v3.1) | CVE-2026-12143 | Fixed |
| HIGH | `frontend` | js-yaml | 4.1.1 | 4.3.2 | 3 | 7.5 (v3.1) | CVE-2026-59869, CVE-2026-84375, GHSA-5p4m-2wfm-xmqj | Fixed |
| HIGH | `frontend` | picomatch | 4.0.3 | 4.0.7 | 1 | 7.5 (v3.1) | CVE-2026-33671 | Fixed |
| HIGH | `frontend` | postcss | 8.5.6 | 8.5.34 | 2 | 7.5 (v3.1) | CVE-2026-45623, CVE-2026-73646 | Fixed |
| HIGH | `frontend` | source-map-js | 1.2.1 | 1.3.0 | 1 | 7.5 (v3.1) | CVE-2026-93749 | Fixed |
| HIGH | `frontend` | zod | 4.1.13 | 4.6.7 | 1 | 7.5 (v3.1) | CVE-2023-54404 | Fixed |
| HIGH | `frontend` | nanoid | 3.3.11 | 3.3.20 | 3 | 7.4 (v3.1) | CVE-2026-67213, CVE-2026-67214, CVE-2026-73086 | Fixed |

## Residual risk

**`tar` 7.5.24 (backend, transitive via `sqlite3@6.0.1` and `node-gyp@12.4.0`): 17 advisories, 16 HIGH and 1 MODERATE, all fixed only in `tar` 8.x.**

  - CVE-2026-140234 / GHSA-wpwg-r92p-fjjh
  - CVE-2026-140236 / GHSA-qv2w-fc3h-pm27
  - CVE-2026-140238 / GHSA-mpg7-vg3p-wc3m
  - CVE-2026-140239 / GHSA-ffhw-4r4q-5cwv
  - CVE-2026-140240 / GHSA-7c32-79xj-j3jp
  - CVE-2026-140244 / GHSA-mhqm-9wj8-w7r4
  - CVE-2026-140246 / GHSA-hqgx-p3r3-2cfg
  - CVE-2026-140247 / GHSA-gvrf-jx37-rjv5
  - GHSA-25mm-r35j-6hgm
  - GHSA-3wwj-8j6r-q339
  - GHSA-4pf9-5fpx-xmr6
  - GHSA-6wwr-g865-f46r
  - GHSA-72fp-85cc-g945
  - GHSA-98v3-7xjr-fg83
  - GHSA-jmj2-9c5q-vw73
  - GHSA-p96f-8xj2-g85p
  - GHSA-rgjp-p5j7-w36x

- **Why it is not fixed.** `sqlite3@6.0.1` (latest) and `node-gyp@12.4.0` depend on `tar@^7`. Forcing `tar@^8.0.5` with `overrides` was tried: `npm audit` then reports 0, but `node-gyp rebuild` crashes with `TypeError: extract needs input or file` (tar 8 changed its API). tar 8 also requires Node ≥ 22, while CI and `docker/Dockerfile` use Node 20. The override was therefore reverted.
- **Exposure.** `tar` is only used at install time: `node-gyp` extracts Node headers from nodejs.org when no prebuilt sqlite3 binary fits the host. The app never reads or writes tar archives at runtime and never takes archive input from users.
- **Follow-up.** Upgrade once `sqlite3`/`node-gyp` ship on `tar@8`, or replace `sqlite3` with a driver that has no `tar` dependency.

## Compatibility notes for `sqlite3` 6

- It requires Node ≥ 20.17. CI (`actions/setup-node` 20) and `node:20-alpine` both meet this. Node 20 is past end of life; moving CI and Docker to Node 22 is a separate follow-up.
- Its prebuilt `linux-x64` (glibc) binary needs glibc ≥ 2.38 (Ubuntu 24.04+, Debian 13+). On Ubuntu 22.04 (glibc 2.35), loading it fails with ``GLIBC_2.38' not found``; `npm rebuild sqlite3 --build-from-source` (needs python3, make, g++) fixes that. GitHub `ubuntu-latest` runners (24.04) and the Alpine Docker image (musl prebuild, fixed in 6.0.1) are not affected.

## ESLint security findings (MEDIUM, not remediated)

| File | Rule | Note |
|---|---|---|
| `backend/src/routes/reports.js:111` | `security/detect-non-literal-fs-filename` (CWE-22) | `fs.existsSync(tempDir)` |
| `backend/src/routes/reports.js:112` | `security/detect-non-literal-fs-filename` (CWE-22) | `fs.mkdirSync(tempDir)` |
| `backend/src/routes/reports.js:133` | `security/detect-non-literal-fs-filename` (CWE-22) | `fs.unlink(tempPath)` |

All three paths are built from `__dirname` and `crypto.randomUUID()`, never from request input, so there is no path traversal. Tracked as MEDIUM in the backlog. A clean fix is to build the CSV in memory (`csv-writer`'s `createObjectCsvStringifier`) and drop the temp file.

## Verification

| Check | Command | Result |
|---|---|---|
| npm audit rescan (frontend) | `cd frontend && npm audit --json` | 0 vulnerabilities |
| npm audit rescan (backend) | `cd backend && npm audit --json` | 1 HIGH (`tar`, residual) |
| ESLint, repo config | `cd frontend && npx eslint . --format json` | 0 findings |
| ESLint, security rules | eslint-plugin-security over `backend/src`, `frontend/src` | 3 MEDIUM (unchanged) |
| Backend tests | `cd backend && npm test` | 183/183 pass. `schemas.test.js` "should keep hours for common meeting lengths" fails now and then on `develop` too (it picks a random duration; it is a demo fixture) |
| Frontend lint | `cd frontend && npm run lint` | pass |
| Frontend build | `cd frontend && npm run build` | pass |

The root `npx eslint . --format json` fails with "couldn't find an eslint.config" because only `frontend/` has an ESLint config, so ESLint was run per package.

<details><summary>Security ESLint config used for the scan (not committed)</summary>

```js
import security from 'eslint-plugin-security';
import nounsanitized from 'eslint-plugin-no-unsanitized';
import tseslint from 'typescript-eslint';
import globals from 'globals';
export default [
  { ignores: ['**/node_modules/**', '**/dist/**', '**/coverage/**'] },
  { files: ['backend/**/*.js'], languageOptions: { sourceType: 'commonjs', globals: { ...globals.node, ...globals.jest } },
    plugins: { security }, rules: { ...security.configs.recommended.rules } },
  { files: ['frontend/**/*.{ts,tsx}'], languageOptions: { parser: tseslint.parser, globals: globals.browser },
    plugins: { security, 'no-unsanitized': nounsanitized },
    rules: { ...security.configs.recommended.rules, ...nounsanitized.configs.recommended.rules } },
];
```
</details>
