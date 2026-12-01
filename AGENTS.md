# timesheet-app

Multi-tenant time-tracking app: Express + SQLite backend, React 19 + MUI frontend, Python ML tooling in `ml/`.

- Backend: validate all request bodies with the Joi schemas in `backend/src/validation/schemas.js`; return `400` with `{ error: ... }` on validation failure.
- Every DB query must be parameterized (`?` placeholders) and scoped by `user_email` (user isolation).
- Frontend: React 19 + TypeScript + Material UI; server state goes through TanStack Query hooks only.
- Commands: test `cd backend && npm test` · lint `cd frontend && npm run lint` · build `cd frontend && npm run build`.
- ML dataset (`ml/`, Python): setup `cd ml && python3 -m venv .venv && .venv/bin/pip install --require-hashes -r requirements.lock` · test `.venv/bin/python -m pytest` · lint `.venv/bin/ruff check . && .venv/bin/ruff format --check .` · build `.venv/bin/python -m timesheet_ml.data.build_dataset --synthetic`. Artifacts go to `ml/artifacts/` (gitignored) and must contain no PII. The dataset export is the only query allowed to read across users, and only with explicit `--all-users`; real-data export stays disabled (`TIMESHEET_ML_ENABLE_REAL_EXPORT`) until COD-19 privacy approval. See `ml/README.md`.
- Dev servers: backend `cd backend && npm run dev` (port 3001) · frontend `cd frontend && npm run dev` (port 5173).
- For code review, use the `/review` skill. For security checks, use the `/security-audit` skill.
