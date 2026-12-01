# Timesheet ML: dataset & feature pipeline

Builds a clean, pseudonymized, versioned dataset of task descriptions and actual durations from `work_entries` (joined with `clients`), and transforms records into model inputs through a single serializable scikit-learn `Pipeline`.

## Setup

```bash
cd ml
python3 -m venv .venv && .venv/bin/pip install --require-hashes -r requirements.lock
# Optional, for PostgreSQL sources: .venv/bin/pip install psycopg2-binary
# Optional, for dense embeddings: .venv/bin/pip install sentence-transformers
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
3. **Pseudonymize**: HMAC-SHA256 `user_key` (email), `client_key` (user email + client id, so the same company under two users never shares a key), `record_id`. In descriptions, emails, URLs, phone numbers (any run of 7+ digits joined by spaces, dots, dashes, slashes or parentheses, e.g. `07700 900123`, `(555)1234567`, `+15551234567`; dates, times and short ticket numbers are kept), client names (case-sensitive for names under 3 characters) and known person names become `<EMAIL>`, `<URL>`, `<PHONE>`, `<CLIENT>`, `<PERSON>`; then any remaining word that looks like a name becomes `<NAME>` (see below). The data card's `privacy.placeholder_counts` measures how much was redacted. `department` is free text in the app, so only allowlisted categories are exported; anything else becomes `Other`. The build fails if any identifier remains, a department is outside the allowlist, or a `client_key` spans two users.
4. **Split**: time-based on whole days (train < validation < test, no shared dates).
5. **Label**: `hours` = actual hours capped at the train-split p99 (fit on train only), `hours_raw` = uncapped, `duration_bucket` = bucketed `hours`.

Known names come from the users' and client contacts' email local parts (`alice.smith@...` → `alice`, `smith`), client names, a `--person-names-file` denylist, and honorifics (`Dr. Ramirez`). To avoid holdout leakage, each split's vocabulary is fit on that split and earlier ones only, so a client first seen in test never changes training text. Unknown names are detected heuristically from three versioned word lists in `timesheet_ml/data/`:
- `name_lexicon.txt`: common given names and surnames, redacted in any case (`jane synthetic reviewed` → `<NAME> <NAME> reviewed`). Entries marked `~` are also ordinary words (`May`, `Grace`, `will`) and are redacted only after a contact cue (`ask`, `cc`, `ping`, `with`...), before a capitalized surname, or when capitalized mid-sentence outside Title Case text.
- `allowed_words.txt` (task vocabulary) and `english_words.txt` (common English words from wordfreq): a capitalized word in neither is redacted (`Notes from Zyxwvut`), so `Triage Elasticsearch Regression` is kept.
- The word right after a detected name is redacted unless it is a task word (or, lowercase, a common word), which catches surnames.

A lowercase name outside the lexicon, or an ordinary-word name at the start of a sentence, can still pass; this residual risk is one reason real-data export stays off until the COD-19 review. The final check is looser than the scrubber (any `@`, `://`, domain, 7+ digits joined by any punctuation except commas, or a detected name) and fails the build.

Dependencies: `requirements.txt` holds the direct pins and `requirements.lock` the full hashed tree (regenerate with `pip-compile --generate-hashes --strip-extras --allow-unsafe --output-file=requirements.lock requirements.txt`). Coverage: `.venv/bin/python -m pytest --cov=timesheet_ml`.

## Feature pipeline (COD-9)

`timesheet_ml.features` turns COD-8 dataset frames or minimal serving dicts into model inputs via one serializable `sklearn.pipeline.Pipeline`:

```python
from sklearn.linear_model import Ridge
from timesheet_ml.features import FeatureConfig, build_model_pipeline, load_pipeline, save_pipeline

pipe = build_model_pipeline(Ridge(alpha=1.0), FeatureConfig())
pipe.fit(train_df, train_df["hours"])
save_pipeline(pipe, "artifacts/models/duration_pipeline.joblib")

serving_pipe = load_pipeline("artifacts/models/duration_pipeline.joblib")
preds = serving_pipe.predict([{"description": "Fix COD-9 billing bug", "date": "2025-05-01"}])
```

- **Text normalization (`TextNormalizer`)**: Unicode NFKC, control-char stripping, `None`/`NaN`/`pd.NA`/`pd.NaT` → `""`, 1000-char max truncation (never slicing a COD-8 placeholder mid-token), COD-8 PII placeholder preservation (`<EMAIL>`, `<NAME>`, ... → `tok_*`), ticket IDs (`COD-9`, `#166` → `tok_ticket`), numbers/dates (`tok_num`, keeping `v2`/`oauth2`), lowercasing, punctuation removal, and English stop words.
- **Text vectorization**: Word TF-IDF `(1, 2)` + char-wb TF-IDF `(3, 5)` via `SafeTfidfVectorizer` (explicit 0-column sparse fallback if an entire training corpus normalizes to empty), plus optional `SentenceEmbeddingTransformer` (`all-MiniLM-L6-v2`) when `FeatureConfig(use_embeddings=True)` (`sentence-transformers` is intentionally outside the default hashed lockfile and imported lazily only when enabled).
- **Auxiliary features**: tenant-scoped `client_key` one-hot, COD-8 allowlisted `department` one-hot, `weekday` one-hot (derived from `date` via COD-8's UTC/epoch-ms contract if omitted) + missing indicator, scaled description stats (chars, log chars, tokens, avg token length, has_ticket, has_number), and strictly-chronological, tenant-scoped `UserHistoricalMeanEncoder` (aggregates only strictly earlier UTC training days `train_date < date` per `user_key`, excluding same-day ties and future rows; uses a target-independent constant `prior`, default `0.0`, with zero cross-tenant pooling; invalid supplied dates explicitly cold-start `(prior, 0.0)` while omitted serving dates use frozen training history).

## COD-10 synthetic training

From the repository root, with the locked ML dependencies installed:

```sh
ml/.venv/bin/python ml/generate_data.py
ml/.venv/bin/python ml/train.py
```

`train.py` builds the deterministic COD-8 synthetic splits if run on its own, searches COD-9-based models, and writes `REPORT.md` and a versioned model with metadata. It cannot take a database URL. Use `--output-dir` and `--report` for exploratory runs outside the checked-in evidence paths. See the [experiment report](REPORT.md) and [model card](MODEL_CARD.md) for results, usage and limits.

## Tests

```bash
cd ml && .venv/bin/python -m pytest && .venv/bin/ruff check . && .venv/bin/ruff format --check .
```
