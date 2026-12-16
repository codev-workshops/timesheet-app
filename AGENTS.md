# timesheet-app

Multi-tenant time-tracking app: Express + SQLite backend, React 19 + MUI frontend.

- Backend: validate all request bodies with the Joi schemas in `backend/src/validation/schemas.js`; return `400` with `{ error: ... }` on validation failure.
- Every DB query must be parameterized (`?` placeholders). User-owned data such as work entries and projects must be scoped by `user_email`; clients are shared across users and must not be filtered by `user_email`; archived clients must not accept new work-entry/project assignments, but their historical rows and reports remain available.
- Frontend: React 19 + TypeScript + Material UI; server state goes through TanStack Query hooks only.
- Commands: test `cd backend && npm test` · lint `cd frontend && npm run lint` · build `cd frontend && npm run build`.
- Verification note: the Cognition npm proxy may reject very new lockfile dependency versions under its minimum-release-age policy; do not bypass or weaken that policy. Use an aged temporary install only for local verification and leave repository dependency/security settings unchanged.
- Dev servers: backend `cd backend && npm run dev` (port 3001) · frontend `cd frontend && npm run dev` (port 5173).
- For code review, use the `/review` skill. For security checks, use the `/security-audit` skill.
