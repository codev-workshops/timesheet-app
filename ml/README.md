# Timesheet ML: training dataset

Builds a clean, pseudonymized, versioned dataset of task descriptions and actual durations from `work_entries` (joined with `clients`) for the task-duration model.

## Setup

```bash
cd ml
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
# Optional, for PostgreSQL sources: .venv/bin/pip install psycopg2-binary
```

## Usage

```bash
# Synthetic data (local dev / CI) – no real data or key needed
.venv/bin/python -m timesheet_ml.data.build_dataset --synthetic --seed 42

# Real data (SQLite file or PostgreSQL); the key is required and never written to artifacts
export TIMESHEET_ML_PSEUDONYM_KEY=...   # keep in a secret manager; same key => same pseudonyms
.venv/bin/python -m timesheet_ml.data.build_dataset --db-url sqlite:///path/to/timesheet.sqlite
.venv/bin/python -m timesheet_ml.data.build_dataset --db-url postgresql://user@host:5432/timesheet

# Write a synthetic SQLite DB with the backend schema (to exercise the extraction path)
.venv/bin/python -m timesheet_ml.data.synthetic --out synthetic.sqlite --seed 42
```

Useful options: `--start-date/--end-date`, `--user-email` (repeatable), `--val-frac/--test-frac` or `--val-start/--test-start`, `--min-description-chars`, `--outlier-quantile`, `--formats csv,parquet`, `--version`. Run with `--help` for all.

Note: the backend uses an in-memory SQLite DB by default, so real exports need a persistent DB (file-based SQLite or PostgreSQL).

## Output

`ml/artifacts/datasets/<version>/` (gitignored):

- `train|validation|test.csv` and `.parquet`
- `data_card.json` / `data_card.md`: row counts, cleaning stats, hours distribution, duration buckets, description length stats, departments, split boundaries, file SHA-256s

`<version>` defaults to `v<schema>-<content hash>`, so identical inputs and settings give the same version and byte-identical files.

## Pipeline

1. **Extract**: one parameterized query (`?` / `%s` placeholders, optional user filter bound as parameters); clients joined on `id` and `user_email`.
2. **Clean**: normalize dates (ISO strings or epoch ms written by node-sqlite3), drop invalid hours (`<= 0` or `> 24`), empty descriptions, and short ones (< 10 chars or < 2 tokens). Then dedupe on user, client, date, description (case-insensitive) and hours.
3. **Pseudonymize**: HMAC-SHA256 `user_key` (email), `client_key` (normalized client name), `record_id`. Emails, URLs, phone numbers and client names in descriptions are replaced. The build fails if any remain.
4. **Split**: time-based on whole days (train < validation < test, no shared dates).
5. **Label**: `hours` = actual hours capped at the train-split p99 (fit on train only), `hours_raw` = uncapped, `duration_bucket` = bucketed `hours`.

Limitation: free-text scrubbing does not detect people's names written in descriptions.

## Tests

```bash
cd ml && .venv/bin/python -m pytest
```
