"""Train, calibrate and evaluate duration regressors on the COD-8 synthetic dataset."""

from __future__ import annotations

import hashlib
import io
import json
import platform
from dataclasses import asdict, dataclass
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
import sklearn
from scipy.sparse import issparse
from sklearn.compose import TransformedTargetRegressor
from sklearn.decomposition import TruncatedSVD
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.linear_model import Ridge
from sklearn.model_selection import GridSearchCV, TimeSeriesSplit
from sklearn.pipeline import Pipeline, make_pipeline
from sklearn.preprocessing import FunctionTransformer
from threadpoolctl import threadpool_limits

from .data.build_dataset import BuildConfig, build_dataset
from .data.synthetic import SyntheticConfig
from .features.pipeline import FeatureConfig, build_model_pipeline, get_feature_names

INPUT_SCHEMA = {
    "description": "string: scrubbed task description",
    "client_key": "optional string: tenant-scoped COD-8 client pseudonym",
    "department": "optional string: COD-8 allowlisted category",
    "weekday": "optional integer: 0–6, Monday is 0",
    "date": "optional string: YYYY-MM-DD",
    "user_key": "optional string: COD-8 user pseudonym",
}
TARGET = "hours"
MIN_HOURS = 0.25
MAX_HOURS = 24.0
STEP_HOURS = 0.25
TOLERANCE_HOURS = 0.5
INTERVAL_LEVEL = 0.90
CV_FOLDS = 3
MIN_TRAIN_ROWS = 24
SVD_COMPONENTS = 24
COLD_START_HOURS = 1.0
FULL_RANGE_RADIUS = MAX_HOURS - MIN_HOURS
TENANT_MODEL = "tenant_models"
VALIDATION_START = "2025-09-17"
TEST_START = "2025-11-11"
MAE_IMPROVEMENT_TARGET = 0.20
FEATURE_CONFIG = FeatureConfig(word_max_features=256, char_max_features=256)


def round_hours(values) -> np.ndarray:
    bounded = np.clip(np.asarray(values, dtype=float), MIN_HOURS, MAX_HOURS)
    return np.floor(bounded / STEP_HOURS + 0.5) * STEP_HOURS


def predict_hours(model, features) -> np.ndarray:
    return round_hours(model.predict(features))


@dataclass(frozen=True)
class TenantModel:
    pipeline: Pipeline | None
    fallback_hours: float
    radius_hours: float

    def predict(self, features) -> np.ndarray:
        if self.pipeline is not None:
            return self.pipeline.predict(features)
        return np.full(1 if isinstance(features, dict) else len(features), self.fallback_hours)


def load_tenant_models(path: Path | str) -> dict[str, TenantModel]:
    models = joblib.load(path)
    if not isinstance(models, dict) or not all(isinstance(model, TenantModel) for model in models.values()):
        raise ValueError("Expected an offline tenant model bundle")
    return models


def prediction_bounds(predicted_hours, radius_hours: float) -> tuple[np.ndarray, np.ndarray]:
    low = np.floor((np.asarray(predicted_hours) - radius_hours) / STEP_HOURS) * STEP_HOURS
    high = np.ceil((np.asarray(predicted_hours) + radius_hours) / STEP_HOURS) * STEP_HOURS
    return np.clip(low, MIN_HOURS, MAX_HOURS), np.clip(high, MIN_HOURS, MAX_HOURS)


def residual_radius(actual_hours, predicted_hours) -> float:
    errors = np.abs(np.asarray(actual_hours) - np.asarray(predicted_hours))
    rank = min(len(errors), int(np.ceil((len(errors) + 1) * INTERVAL_LEVEL)))
    return float(np.partition(errors, rank - 1)[rank - 1])


def metrics(actual_hours, predicted_hours) -> dict:
    actual = np.asarray(actual_hours, dtype=float)
    predicted = np.asarray(predicted_hours, dtype=float)
    error = np.abs(actual - predicted)
    cent_error = np.abs(np.rint(actual * 100) - np.rint(predicted * 100))
    return {
        "count": len(actual),
        "mae_hours": float(np.mean(error)),
        "rmse_hours": float(np.sqrt(np.mean(error**2))),
        "mape_pct": float(100 * np.mean(error / actual)),
        "within_half_hour_rate": float(np.mean(cent_error <= TOLERANCE_HOURS * 100)),
    }


def baseline_predictions(train: pd.DataFrame, test: pd.DataFrame) -> dict[str, np.ndarray]:
    user_mean = test["user_key"].map(train.groupby("user_key")[TARGET].mean()).fillna(COLD_START_HOURS)
    client_mean = train.groupby(["user_key", "client_key"])[TARGET].mean()
    estimates = {
        "global_mean": np.full(len(test), train[TARGET].mean()),
        "per_user_mean": user_mean,
        "per_client_mean": client_mean.reindex(pd.MultiIndex.from_frame(test[["user_key", "client_key"]]))
        .set_axis(test.index)
        .fillna(user_mean),
    }
    return {name: round_hours(values) for name, values in estimates.items()}


def date_folds(dates: pd.Series):
    ordered = np.sort(dates.unique())
    for train, validation in TimeSeriesSplit(n_splits=CV_FOLDS).split(ordered):
        yield np.flatnonzero(dates.isin(ordered[train])), np.flatnonzero(dates.isin(ordered[validation]))


def _dense(features):
    return features.toarray() if issparse(features) else features


def _candidates(seed: int):
    boosting = HistGradientBoostingRegressor(random_state=seed, early_stopping=False)
    return {
        "ridge_tfidf": (Ridge(solver="lsqr"), {"alpha": [0.01, 0.1, 1.0]}),
        "gbm_tfidf": (
            make_pipeline(FunctionTransformer(_dense), boosting),
            {"histgradientboostingregressor__max_leaf_nodes": [7, 15]},
        ),
        "gbm_svd_embeddings": (
            make_pipeline(TruncatedSVD(n_components=SVD_COMPONENTS, random_state=seed), boosting),
            {"histgradientboostingregressor__max_leaf_nodes": [7, 15]},
        ),
    }


def _negative_mae(model, X, y) -> float:
    return -float(np.mean(np.abs(np.asarray(y) - predict_hours(model, X))))


def _select_model(train: pd.DataFrame, seed: int):
    X, y = train[list(INPUT_SCHEMA)], train[TARGET]
    folds = list(date_folds(X["date"]))
    min_fold_rows = min(len(fit) for fit, _ in folds)
    results = {}
    models = {}
    for name, (estimator, parameters) in _candidates(seed).items():
        if name == "gbm_svd_embeddings" and min_fold_rows < SVD_COMPONENTS:
            continue
        # Transform the regression target, not the target-derived COD-9 history feature.
        regressor = TransformedTargetRegressor(regressor=estimator, func=np.log1p, inverse_func=np.expm1)
        search = GridSearchCV(
            build_model_pipeline(regressor, FEATURE_CONFIG),
            {f"model__regressor__{param}": values for param, values in parameters.items()},
            cv=folds,
            scoring=_negative_mae,
            error_score="raise",
        )
        search.fit(X, y)
        results[name] = {
            "mae_hours": -float(search.best_score_),
            "parameters": {key.removeprefix("model__regressor__"): value for key, value in search.best_params_.items()},
        }
        models[name] = search.best_estimator_
    winner = min(results, key=lambda name: results[name]["mae_hours"])
    return winner, models[winner], results


def fit_tenant_models(train: pd.DataFrame, validation: pd.DataFrame, seed: int) -> tuple[dict[str, TenantModel], dict]:
    models = {}
    evidence = {}
    validation_by_tenant = {tenant: rows for tenant, rows in validation.groupby("user_key")}
    with threadpool_limits(limits=1):
        for tenant, rows in train.groupby("user_key", sort=True):
            mean = float(rows[TARGET].mean())
            local_validation = validation_by_tenant.get(tenant)
            if len(rows) < MIN_TRAIN_ROWS or rows["date"].nunique() <= CV_FOLDS:
                winner, pipeline, results = "tenant_mean", None, {}
            else:
                winner, pipeline, results = _select_model(rows, seed)
            model = TenantModel(pipeline, mean, FULL_RANGE_RADIUS)
            if local_validation is not None:
                radius = residual_radius(
                    local_validation[TARGET], predict_hours(model, local_validation[list(INPUT_SCHEMA)])
                )
                model = TenantModel(pipeline, mean, radius)
            models[tenant] = model
            evidence[tenant] = {
                "estimator": winner,
                "training_rows": len(rows),
                "validation_rows": 0 if local_validation is None else len(local_validation),
                "cross_validation": results,
                "radius_hours": model.radius_hours,
                "transformed_features": [] if pipeline is None else get_feature_names(pipeline),
            }
    return models, evidence


def predict_offline(models: dict[str, TenantModel], rows: pd.DataFrame) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    cold_start = TenantModel(None, COLD_START_HOURS, FULL_RANGE_RADIUS)
    predictions, lower, upper = (np.empty(len(rows)) for _ in range(3))
    with threadpool_limits(limits=1):
        for tenant, indices in rows.groupby("user_key", dropna=False).indices.items():
            model = models.get(tenant, cold_start)
            predictions[indices] = predict_hours(model, rows.iloc[indices][list(INPUT_SCHEMA)])
            lower[indices], upper[indices] = prediction_bounds(predictions[indices], model.radius_hours)
    return predictions, lower, upper


def evaluate(train, test, models: dict[str, TenantModel]) -> dict:
    predictions, lower, upper = predict_offline(models, test)
    actual = test[TARGET].to_numpy()
    scores = {
        name: metrics(actual, estimate)
        for name, estimate in {**baseline_predictions(train, test), TENANT_MODEL: predictions}.items()
    }
    user_mae = scores["per_user_mean"]["mae_hours"]
    return {
        "test_metrics": scores,
        "test_mae_improvement": (user_mae - scores[TENANT_MODEL]["mae_hours"]) / user_mae,
        "test_by_client": {
            client: metrics(actual[indices], predictions[indices])
            for client, indices in test.groupby("client_key", sort=True).indices.items()
        },
        "interval": {
            "nominal_coverage": INTERVAL_LEVEL,
            "test_coverage": float(np.mean((actual >= lower) & (actual <= upper))),
            "test_mean_width_hours": float(np.mean(upper - lower)),
        },
    }


def _metrics_table(rows: dict) -> list[str]:
    return [
        "| Name | Count | MAE (h) | RMSE (h) | MAPE | Within ±0.5h |",
        "|---|---:|---:|---:|---:|---:|",
        *(
            f"| `{name}` | {m['count']} | {m['mae_hours']:.4f} | {m['rmse_hours']:.4f} | "
            f"{m['mape_pct']:.2f}% | {m['within_half_hour_rate']:.2%} |"
            for name, m in rows.items()
        ),
    ]


def _report(metadata: dict) -> str:
    interval = metadata["interval"]
    improvement = metadata["test_mae_improvement"]
    status = "met" if improvement >= MAE_IMPROVEMENT_TARGET else "not met"
    lines = [
        "# COD-10 duration-model experiment",
        "",
        f"- Dataset: `{metadata['dataset_version']}`, {metadata['dataset_source']}.",
        f"- Selected models: one per tenant (`{metadata['version']}`).",
        f"- Holdouts: validation from {metadata['split']['val_start']}; test from {metadata['split']['test_start']}.",
        "- Reproduce: `python ml/generate_data.py && python ml/train.py` with the locked ML environment.",
        "",
        f"## Expanding-window cross-validation ({CV_FOLDS} folds, training dates only)",
        "",
        "| Tenant | Candidate | CV MAE (h) | Best parameters | Selected |",
        "|---|---|---:|---|---|",
    ]
    for tenant, fit in metadata["tenants"].items():
        winner = fit["estimator"]
        if not fit["cross_validation"]:
            lines.append(f"| `{tenant}` | `{winner}` | — | — | yes |")
        for name, result in fit["cross_validation"].items():
            selected = "yes" if name == winner else ""
            params = json.dumps(result["parameters"], sort_keys=True)
            lines.append(f"| `{tenant}` | `{name}` | {result['mae_hours']:.4f} | `{params}` | {selected} |")
    lines += [
        "",
        "## Held-out test (COD-8 capped `hours`)",
        "",
        *_metrics_table(metadata["test_metrics"]),
        "",
        f"MAE improvement vs per-user mean: **{improvement:.2%}** (≥{MAE_IMPROVEMENT_TARGET:.0%} goal {status}).",
        "",
        f"The {interval['nominal_coverage']:.0%} residual intervals were calibrated on each tenant's own validation "
        "rows before outward rounding and clipping. "
        f"Observed test coverage: {interval['test_coverage']:.2%}; mean width {interval['test_mean_width_hours']:.2f}h.",
        "",
        "## Held-out test by client (selected model)",
        "",
        *_metrics_table(metadata["test_by_client"]),
        "",
    ]
    return "\n".join(lines)


def run(
    seed: int,
    output_dir: Path,
    report: Path,
    *,
    dataset_dir: Path | None = None,
    synthetic: SyntheticConfig | None = None,
    val_start: str = VALIDATION_START,
    test_start: str = TEST_START,
) -> Path:
    synthetic = synthetic or SyntheticConfig(seed=seed)
    config = BuildConfig(use_synthetic=True, seed=seed, val_start=val_start, test_start=test_start, synthetic=synthetic)
    if dataset_dir is not None:
        config.output_dir = dataset_dir
    dataset = build_dataset(config)
    card = json.loads((dataset / "data_card.json").read_text())
    train, validation, test = (pd.read_parquet(dataset / f"{name}.parquet") for name in ("train", "validation", "test"))
    models, evidence = fit_tenant_models(train, validation, seed)
    scores = evaluate(train, test, models)
    artifact = io.BytesIO()
    joblib.dump(models, artifact, compress=3)
    model_bytes = artifact.getvalue()
    digest = hashlib.sha256(model_bytes).hexdigest()
    version = f"cod10-{digest[:12]}"
    metadata = {
        "version": version,
        "artifact_sha256": digest,
        "dataset_version": card["version"],
        "dataset_source": card["source"],
        "dataset_sha256": {file["name"]: file["sha256"] for file in card["files"]},
        "synthetic_config": asdict(synthetic),
        "dataset_end": card["overall"]["date_max"],
        "calibration_end": card["splits"]["validation"]["date_max"],
        "seed": seed,
        "split": card["split"],
        "estimator": TENANT_MODEL,
        "python": platform.python_version(),
        "sklearn": sklearn.__version__,
        "feature_schema": {"inputs": INPUT_SCHEMA},
        "feature_config": asdict(FEATURE_CONFIG),
        "target": TARGET,
        "target_transform": "log1p",
        "prediction_hours": {"min": MIN_HOURS, "max": MAX_HOURS, "step": STEP_HOURS},
        "tenants": evidence,
        **scores,
    }
    output = output_dir / version
    output.mkdir(parents=True, exist_ok=True)
    (output / "model.joblib").write_bytes(model_bytes)
    (output / "metadata.json").write_text(json.dumps(metadata, indent=2) + "\n")
    report.write_text(_report(metadata))
    return output
