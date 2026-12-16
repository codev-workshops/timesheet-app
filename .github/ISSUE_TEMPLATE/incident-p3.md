---
name: "Incident: P3 — Medium"
about: "Report a P3 medium-severity incident (minor or intermittent degradation with workaround)"
title: "[P3] Incident: "
labels: ["incident", "priority:p3"]
assignees: ""
---

## Severity Definition

**P3 — Medium:** Minor or intermittent degradation with a viable workaround (e.g., isolated `SQLITE_BUSY` retries, single-IP 429 lockout, slow report generation, or non-critical/dev dependency advisory).

- **Response target:** Next business day
- **Runbook:** [RUNBOOK.md](https://github.com/raditha-codev/timesheet-app/blob/main/RUNBOOK.md)

## Impact Summary

<!-- Briefly describe the minor degradation and any available workaround. -->

## Affected Users / Endpoints

- **Affected users:** <!-- e.g., Single user / internal tooling / CI pipeline -->
- **Affected endpoints:** <!-- e.g., /api/reports/export/pdf/:id, /api/predict-duration -->

## Timeline (UTC)

| Milestone | Timestamp (UTC) | Notes |
|---|---|---|
| **Detected** | `YYYY-MM-DD HH:MM` | |
| **Acknowledged** | `YYYY-MM-DD HH:MM` | |
| **Mitigated** | `YYYY-MM-DD HH:MM` | |
| **Resolved** | `YYYY-MM-DD HH:MM` | |

## Detection Source

<!-- How was this detected? e.g., log review, scripts/health-check.sh, user report, npm audit / sbom-license-audit.js -->

## Immediate Actions Taken

- [ ] Checked relevant section of [RUNBOOK.md](https://github.com/raditha-codev/timesheet-app/blob/main/RUNBOOK.md)
- [ ] <!-- Workaround or mitigation applied -->

## Root Cause

<!-- Technical root cause once identified. -->

## Resolution

<!-- Permanent fix and verification steps. -->

## Follow-Up Items

- [ ] <!-- Follow-up task, owner, and target date -->
