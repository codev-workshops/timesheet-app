# Consolidated Security Backlog

Initial scans run 2026-12-06 on `main`. Status updated after both remediation PRs merged:
- timesheet-app: [#26][ts26] (minimatch 11.0.9 → 11.0.10).
- uc-cve-remediation-regulatory-compliance: [#14][uc14] (Spring Boot 3.4.13 → 4.0.10, Framework 7.0.11, Security 7.0.9).

Findings are sorted CRITICAL > HIGH > MEDIUM (LOW listed for completeness). The severity tables below keep the original scan results and add a Status column.

| Repo | Scanner | Before (C / H / M / L) | After (C / H / M / L) | Remediated by |
|---|---|---|---|---|
| timesheet-app | `npm audit --json` (backend, frontend, e2e; Node 20) + `npx eslint . --format json` | 0 / 0 / 1 / 1 (2 locations) | 0 / 0 / 1 / 0 (glob, accepted risk) | [#26][ts26] |
| uc-cve-remediation-regulatory-compliance | `./gradlew dependencyCheckAnalyze` (OWASP DC 12.2.2, NVD API) | 9 / 14 / 14 / 2 | 0 / 0 / 0 / 0 unsuppressed | [uc-cve #14][uc14] |

Counts are unique advisory/CVE IDs per repo.
- uc-cve before: 39 unique CVEs = 421 CVE × dependency rows across 33 jars (NVD data 2026-12-06T01:18:56Z). The 10 suppressed IDs (extentreports `spark-script.js`, OpenTelemetry 1.68.0, test-only) are excluded before and after, and no suppressions were added. The after count is the NVD-API dependency-check re-scan on [uc-cve #14][uc14]. dependency-check does not report SQLite CVE-2026-119586, so it is tracked under [Accepted risks](#accepted-risks).
- timesheet-app: npm reports 18 moderate in backend, but 17 are jest packages flagged only through glob.

Severity uses CVSS v3/v4 base score (v2 fallback): CRITICAL ≥ 9.0, HIGH 7.0–8.9, MEDIUM 4.0–6.9, LOW < 4.0.

## CRITICAL (9 before, 0 open)

| Repo | Dependency / file | CVE / rule ID | CVSS | Source | Status |
|---|---|---|---|---|---|
| uc-cve-remediation-regulatory-compliance | `org.springframework.boot:*:3.4.13` (15 modules) | CVE-2026-40974 | 9.8 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-47884 | 9.8 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-47890 | 9.8 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-47891 | 9.8 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-47892 | 9.8 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-59313 | 9.8 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.security:*:6.4.13` (5 modules) | CVE-2026-22732 | 9.1 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.security:*:6.4.13` (5 modules) | CVE-2026-59270 | 9.1 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-59283 | 9.1 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |

## HIGH (14 before, 0 open)

| Repo | Dependency / file | CVE / rule ID | CVSS | Source | Status |
|---|---|---|---|---|---|
| uc-cve-remediation-regulatory-compliance | `org.springframework.boot:*:3.4.13` (15 modules) | CVE-2026-22731 | 8.1 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.boot:*:3.4.13` (15 modules) | CVE-2026-22733 | 8.1 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.security:*:6.4.13` (5 modules) | CVE-2026-47838 | 8.1 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.boot:*:3.4.13` (15 modules) | CVE-2026-40972 | 7.5 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.boot:*:3.4.13` (15 modules) | CVE-2026-40975 | 7.5 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.security:*:6.4.13` (5 modules) | CVE-2026-40988 | 7.5 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-47885 | 7.5 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-47886 | 7.5 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-47888 | 7.5 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-47889 | 7.5 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-47893 | 7.5 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-59282 | 7.5 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.security:*:6.4.13` (5 modules) | CVE-2026-47841 | 7.4 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.boot:*:3.4.13` (15 modules) | CVE-2026-40973 | 7.0 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |

## MEDIUM (15 before, 1 open)

| Repo | Dependency / file | CVE / rule ID | CVSS | Source | Status |
|---|---|---|---|---|---|
| uc-cve-remediation-regulatory-compliance | `org.springframework.boot:*:3.4.13` (15 modules) | CVE-2026-40977 | 6.7 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.security:*:6.4.13` (5 modules) | CVE-2026-22748 | 6.5 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.security:*:6.4.13` (5 modules) | CVE-2026-47842 | 6.5 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| timesheet-app | `backend/` glob 7.2.3 (via jest 29.7.0; also sqlite3 → optional node-gyp, build-time only) | GHSA-c6wh-w8c3-cv3g / CVE-2026-144291 | 6.3 (v4.0) | npm audit | Open: accepted risk |
| uc-cve-remediation-regulatory-compliance | `org.springframework.security:*:6.4.13` (5 modules) | CVE-2026-41706 | 6.1 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-47883 | 6.1 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-47887 | 6.1 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-59281 | 6.1 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.security:*:6.4.13` (5 modules) | CVE-2026-59276 | 5.9 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.security:*:6.4.13` (5 modules) | CVE-2026-41003 | 5.4 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.boot:*:3.4.13` (15 modules) | CVE-2026-41001 | 5.3 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.security:*:6.4.13` (5 modules) | CVE-2026-41694 | 5.3 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.boot:*:3.4.13` (15 modules) | CVE-2026-40992 | 5.0 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.security:*:6.4.13` (5 modules) | CVE-2026-22751 | 4.8 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-59280 | 4.3 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |

## LOW (3 before, 0 open; minimatch listed at 2 locations)

| Repo | Dependency / file | CVE / rule ID | CVSS | Source | Status |
|---|---|---|---|---|---|
| uc-cve-remediation-regulatory-compliance | `org.springframework.security:*:6.4.13` (5 modules) | CVE-2026-22746 | 3.7 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-59314 | 3.7 | OWASP DC (NVD API) | Remediated ([uc-cve #14][uc14]) |
| timesheet-app | `backend/` minimatch 11.0.9 (dev, via nodemon override) | GHSA-3924-r96c-gp9w / CVE-2026-141514 | 3.7 (v3.1) | npm audit | Remediated ([#26][ts26]): minimatch 11.0.10 |
| timesheet-app | `frontend/` minimatch 11.0.9 (dev, via typescript-eslint) | GHSA-3924-r96c-gp9w / CVE-2026-141514 | 3.7 (v3.1) | npm audit | Remediated ([#26][ts26]): minimatch 11.0.10 |

## ESLint (timesheet-app)

- `frontend/` repo config: 0 errors, 0 warnings. `backend/` has no ESLint config (ESLint exits 2).
- Supplementary `eslint-plugin-security` 3.0.1 run (scratch config, not in repo): 17 warnings, all LOW — 15 in test files, 2 false positives (`security/detect-object-injection` on `process.env[name]` with constant keys in `backend/src/config/env.js:4`, `backend/src/config/production.js:3`). No CRITICAL/HIGH/MEDIUM lint findings.

## Accepted risks

| Repo | Severity | Dependency | CVE / GHSA | CVSS | Why accepted | Revisit when |
|---|---|---|---|---|---|---|
| uc-cve-remediation-regulatory-compliance | HIGH | SQLite 3.54.1 bundled in `org.xerial:sqlite-jdbc` 3.54.1.0 | [CVE-2026-119586](https://nvd.nist.gov/vuln/detail/CVE-2026-119586) | 7.8 (v3) | Not reachable: the flaw is in the `sqlite3` command-line shell's `.recover` output. sqlite-jdbc ships only the library, and the app never runs the `sqlite3` CLI. dependency-check does not report it. No SQLite release fixes it yet. | A fixed SQLite / sqlite-jdbc is released |
| timesheet-app | MEDIUM | `backend/` glob 7.2.3 | GHSA-c6wh-w8c3-cv3g / CVE-2026-144291 | 6.3 (v4.0) | Used by the jest 29 test runner. It is also installed in production via sqlite3's optional `node-gyp@8`, but only for building sqlite3 from source, and the server never `require()`s it. Forcing glob ≥ 14.0.6 via `overrides` breaks `test:ci`. See `REMEDIATION_REPORT.md`. | jest ships a release using glob ≥ 14.0.6 |

## Remediation notes

- **uc-cve-remediation-regulatory-compliance:** all 39 unsuppressed CVEs (the 23 CRITICAL/HIGH and the 16 MEDIUM/LOW) were in Spring Boot 3.4.13, Spring Framework 6.2.19 and Spring Security 6.4.13. [uc-cve #14][uc14] upgraded to Spring Boot 4.0.10 (Framework 7.0.11, Security 7.0.9). The fixed 3.x releases are commercial-only. `failBuildOnCVSS = 7.0` is unchanged.
- **timesheet-app:** there were no CRITICAL/HIGH findings. [#26][ts26] fixed minimatch (LOW) in backend and frontend; frontend and e2e audits are now clean. glob (MEDIUM) remains open as an accepted risk (above).

[ts26]: https://github.com/raditha-codev/timesheet-app/pull/26
[uc14]: https://github.com/raditha-codev/uc-cve-remediation-regulatory-compliance/pull/14
