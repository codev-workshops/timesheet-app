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
   - Validation metrics (`model`, `mae`, `rmse`, `n_train`, `n_test`) are printed as JSON and saved to `ml/artifacts/<model>/metrics.json`.
3. **Select best model**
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
| `--alpha` | `ridge` | `1.0` | L2 regularization strength |
| `--n-estimators` | `random_forest`, `gradient_boosting` | `100` | Number of trees |
| `--max-depth` | `random_forest`, `gradient_boosting` | `None` (RF) / `3` (GB) | Maximum tree depth |
| `--learning-rate` | `gradient_boosting` | `0.1` | Shrinkage factor per boosting stage |
| `--max-tfidf-features` | All | `200` | Maximum TF-IDF vocabulary size |
| `--test-size` | All | `0.2` | Validation split fraction |
| `--random-state` | All | `42` | Reproducible split and estimator seed |
| `--out-dir` | All | `ml/artifacts/<model>` | Output directory for `model.json` and `metrics.json` |
