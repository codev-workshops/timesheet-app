# Consolidated Security Backlog

Scans run 2026-12-06 on `main`. Sorted CRITICAL > HIGH > MEDIUM (LOW listed for completeness).

| Repo | Scanner | CRITICAL | HIGH | MEDIUM | LOW |
|---|---|---|---|---|---|
| timesheet-app | `npm audit --json` (backend, frontend, e2e; Node 20) + `npx eslint . --format json` | 0 | 0 | 1 | 1 (2 locations) |
| uc-cve-remediation-regulatory-compliance | `./gradlew dependencyCheckAnalyze` (OWASP DC 12.2.2, NVD API, data 2026-12-06T01:18:56Z) | 9 | 14 | 14 | 2 |

Counts are unique advisory/CVE IDs per repo. uc-cve: 39 unique CVEs = 421 CVE × dependency rows across 33 jars; 10 suppressed IDs (extentreports `spark-script.js`, OpenTelemetry 1.68.0) excluded. timesheet-app: npm reports 18 moderate in backend, but 17 are jest packages flagged only through glob.
Severity uses CVSS v3/v4 base score (v2 fallback): CRITICAL ≥ 9.0, HIGH 7.0–8.9, MEDIUM 4.0–6.9, LOW < 4.0.

## CRITICAL (9)

| Repo | Dependency / file | CVE / rule ID | CVSS | Source |
|---|---|---|---|---|
| uc-cve-remediation-regulatory-compliance | `org.springframework.boot:*:3.4.13` (15 modules) | CVE-2026-40974 | 9.8 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-47884 | 9.8 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-47890 | 9.8 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-47891 | 9.8 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-47892 | 9.8 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-59313 | 9.8 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.security:*:6.4.13` (5 modules) | CVE-2026-22732 | 9.1 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.security:*:6.4.13` (5 modules) | CVE-2026-59270 | 9.1 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-59283 | 9.1 | OWASP DC (NVD API) |

## HIGH (14)

| Repo | Dependency / file | CVE / rule ID | CVSS | Source |
|---|---|---|---|---|
| uc-cve-remediation-regulatory-compliance | `org.springframework.boot:*:3.4.13` (15 modules) | CVE-2026-22731 | 8.1 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.boot:*:3.4.13` (15 modules) | CVE-2026-22733 | 8.1 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.security:*:6.4.13` (5 modules) | CVE-2026-47838 | 8.1 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.boot:*:3.4.13` (15 modules) | CVE-2026-40972 | 7.5 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.boot:*:3.4.13` (15 modules) | CVE-2026-40975 | 7.5 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.security:*:6.4.13` (5 modules) | CVE-2026-40988 | 7.5 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-47885 | 7.5 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-47886 | 7.5 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-47888 | 7.5 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-47889 | 7.5 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-47893 | 7.5 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-59282 | 7.5 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.security:*:6.4.13` (5 modules) | CVE-2026-47841 | 7.4 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.boot:*:3.4.13` (15 modules) | CVE-2026-40973 | 7.0 | OWASP DC (NVD API) |

## MEDIUM (15)

| Repo | Dependency / file | CVE / rule ID | CVSS | Source |
|---|---|---|---|---|
| uc-cve-remediation-regulatory-compliance | `org.springframework.boot:*:3.4.13` (15 modules) | CVE-2026-40977 | 6.7 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.security:*:6.4.13` (5 modules) | CVE-2026-22748 | 6.5 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.security:*:6.4.13` (5 modules) | CVE-2026-47842 | 6.5 | OWASP DC (NVD API) |
| timesheet-app | `backend/` glob 7.2.3 (dev, via jest 29.7.0) | GHSA-c6wh-w8c3-cv3g / CVE-2026-144291 | 6.3 (v4.0) | npm audit |
| uc-cve-remediation-regulatory-compliance | `org.springframework.security:*:6.4.13` (5 modules) | CVE-2026-41706 | 6.1 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-47883 | 6.1 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-47887 | 6.1 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-59281 | 6.1 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.security:*:6.4.13` (5 modules) | CVE-2026-59276 | 5.9 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.security:*:6.4.13` (5 modules) | CVE-2026-41003 | 5.4 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.boot:*:3.4.13` (15 modules) | CVE-2026-41001 | 5.3 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.security:*:6.4.13` (5 modules) | CVE-2026-41694 | 5.3 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.boot:*:3.4.13` (15 modules) | CVE-2026-40992 | 5.0 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework.security:*:6.4.13` (5 modules) | CVE-2026-22751 | 4.8 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-59280 | 4.3 | OWASP DC (NVD API) |

## LOW (4)

| Repo | Dependency / file | CVE / rule ID | CVSS | Source |
|---|---|---|---|---|
| uc-cve-remediation-regulatory-compliance | `org.springframework.security:*:6.4.13` (5 modules) | CVE-2026-22746 | 3.7 | OWASP DC (NVD API) |
| uc-cve-remediation-regulatory-compliance | `org.springframework:*:6.2.19` (13 modules) | CVE-2026-59314 | 3.7 | OWASP DC (NVD API) |
| timesheet-app | `backend/` minimatch 11.0.9 (dev, via nodemon override) | GHSA-3924-r96c-gp9w / CVE-2026-141514 | 3.7 (v3.1) | npm audit |
| timesheet-app | `frontend/` minimatch 11.0.9 (dev, via typescript-eslint) | GHSA-3924-r96c-gp9w / CVE-2026-141514 | 3.7 (v3.1) | npm audit |

## ESLint (timesheet-app)

- `frontend/` repo config: 0 errors, 0 warnings. `backend/` has no ESLint config (ESLint exits 2).
- Supplementary `eslint-plugin-security` 3.0.1 run (scratch config, not in repo): 17 warnings, all LOW — 15 in test files, 2 false positives (`security/detect-object-injection` on `process.env[name]` with constant keys in `backend/src/config/env.js:4`, `backend/src/config/production.js:3`). No CRITICAL/HIGH/MEDIUM lint findings.

## Remediation notes

- **uc-cve-remediation-regulatory-compliance:** all 23 CRITICAL/HIGH CVEs sit in Spring Boot 3.4.13, Spring Framework 6.2.19 and Spring Security 6.4.13; a Spring Boot patch/minor upgrade (with matching Framework/Security) is the fix. Out of scope for this remediation pass.
- **timesheet-app:** no CRITICAL/HIGH findings. minimatch has a non-breaking fix (11.0.10); glob has no upstream fix in jest (jest 30.5.x still uses glob ≤ 14.0.5) — override or accept (dev-only).
