# Work-Entry Hours ML Evaluation Harness

Offline evaluation harness for a baseline `LinearRegression` model predicting timesheet work-entry `hours`.

## Setup

```bash
pip install -r ml/evaluation/requirements.txt
```

## Quick Start (with Synthetic Sample Data)

Because the app's runtime SQLite database is in-memory (`backend/src/database/init.js`), you can generate a realistic fixture file (CSV, JSON, or SQLite) and run the harness end-to-end:

```bash
python ml/evaluation/sample_data.py --output ml/evaluation/output/sample_work_entries.csv --format csv --rows 400 --seed 42
python ml/evaluation/run_evaluation.py --data ml/evaluation/output/sample_work_entries.csv
```

To test with a SQLite file instead:

```bash
python ml/evaluation/sample_data.py --output ml/evaluation/output/sample.db --format sqlite --rows 400 --seed 42
python ml/evaluation/run_evaluation.py --data ml/evaluation/output/sample.db
```

## Supported Data Sources

Pass any of the following to `--data <path>` (format is inferred from the file extension or overridden via `--format`):

1. **SQLite (`.db`, `.sqlite`, `.sqlite3`)**: Queries `work_entries` left-joined with `clients` on `work_entries.client_id = clients.id`, matching the schema in `backend/src/database/init.js`.
2. **CSV (`.csv`)**: Export of work entries joined with client metadata (`hours`, `date`, `description`, `client_id`, `department`, `client_name`/`name`).
3. **JSON (`.json`)**: Either a JSON array of joined records, or a JSON object `{"work_entries": [...], "clients": [...]}` which the loader joins on `client_id = id`.

## Project Type / Category Derivation

The database schema has no dedicated project-type column:

- **Client segment** defaults to `clients.department` (`--segment-column department`).
- **Project type** defaults to `project_type` (`--category-column project_type`), derived via keyword matching on `description` (`--category-source description`).
- You can derive project type from another field such as `client_name`:
  ```bash
  python ml/evaluation/run_evaluation.py --data data.csv --category-source client_name --category-mode direct
  ```
- Or provide a custom JSON keyword mapping (`{"category_name": ["kw1", "kw2"]}`):
  ```bash
  python ml/evaluation/run_evaluation.py --data data.csv --category-keywords keywords.json
  ```

## CLI Options

| Flag | Default | Description |
|---|---|---|
| `--data` | *(required)* | Path to SQLite, CSV, or JSON data source |
| `--format` | auto | Explicit format: `sqlite`, `csv`, or `json` |
| `--output-dir` | `ml/evaluation/output` | Output directory for reports |
| `--train-ratio` | `0.70` | Training split ratio |
| `--val-ratio` | `0.15` | Validation split ratio |
| `--test-ratio` | `0.15` | Test split ratio |
| `--seed` | `42` | Random seed for deterministic splits |
| `--segment-column` | `department` | Column for client segment breakdown |
| `--category-column` | `project_type` | Column name for project type breakdown |
| `--category-source` | `description` | Column used to derive project type |
| `--category-mode` | `auto` | Derivation mode: `auto`, `keywords`, or `direct` |
| `--category-keywords` | built-in | Path to custom JSON keyword mapping |
| `--bias-threshold` | `0.5` | `\|mean_signed_error\|` threshold (hours) for bias flags |
| `--bias-alpha` | `0.05` | Significance level for t-test and sign test |
| `--min-group-size` | `5` | Minimum samples in a group for statistical test flags |
| `--eval-split` | `test` | Split for per-segment & bias breakdown: `test`, `val`, or `all` |

## Outputs

Running `run_evaluation.py` writes two files to `--output-dir` (default `ml/evaluation/output/`):

- **`metrics_report.json`** — Machine-readable report containing:
  - `config` and `data_summary` (raw/cleaned row counts, dropped rows, feature lists)
  - `split_metrics`: `rmse`, `mae`, `r2`, `mean_actual`, `mean_predicted`, `mean_signed_error` for `train`, `val`, and `test`
  - `per_segment_metrics`: breakdown by `client_segment` (`department`) and `project_type`
  - `bias_analysis`: per-group mean signed error (`predicted - actual`), direction (`over-prediction` / `under-prediction`), one-sample t-test and two-sided sign test p-values, and `flagged_groups`
- **`summary.md`** — Human-readable Markdown tables for per-split metrics, per-segment comparisons, and explicit bias findings.

## Running Tests

```bash
pytest ml/evaluation/tests/
```
