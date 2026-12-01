import hashlib
import json

import numpy as np
import pandas as pd
import pytest

from timesheet_ml.features.pipeline import get_feature_names, load_pipeline
from timesheet_ml.training import (
    INPUT_SCHEMA,
    MAE_IMPROVEMENT_TARGET,
    baseline_predictions,
    date_folds,
    metrics,
    predict_hours,
    prediction_bounds,
    residual_radius,
    round_hours,
    run,
)


def test_prediction_bounds_and_rounding():
    rounded = round_hours([-1, 0, 0.375, 2.62, 2.625, 25])
    np.testing.assert_array_equal(rounded, [0.25, 0.25, 0.5, 2.5, 2.75, 24])
    lower, upper = prediction_bounds([0.25, 1, 24], 0.3)
    np.testing.assert_array_equal(lower, [0.25, 0.5, 23.5])
    np.testing.assert_array_equal(upper, [0.75, 1.5, 24])
    assert residual_radius(np.arange(1, 20), np.zeros(19)) == 18


def test_metrics_include_exact_half_hour_and_use_actual_for_mape():
    result = metrics([1.6, 2.01], [1.1, 1.5])
    assert result == pytest.approx(
        {
            "count": 2,
            "mae_hours": 0.505,
            "rmse_hours": np.sqrt((0.5**2 + 0.51**2) / 2),
            "mape_pct": 50 * (0.5 / 1.6 + 0.51 / 2.01),
            "within_half_hour_rate": 0.5,
        }
    )


def test_baselines_fit_train_only_and_fall_back_to_global():
    train = pd.DataFrame({"user_key": ["u1", "u2"], "client_key": ["c1", "c2"], "hours": [1, 3]})
    test = pd.DataFrame({"user_key": ["u2", "new"], "client_key": ["c2", "other"], "hours": [99, 99]})
    estimates = baseline_predictions(train, test)
    np.testing.assert_array_equal(estimates["global_mean"], [2, 2])
    np.testing.assert_array_equal(estimates["per_user_mean"], [3, 2])
    np.testing.assert_array_equal(estimates["per_client_mean"], [3, 2])


def test_date_folds_keep_whole_days_and_advance_training_window():
    dates = pd.Series(np.tile(np.arange(1, 13), 2))
    folds = list(date_folds(dates))
    assert len(folds) == 3
    previous = set()
    for train, validation in folds:
        assert previous < set(train)
        assert dates.iloc[train].max() < dates.iloc[validation].min()
        assert len(train) == 2 * dates.iloc[train].nunique()
        assert len(validation) == 2 * dates.iloc[validation].nunique()
        previous = set(train)


def test_seed_42_synthetic_training_meets_cod_10_and_saves_serving_pipeline(tmp_path):
    report = tmp_path / "REPORT.md"
    version_dir = run(42, tmp_path / "models", report, dataset_dir=tmp_path / "datasets")
    metadata = json.loads((version_dir / "metadata.json").read_text())
    artifact = version_dir / "model.joblib"
    digest = hashlib.sha256(artifact.read_bytes()).hexdigest()
    assert metadata["version"] == version_dir.name == f"cod10-{digest[:12]}"
    assert metadata["artifact_sha256"] == digest
    assert metadata["dataset_source"].startswith("synthetic (seed=42,")
    assert metadata["target_transform"] == "log1p"
    assert set(metadata["cross_validation"]) == {"ridge_tfidf", "gbm_tfidf", "gbm_svd_embeddings"}
    winner = metadata["estimator"]
    cv = metadata["cross_validation"]
    assert cv[winner]["mae_hours"] == min(result["mae_hours"] for result in cv.values())
    scores = metadata["test_metrics"]
    assert set(scores) == {"global_mean", "per_user_mean", "per_client_mean", winner}
    improvement = 1 - scores[winner]["mae_hours"] / scores["per_user_mean"]["mae_hours"]
    assert metadata["test_mae_improvement"] == pytest.approx(improvement)
    assert improvement >= MAE_IMPROVEMENT_TARGET
    assert sum(client["count"] for client in metadata["test_by_client"].values()) == scores[winner]["count"]
    assert metadata["interval"]["nominal_coverage"] == 0.9
    assert 0 < metadata["interval"]["test_coverage"] <= 1
    assert metadata["interval"]["test_mean_width_hours"] > 0
    assert metadata["version"] in report.read_text()

    loaded = load_pipeline(artifact)
    assert metadata["feature_schema"]["inputs"] == INPUT_SCHEMA
    assert metadata["feature_schema"]["transformed"] == get_feature_names(loaded)
    predicted = predict_hours(loaded, {"description": "Write unit tests for login service"})
    low, high = prediction_bounds(predicted, metadata["interval"]["radius_hours"])
    assert predicted.shape == (1,)
    assert 0.25 <= low.item() <= predicted.item() <= high.item() <= 24
    assert predicted.item() % 0.25 == 0
