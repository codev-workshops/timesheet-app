---
name: "Incident: P1 — Critical"
about: "Report a P1 critical incident (service down, crash loop, or data loss/corruption)"
title: "[P1] Incident: "
labels: ["incident", "priority:p1"]
assignees: ""
---

## Severity Definition

**P1 — Critical:** Complete service outage, startup crash loop, confirmed/suspected SQLite data loss or corruption, or confirmed unauthorized access/modification of user data.

- **Response target:** Immediate (≤ 15 minutes)
- **Runbook:** [RUNBOOK.md](https://github.com/raditha-codev/timesheet-app/blob/main/RUNBOOK.md)

## Impact Summary

<!-- Briefly describe what is broken and the business/user impact. -->

## Affected Users / Endpoints

- **Affected users:** <!-- e.g., All users / Docker production instance / specific accounts -->
- **Affected endpoints:** <!-- e.g., /health, /api/auth, /api/clients, /api/work-entries, /api/reports, /api/projects, /api/predict-duration -->

## Timeline (UTC)

| Milestone | Timestamp (UTC) | Notes |
|---|---|---|
| **Detected** | `YYYY-MM-DD HH:MM` | |
| **Acknowledged** | `YYYY-MM-DD HH:MM` | |
| **Mitigated** | `YYYY-MM-DD HH:MM` | |
| **Resolved** | `YYYY-MM-DD HH:MM` | |

## Detection Source

<!-- How was this detected? e.g., scripts/health-check.sh, Docker HEALTHCHECK, container restart alert, user report, CI security scan -->

## Immediate Actions Taken

- [ ] Ran `./scripts/health-check.sh --verbose` and captured output
- [ ] Captured container logs and database backup before destructive remediation
- [ ] Followed relevant procedure in [RUNBOOK.md](https://github.com/raditha-codev/timesheet-app/blob/main/RUNBOOK.md)
- [ ] <!-- Additional mitigation steps taken -->

## Root Cause

<!-- Technical root cause once identified (include relevant log excerpts, error codes, or commit/deploy SHAs). -->

## Resolution

<!-- What permanently resolved the incident and how recovery was verified. -->

## Follow-Up Items

- [ ] <!-- Post-incident action item, owner, and target date -->
- [ ] <!-- Update RUNBOOK.md if a new failure mode or step was discovered -->
