"""Train, calibrate and evaluate duration regressors on the COD-8 synthetic dataset."""

from __future__ import annotations

import hashlib
import io
import json
import platform
from dataclasses import asdict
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
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import FunctionTransformer
from threadpoolctl import threadpool_limits

from .data.build_dataset import BuildConfig, build_dataset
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
MAE_IMPROVEMENT_TARGET = 0.20
FEATURE_CONFIG = FeatureConfig(word_max_features=256, char_max_features=256)


def round_hours(values) -> np.ndarray:
    bounded = np.clip(np.asarray(values, dtype=float), MIN_HOURS, MAX_HOURS)
    return np.floor(bounded / STEP_HOURS + 0.5) * STEP_HOURS


def predict_hours(model, features) -> np.ndarray:
    return round_hours(model.predict(features))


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
    mean = train[TARGET].mean()
    estimates = {"global_mean": np.full(len(test), mean)}
    for key, label in (("user_key", "per_user_mean"), ("client_key", "per_client_mean")):
        estimates[label] = test[key].map(train.groupby(key)[TARGET].mean()).fillna(mean).to_numpy()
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
            make_pipeline(TruncatedSVD(n_components=24, random_state=seed), boosting),
            {"histgradientboostingregressor__max_leaf_nodes": [7, 15]},
        ),
    }


def _negative_mae(model, X, y) -> float:
    return -float(np.mean(np.abs(np.asarray(y) - predict_hours(model, X))))


def select_model(train: pd.DataFrame, seed: int):
    X, y = train[list(INPUT_SCHEMA)], train[TARGET]
    folds = list(date_folds(X["date"]))
    results = {}
    models = {}
    for name, (estimator, parameters) in _candidates(seed).items():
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


def evaluate(train, validation, test, winner, model) -> dict:
    predictions = predict_hours(model, test[list(INPUT_SCHEMA)])
    radius = residual_radius(validation[TARGET], predict_hours(model, validation[list(INPUT_SCHEMA)]))
    lower, upper = prediction_bounds(predictions, radius)
    actual = test[TARGET].to_numpy()
    scores = {
        name: metrics(actual, estimate)
        for name, estimate in {**baseline_predictions(train, test), winner: predictions}.items()
    }
    user_mae = scores["per_user_mean"]["mae_hours"]
    return {
        "test_metrics": scores,
        "test_mae_improvement": (user_mae - scores[winner]["mae_hours"]) / user_mae,
        "test_by_client": {
            client: metrics(actual[indices], predictions[indices])
            for client, indices in test.groupby("client_key", sort=True).indices.items()
        },
        "interval": {
            "nominal_coverage": INTERVAL_LEVEL,
            "radius_hours": radius,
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
        f"- Selected model: `{metadata['estimator']}` (`{metadata['version']}`).",
        f"- Holdouts: validation from {metadata['split']['val_start']}; test from {metadata['split']['test_start']}.",
        "- Reproduce: `python ml/generate_data.py && python ml/train.py` with the locked ML environment.",
        "",
        f"## Expanding-window cross-validation ({CV_FOLDS} folds, training dates only)",
        "",
        "| Candidate | CV MAE (h) | Best parameters |",
        "|---|---:|---|",
        *(
            f"| `{name}` | {result['mae_hours']:.4f} | `{json.dumps(result['parameters'], sort_keys=True)}` |"
            for name, result in metadata["cross_validation"].items()
        ),
        "",
        "## Held-out test (COD-8 capped `hours`)",
        "",
        *_metrics_table(metadata["test_metrics"]),
        "",
        f"MAE improvement vs per-user mean: **{improvement:.2%}** (≥{MAE_IMPROVEMENT_TARGET:.0%} goal {status}).",
        "",
        f"The {interval['nominal_coverage']:.0%} residual interval was calibrated on validation "
        f"(radius {interval['radius_hours']:.2f}h before outward rounding and clipping). "
        f"Observed test coverage: {interval['test_coverage']:.2%}; mean width {interval['test_mean_width_hours']:.2f}h.",
        "",
        "## Held-out test by client (selected model)",
        "",
        *_metrics_table(metadata["test_by_client"]),
        "",
    ]
    return "\n".join(lines)


def run(seed: int, output_dir: Path, report: Path, *, dataset_dir: Path | None = None) -> Path:
    config = BuildConfig(use_synthetic=True, seed=seed)
    if dataset_dir is not None:
        config.output_dir = dataset_dir
    dataset = build_dataset(config)
    card = json.loads((dataset / "data_card.json").read_text())
    train, validation, test = (pd.read_parquet(dataset / f"{name}.parquet") for name in ("train", "validation", "test"))
    with threadpool_limits(limits=1):
        winner, model, cross_validation = select_model(train, seed)
        scores = evaluate(train, validation, test, winner, model)
    artifact = io.BytesIO()
    joblib.dump(model, artifact, compress=3)
    model_bytes = artifact.getvalue()
    digest = hashlib.sha256(model_bytes).hexdigest()
    version = f"cod10-{digest[:12]}"
    metadata = {
        "version": version,
        "artifact_sha256": digest,
        "dataset_version": card["version"],
        "dataset_source": card["source"],
        "seed": seed,
        "split": card["split"],
        "estimator": winner,
        "python": platform.python_version(),
        "sklearn": sklearn.__version__,
        "feature_schema": {"inputs": INPUT_SCHEMA, "transformed": get_feature_names(model)},
        "feature_config": asdict(FEATURE_CONFIG),
        "target": TARGET,
        "target_transform": "log1p",
        "prediction_hours": {"min": MIN_HOURS, "max": MAX_HOURS, "step": STEP_HOURS},
        "cross_validation": cross_validation,
        **scores,
    }
    output = output_dir / version
    output.mkdir(parents=True, exist_ok=True)
    (output / "model.joblib").write_bytes(model_bytes)
    (output / "metadata.json").write_text(json.dumps(metadata, indent=2) + "\n")
    report.write_text(_report(metadata))
    return output
