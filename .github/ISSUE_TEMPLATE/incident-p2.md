---
name: "Incident: P2 — High"
about: "Report a P2 high-severity incident (major feature degraded, elevated 5xx/429 errors)"
title: "[P2] Incident: "
labels: ["incident", "priority:p2"]
assignees: ""
---

## Severity Definition

**P2 — High:** Major feature degraded (e.g., work-entry logging, client management, reports/exports, or login unavailable for a subset of users), widespread 5xx or 429 rate-limit lockouts, recurring `SQLITE_BUSY` failures, or suspicious `x-user-email` activity without confirmed data loss.

- **Response target:** ≤ 30 minutes
- **Runbook:** [RUNBOOK.md](https://github.com/raditha-codev/timesheet-app/blob/main/RUNBOOK.md)

## Impact Summary

<!-- Briefly describe which feature or capability is degraded and who is affected. -->

## Affected Users / Endpoints

- **Affected users:** <!-- e.g., Users behind corporate proxy / specific tenant or browser -->
- **Affected endpoints:** <!-- e.g., /api/auth/login, /api/clients, /api/work-entries, /api/reports, /api/projects, /api/predict-duration -->

## Timeline (UTC)

| Milestone | Timestamp (UTC) | Notes |
|---|---|---|
| **Detected** | `YYYY-MM-DD HH:MM` | |
| **Acknowledged** | `YYYY-MM-DD HH:MM` | |
| **Mitigated** | `YYYY-MM-DD HH:MM` | |
| **Resolved** | `YYYY-MM-DD HH:MM` | |

## Detection Source

<!-- How was this detected? e.g., scripts/health-check.sh, access log 5xx/429 spike, user report, Dependabot/Trivy alert -->

## Immediate Actions Taken

- [ ] Ran `./scripts/health-check.sh --verbose` to isolate failing layer
- [ ] Followed relevant procedure in [RUNBOOK.md](https://github.com/raditha-codev/timesheet-app/blob/main/RUNBOOK.md)
- [ ] <!-- Additional mitigation steps taken -->

## Root Cause

<!-- Technical root cause once identified (include relevant log excerpts, error codes, or commit/deploy SHAs). -->

## Resolution

<!-- What permanently resolved the incident and how recovery was verified. -->

## Follow-Up Items

- [ ] <!-- Post-incident action item, owner, and target date -->
- [ ] <!-- Update RUNBOOK.md if a new failure mode or step was discovered -->
