# Timesheet ML: training dataset

Builds a clean, pseudonymized, versioned dataset of task descriptions and actual durations from `work_entries` (joined with `clients`) for the task-duration model.

## Setup

```bash
cd ml
python3 -m venv .venv && .venv/bin/pip install --require-hashes -r requirements.lock
# Optional, for PostgreSQL sources: .venv/bin/pip install psycopg2-binary
```

## Usage

```bash
# Synthetic data (local dev / CI) – no real data or key needed
.venv/bin/python -m timesheet_ml.data.build_dataset --synthetic --seed 42

# Synthetic SQLite DB with the backend schema, exported through the real extraction path
.venv/bin/python -m timesheet_ml.data.synthetic --out synthetic.sqlite --seed 42
export TIMESHEET_ML_PSEUDONYM_KEY=...   # required for any --db-url; never written to artifacts
.venv/bin/python -m timesheet_ml.data.build_dataset --db-url sqlite:///synthetic.sqlite --all-users
```

Database exports must name their tenant scope: `--user-email` (repeatable, one tenant per value) or `--all-users` (explicit cross-tenant opt-in; this is the only exception to the `user_email` scoping rule in AGENTS.md).

### Real-data export is off

Builds from a database not written by `timesheet_ml.data.synthetic` (no `ml_synthetic_marker` table, or any PostgreSQL source) fail unless `TIMESHEET_ML_ENABLE_REAL_EXPORT=1` is set. Do not set it until the COD-19 privacy review has approved data minimization, tenant partitioning, access and retention; the pseudonymization key must come from a secret manager.

Useful options: `--start-date/--end-date`, `--user-email` / `--all-users`, `--person-names-file` (extra names to scrub, one per line), `--val-frac/--test-frac` or `--val-start/--test-start`, `--min-description-chars`, `--outlier-quantile`, `--formats csv,parquet`, `--version`. Run with `--help` for all.

Note: the backend uses an in-memory SQLite DB by default, so real exports need a persistent DB (file-based SQLite or PostgreSQL).

## Output

`ml/artifacts/datasets/<version>/` (gitignored):

- `train|validation|test.csv` and `.parquet`
- `data_card.json` / `data_card.md`: row counts, cleaning stats, hours distribution, duration buckets, description length stats, departments, split boundaries, file SHA-256s

`<version>` defaults to `v<schema>-<content hash>`, so identical inputs and settings give the same version and byte-identical files.

## Pipeline

1. **Extract**: one parameterized query (`?` / `%s` placeholders, optional user filter bound as parameters); clients joined on `id` and `user_email`.
2. **Clean**: normalize dates (ISO strings or epoch ms written by node-sqlite3), drop invalid hours (`<= 0` or `> 24`), empty descriptions, and short ones (< 10 chars or < 2 tokens). Then dedupe on user, client, date, description (case-insensitive) and hours.
3. **Pseudonymize**: HMAC-SHA256 `user_key` (email), `client_key` (user email + client id, so the same company under two users never shares a key), `record_id`. In descriptions, emails, URLs, phone numbers (grouped or compact E.164 like `+15551234567`; dates/times and ticket numbers are kept), client names (case-sensitive for names under 3 characters) and known person names become `<EMAIL>`, `<URL>`, `<PHONE>`, `<CLIENT>`, `<PERSON>`; then any capitalized word not in the versioned allowlist `timesheet_ml/data/allowed_words.txt` becomes `<NAME>`. `department` is free text in the app, so only allowlisted categories are exported; anything else becomes `Other`. The build fails if any identifier remains, a department is outside the allowlist, or a `client_key` spans two users.
4. **Split**: time-based on whole days (train < validation < test, no shared dates).
5. **Label**: `hours` = actual hours capped at the train-split p99 (fit on train only), `hours_raw` = uncapped, `duration_bucket` = bucketed `hours`.

Known names come from the users' and client contacts' email local parts (`alice.smith@...` → `alice`, `smith`), client names, a `--person-names-file` denylist, and honorifics (`Dr. Ramirez`). To avoid holdout leakage, each split's vocabulary is fit on that split and earlier ones only, so a client first seen in test never changes training text. Unknown names are caught by the capitalized-word allowlist rule (`Jane Synthetic` → `<NAME> <NAME>`), so some ordinary capitalized words are over-redacted; an unknown name typed in lowercase is not detected, which is one reason real-data export stays off.

Dependencies: `requirements.txt` holds the direct pins and `requirements.lock` the full hashed tree (regenerate with `pip-compile --generate-hashes --strip-extras --allow-unsafe --output-file=requirements.lock requirements.txt`). Coverage: `.venv/bin/python -m pytest --cov=timesheet_ml`.

## Tests

```bash
cd ml && .venv/bin/python -m pytest && .venv/bin/ruff check . && .venv/bin/ruff format --check .
```
