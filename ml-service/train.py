#!/usr/bin/env python3
"""Train the task-duration Ridge model on the synthetic work_entries dataset.

Features: client_id (one-hot), description (TF-IDF uni+bigrams), and
day-of-week/month derived from date (standard-scaled). Uses a time-based 80/20
split and compares against a global-mean baseline.
"""

import argparse
import json
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import Ridge
from sklearn.metrics import mean_absolute_error, mean_squared_error
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import FunctionTransformer, OneHotEncoder, StandardScaler

from features import FEATURE_COLUMNS, date_feature_names, date_features

SERVICE_DIR = Path(__file__).resolve().parent
DEFAULT_DATA = SERVICE_DIR.parent / "data" / "synthetic_work_entries.csv"
DEFAULT_ARTIFACTS = SERVICE_DIR / "artifacts"


def build_pipeline(alpha: float) -> Pipeline:
    preprocess = ColumnTransformer(
        [
            ("description", TfidfVectorizer(ngram_range=(1, 2), lowercase=True), "description"),
            ("client", OneHotEncoder(handle_unknown="ignore"), ["client_id"]),
            (
                "date",
                Pipeline(
                    [
                        ("extract", FunctionTransformer(date_features, feature_names_out=date_feature_names)),
                        ("scale", StandardScaler()),
                    ]
                ),
                ["date"],
            ),
        ]
    )
    return Pipeline([("features", preprocess), ("ridge", Ridge(alpha=alpha))])


def time_split(frame: pd.DataFrame, test_fraction: float):
    ordered = frame.sort_values("date", kind="stable").reset_index(drop=True)
    cut = int(len(ordered) * (1 - test_fraction))
    return ordered.iloc[:cut], ordered.iloc[cut:]


def scores(y_true, y_pred):
    return {
        "mae": round(float(mean_absolute_error(y_true, y_pred)), 4),
        "rmse": round(float(np.sqrt(mean_squared_error(y_true, y_pred))), 4),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=DEFAULT_DATA)
    parser.add_argument("--artifacts", type=Path, default=DEFAULT_ARTIFACTS)
    parser.add_argument("--alpha", type=float, default=1.0)
    parser.add_argument("--test-fraction", type=float, default=0.2)
    args = parser.parse_args()

    frame = pd.read_csv(args.data, parse_dates=False)
    frame["description"] = frame["description"].fillna("")
    train, test = time_split(frame, args.test_fraction)

    model = build_pipeline(args.alpha)
    model.fit(train[FEATURE_COLUMNS], train["hours"])
    predictions = np.clip(model.predict(test[FEATURE_COLUMNS]), 0.25, 24)

    baseline_value = float(train["hours"].mean())
    baseline = scores(test["hours"], np.full(len(test), baseline_value))
    metrics = {
        "model": {"type": "ridge", "alpha": args.alpha, **scores(test["hours"], predictions)},
        "baseline": {"type": "global_mean", "value": round(baseline_value, 4), **baseline},
        "split": {
            "method": "time",
            "train_rows": len(train),
            "test_rows": len(test),
            "train_end": str(train["date"].max()),
            "test_start": str(test["date"].min()),
        },
        "features": FEATURE_COLUMNS,
    }

    args.artifacts.mkdir(parents=True, exist_ok=True)
    joblib.dump(model, args.artifacts / "model.joblib")
    (args.artifacts / "metrics.json").write_text(json.dumps(metrics, indent=2) + "\n")
    print(json.dumps(metrics, indent=2))


if __name__ == "__main__":
    main()
