# timesheet_serving (COD-11)

Private FastAPI inference service for the COD-10 tenant duration models. **Synthetic data only.**

Routes: `POST /predict`, `GET /health`, `GET /model-info`. Docs routes are off unless
`ML_SERVING_ENABLE_DOCS=true`. Consumer contract: [`contract/CONTRACT.md`](contract/CONTRACT.md).

## Configuration

| Variable | Default | Notes |
| --- | --- | --- |
| `ML_SERVICE_JWT_SECRET` | — | ≥ 32 bytes; missing/short → health 503 `auth_misconfigured` |
| `TIMESHEET_ML_PSEUDONYM_KEY` | — | Required, no fallback; missing → 503 `pseudonym_misconfigured` |
| `ML_MODEL_ROOT` | `/app/models` | Read-only mount |
| `ML_MODEL_DIR` | `""` (the root) | Must resolve inside `ML_MODEL_ROOT` |
| `ML_MODEL_SHA256` | — | Bundle pin from promotion config: `SHA256("timesheet-ml-bundle-v1\0" ‖ SHA256(model.joblib) ‖ SHA256(metadata.json))`, checked before metadata is parsed or `joblib.load` |
| `ML_RATE_LIMIT_PER_TENANT` / `ML_RATE_LIMIT_AUTH_FAIL_PER_IP` | 60 / 20 | Per fixed 60 s window |
| `ML_INFERENCE_MAX_WORKERS` / `ML_INFERENCE_TIMEOUT_MS` | 2 / 1000 | Full pool or deadline → 503 `timeout` |

Secrets come from the environment or a secret store; never commit them (`.env.example` has placeholders).

## Develop and test (from `ml/`)

```bash
python -m venv .venv-serving && .venv-serving/bin/pip install --require-hashes -r serving/requirements.lock
.venv-serving/bin/python -m pytest --cov=timesheet_serving --cov-fail-under=90   # training + serving suites
PYTHONPATH=.:serving .venv-serving/bin/python serving/scripts/latency.py          # AC-10, p95 < 100 ms
PYTHONPATH=.:serving .venv-serving/bin/python -m timesheet_serving.contract       # regenerate openapi.json
bash serving/scripts/compose_smoke.sh                                             # T38 Compose harness
PYTHONPATH=.:serving .venv-serving/bin/python -m timesheet_serving.artifact models/cod10-01f21ac1f5b4  # bundle pin (promotion only)
```

Re-lock after changing `serving/requirements.txt`:
`pip-compile --generate-hashes --allow-unsafe --strip-extras -o serving/requirements.lock serving/requirements.txt`.

## Compose harness

`serving/compose.yml` runs the existing backend and `ml-serving` on an `internal: true` network with the pinned
bundle mounted read-only and no ML host port. The backend reaches the service at `ML_SERVICE_URL=http://ml-serving:8000`.
