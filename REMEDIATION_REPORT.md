# Security Remediation Report — timesheet-app

Scans run 2026-12-06 under Node 20.20.2 / npm 10.8.2 with `npm audit --json --package-lock-only` (backend/, frontend/, e2e/) and `npx eslint . --format json` (frontend/; backend/ has no ESLint config). See `SECURITY_BACKLOG.md` for the cross-repo backlog.

There were **no CRITICAL or HIGH findings**. This PR fixes the LOW finding and documents the remaining MEDIUM finding (glob, used only by the test runner and by sqlite3's build tooling; installed in production but never loaded at runtime) as an accepted risk.

## Before / after

| Package dir | Before (npm severity counts) | After | Unique advisories before → after |
|---|---|---|---|
| backend/ | 18 moderate, 1 low (19) | 18 moderate (18) | 2 → 1 |
| backend/ `--omit=dev` | 7 moderate | 7 moderate | 1 → 1 (glob, via sqlite3 → node-gyp) |
| frontend/ | 1 low (1) | 0 | 1 → 0 |
| e2e/ | 0 | 0 | 0 → 0 |
| ESLint frontend/ (repo config) | 0 errors, 0 warnings | 0 errors, 0 warnings | – |

The 18 backend "moderate" entries are one advisory (glob) reported on glob and the 17 jest packages that depend on it.

## Fixed

| Severity | Location | Dependency | GHSA / CVE | CVSS | Fix |
|---|---|---|---|---|---|
| LOW | backend/ (nodemon, dev) | minimatch 11.0.9 → 11.0.10 | GHSA-3924-r96c-gp9w / CVE-2026-141514 | 3.7 (CVSS v3.1) | `npm audit fix --package-lock-only` (lockfile only; within the existing `overrides.nodemon.minimatch: ^11.0.1`) |
| LOW | frontend/ (typescript-eslint, dev) | minimatch 11.0.9 → 11.0.10 | GHSA-3924-r96c-gp9w / CVE-2026-141514 | 3.7 (CVSS v3.1) | `npm audit fix --package-lock-only` (lockfile only) |

## Remaining (accepted risk)

| Severity | Location | Dependency | GHSA / CVE | CVSS | Why it remains |
|---|---|---|---|---|---|
| MEDIUM | backend/ (test runner + sqlite3 build tooling) | glob 7.2.3 via jest 29.7.0 (`@jest/reporters`, `jest-config`, `jest-runtime`, `test-exclude`) and sqlite3's optional `node-gyp@8` | GHSA-c6wh-w8c3-cv3g / CVE-2026-144291 | 6.3 (CVSS v4.0; no v3 score) | No compatible fix (details below) |

What was tried:

1. `overrides: { "glob": "^14.0.6" }` (resolved to glob 14.0.7; the npm proxy accepted it). `npm run test:ci` failed: 16/16 suites, because `test-exclude@6` calls `util.promisify(glob)` and glob ≥ 9 no longer exports a callback function.
2. Additionally `overrides: { "test-exclude": "^7.0.1" }`. All 368 tests passed, but the coverage threshold check crashed (`TypeError: Cannot read properties of undefined (reading 'sync')` in `@jest/reporters/build/CoverageReporter.js`, which uses glob 7's default export). `test:ci` exited 1.
3. Upgrading jest does not help: the latest jest 30.5.x still depends on `glob ^13.0.6` (`@jest/reporters`, `jest-config`), and `babel-plugin-istanbul@7` still uses `test-exclude ^6` (glob 7). All of these are inside the vulnerable range (≤ 14.0.5).
4. npm's suggested fix (`jest@25.0.0`) is a semver-major downgrade and was not applied.

Both overrides were reverted. Risk acceptance:
- glob 7.2.3 is used by the jest test runner (devDependency). It is also listed in the production lockfile tree via `sqlite3` → optional peer `node-gyp@8` → `glob`, so `npm audit --omit=dev` in backend/ still reports it (7 moderate: `sqlite3`, `node-gyp`, `cacache`, `make-fetch-happen`, `@npmcli/move-file`, `rimraf`, `glob`).
- glob is installed in production as a build-time-only dependency. npm installs optional dependencies by default, so `npm ci --omit=dev` (and the Dockerfile's `npm ci --only=production`) installs `node-gyp@8.4.1` and `glob@7.2.3` (`npm ls glob --omit=dev`: `sqlite3` → `node-gyp` → `glob`). node-gyp is only invoked to compile sqlite3 from source when no prebuilt binary is available; glob is never `require()`'d by the server at runtime.
- Option, not applied: `npm ci --omit=dev --omit=optional` skips node-gyp and glob entirely. Verified locally under Node 20.20.2 on Linux x64 (glibc) and in the `node:20-alpine` image used by the Dockerfile: sqlite3 5.1.7 installs its prebuilt `node_sqlite3.node` and opens/queries a `:memory:` database. This needs install scripts enabled (no `--ignore-scripts`) and network access to sqlite3's prebuilt-binary download.
- The advisory requires an absolute `ignore` pattern combined with a `root`/`cwd` path containing braces. Jest's glob calls use repo-controlled paths and config.
- CI's audit gates (`npm audit --audit-level=high`) pass.
- Revisit when jest ships a release depending on glob ≥ 14.0.6.

## ESLint

- frontend/ (repo `eslint.config.js`): 0 violations before and after. The config has no security plugin.
- backend/: no ESLint config exists, so ESLint exits 2 ("couldn't find an eslint.config.* file"). No lint tooling was added in this PR.
- Supplementary check: `eslint-plugin-security@3.0.1` (recommended rules plus `no-eval`, `no-implied-eval`, `no-new-func`, `no-script-url`) was run from a scratch config outside the repo. It reported 17 warnings, all LOW, with no code changes needed:
  - 15 `security/detect-object-injection` / `security/detect-non-literal-regexp` warnings in test files (`backend/src/__tests__/**`, `frontend/src/**/__tests__/**`).
  - 2 `security/detect-object-injection` warnings in `backend/src/config/env.js:4` and `backend/src/config/production.js:3`. Both are false positives: they read `process.env[name]`, and `name` is always an env-var name written in the code, never user input.
  - No eval, `new Function`, `child_process`, unsafe-regex, buffer or timing-attack findings.

## Verification (Node 20.20.2)

| Check | Result |
|---|---|
| `npm audit` backend / frontend / e2e | 18 moderate / 0 / 0; `--audit-level=high` exits 0 in backend and frontend |
| backend `npm run test:ci` | 16 suites, 368 tests passed; coverage 96.3% lines |
| frontend `npm run lint` | 0 problems |
| frontend `npm run build` | succeeded |
| frontend `npm run test:coverage` | 11 files, 142 tests passed |
| e2e `npm test` (Playwright, backend via nodemon) | 14 passed, 1 skipped (the skip is in the test suite itself) |
