# Duration Prediction Pipeline

Pure-JS duration estimation for `timesheet-app` work entries, trained offline with scikit-learn and exported to a self-contained JSON artifact (`model.json`) so the Express backend performs inference with zero Python runtime dependency.

## Architecture: Dump -> Train -> Export -> Select -> Serve

1. **Dump training data (Node)**
   - Script: `scripts/dump-work-entries.js` (`cd backend && DATABASE_PATH=/path/to/timesheet.db npm run dump:training-data`).
   - Joins `work_entries` with `clients` (no schema changes) and writes JSONL to `ml/data/work_entries.jsonl`.
   - **`:memory:` limitation:** The default dev backend (`backend/src/database/init.js`) opens an in-memory SQLite database (`:memory:`), which cannot be opened by an external script. Run the dump against a file-backed deployment (e.g., Docker with `DATABASE_PATH` via `docker/overrides/database/init.js`) or a copied `.db` file.
2. **Train & export candidate models (Python)**
   - Install dependencies: `pip install -r ml/requirements.txt`.
   - Run `ml/train.py` for each candidate model (`ridge`, `random_forest`, `gradient_boosting`).
   - Because scikit-learn `Pipeline` + `ColumnTransformer` + `TfidfVectorizer` cannot be exported directly via `m2cgen`, `ml/train.py` exports a self-contained `ml/artifacts/<model>/model.json` containing:
     - Fitted preprocessing state (one-hot category lists, TF-IDF vocabulary, IDF weights, tokenizer settings).
     - Regressor parameters (plain coefficient arrays for Ridge, or serialized decision-tree arrays for Random Forest and Gradient Boosting).
     - Feature ordering and schema version metadata.
   - Validation metrics (`model`, `split`, `mae`, `rmse`, `baseline_mae`, `baseline_rmse`, `n_train`, `n_test`) are printed as JSON and saved to `ml/artifacts/<model>/metrics.json` under `overall`, `baseline`, and `segments`, while preserving the top-level flat fields for backward compatibility with `ml/artifacts/best.json` selection.
3. **Evaluate & select best model**
   - Run `ml/evaluate.py` across candidate `metrics.json` files to inspect overall metrics, deltas against the naive category-mean baseline, worst-performing segments, and low-sample segments (`n < 10` by default).
   - Compare `ml/artifacts/*/metrics.json` by validation MAE (tie-break: lower RMSE, then simpler model: `ridge` < `random_forest` < `gradient_boosting`).
   - Copy the winning artifact to `ml/artifacts/best/model.json` and record the selection in `ml/artifacts/best.json`.
4. **Serve in pure JS (Express)**
   - `backend/src/ml/durationModel.js` loads `ml/artifacts/best/model.json` at startup (overridable via `ML_MODEL_PATH`), replicates tokenization, TF-IDF, one-hot encoding, and date feature extraction in JS, and evaluates the exported regressor with no Python dependency and no `eval`/`Function`.
   - `GET /api/predict-duration` (authenticated via `authenticateUser`) returns `{ "estimatedHours": <number> }` rounded to 2 decimals, or `503 { "error": "Model not available" }` if no model is loaded.

## Features

| Feature | Source | Encoding | Missing Value Handling |
|---|---|---|---|
| `client_id` | `work_entries.client_id` | One-hot (stringified IDs) | Ignored if unseen |
| `client_department` | `clients.department` (via join) | One-hot | Filled with `"unknown"` |
| `category` | `work_entries.category` | One-hot | Filled with `"uncategorized"` |
| `day_of_week` | `work_entries.date` | Numeric (`0` = Mon ... `6` = Sun) | Defaults to today at inference |
| `month` | `work_entries.date` | Numeric (`1` ... `12`) | Defaults to today at inference |
| `description` + `summary` | `work_entries.description`, `work_entries.summary` | TF-IDF (lowercase, `(?u)\b\w\w+\b`, L2 norm) | Filled with `""` |

## CLI Usage & Hyperparameters

```bash
python3 ml/train.py \
  --data ml/data/work_entries.jsonl \
  --model ridge \
  --split chronological \
  --alpha 1.0 \
  --max-tfidf-features 200 \
  --test-size 0.2 \
  --random-state 42 \
  --out-dir ml/artifacts/ridge
```

| Flag | Applies To | Default | Description |
|---|---|---|---|
| `--data` | All | `ml/data/work_entries.jsonl` | Input JSONL dataset |
| `--model` | All | *(required)* | `ridge`, `random_forest`, or `gradient_boosting` |
| `--split` | All | `chronological` | Train/test split strategy: `chronological` or `random` |
| `--alpha` | `ridge` | `1.0` | L2 regularization strength |
| `--n-estimators` | `random_forest`, `gradient_boosting` | `100` | Number of trees |
| `--max-depth` | `random_forest`, `gradient_boosting` | `None` (RF) / `3` (GB) | Maximum tree depth |
| `--learning-rate` | `gradient_boosting` | `0.1` | Shrinkage factor per boosting stage |
| `--max-tfidf-features` | All | `200` | Maximum TF-IDF vocabulary size |
| `--test-size` | All | `0.2` | Validation split fraction |
| `--random-state` | All | `42` | Reproducible split and estimator seed |
| `--out-dir` | All | `ml/artifacts/<model>` | Output directory for `model.json` and `metrics.json` |

## Chronological Split Rationale

By default (`--split chronological`), `ml/train.py` sorts work entries by `date` (stable mergesort) and holds out the most recent `--test-size` fraction as the test set instead of a random split.

- **Prevents temporal leakage:** A random split mixes entries from the same project sprint, client initiative, or month into both train and test, producing overly optimistic MAE/RMSE.
- **Mirrors production inference:** Duration predictions are always made on future work entries given past history; a chronological holdout evaluates forward generalization and exposes drift across months or new work patterns.
- Pass `--split random` when you specifically want to reproduce the legacy random split behavior.

## Baseline & Segment Metrics

Each `ml/artifacts/<model>/metrics.json` records:

- **`overall`**: Overall validation `mae`, `rmse`, `n_train`, and `n_test` (also mirrored as top-level flat fields for backward compatibility with `ml/artifacts/best.json` selection).
- **`baseline`**: A naive category-mean baseline that predicts each test entry's hours as the mean training hours for its `category` (falling back to the global training mean for unseen categories), with its `mae` and `rmse`.
- **`segments`**: Per-segment `mae`, `rmse`, and sample count `n` grouped by:
  - `client_id`
  - `client_department`
  - `category`
  - `month` (`YYYY-MM` derived from `date`)

## Evaluation & Comparison Reports (`ml/evaluate.py`)

`ml/evaluate.py` loads one or more `metrics.json` files and renders a Markdown comparison report with overall metrics, deltas against the naive baseline, best-model selection, and per-model segment breakdowns flagging worst-performing segments (`WORST`) and low-sample segments (`LOW_N (<min-n)`):

```bash
# Auto-discover ml/artifacts/*/metrics.json (excluding best)
python3 ml/evaluate.py

# Compare specific runs and write ml/artifacts/<model>/report.md per model
python3 ml/evaluate.py \
  ml/artifacts/ridge/metrics.json \
  ml/artifacts/random_forest/metrics.json \
  ml/artifacts/gradient_boosting/metrics.json \
  --min-n 10 \
  --top-worst 3 \
  --write-reports
```

| Flag | Default | Description |
|---|---|---|
| `metrics_files` | `ml/artifacts/*/metrics.json` | One or more `metrics.json` paths to compare |
| `--min-n` | `10` | Flag segments with test count `n` below this threshold |
| `--top-worst` | `3` | Number of highest-MAE segments to highlight per model |
| `--write-reports` | `false` | Emit `report.md` alongside each loaded `metrics.json` |
| `--out` | *(stdout only)* | Write the combined comparison Markdown report to a file |

## LLM Categorizer Evaluation (`scripts/eval-categorizer.js`)

`scripts/eval-categorizer.js` evaluates `backend/src/services/llmCategorizer.js` (`categorizeEntry`) against a labeled JSONL fixture (`ml/data/categorizer_eval.jsonl` with `description`, `client_name`, and `expected_category`) and prints overall accuracy, per-category precision/recall, and a confusion breakdown.

Consistent with `backend/src/services/llmCategorizer.js`, the harness never logs `LLM_API_KEY` or raw model output.

```bash
# Exercise fallback path only (no network calls, ignores LLM_API_KEY)
node scripts/eval-categorizer.js --no-llm

# Evaluate against a configured OpenAI-compatible endpoint
LLM_API_KEY=... node scripts/eval-categorizer.js

# Or via backend npm script, with optional JSON output
cd backend && npm run eval:categorizer -- --no-llm --json
```
