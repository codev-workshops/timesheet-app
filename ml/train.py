#!/usr/bin/env python3
"""Train a work-entry duration regression model and export a pure-JS model.json artifact."""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from scipy import sparse
from sklearn.ensemble import GradientBoostingRegressor, RandomForestRegressor
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import Ridge
from sklearn.metrics import mean_absolute_error, mean_squared_error
from sklearn.model_selection import train_test_split
from sklearn.preprocessing import OneHotEncoder

MODEL_SCHEMA_VERSION = "1.0"
TOKEN_PATTERN = r"(?u)\b\w\w+\b"
DEFAULT_DEPARTMENT = "unknown"
DEFAULT_CATEGORY = "uncategorized"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Train a duration prediction model and export a Node-native model.json artifact."
    )
    parser.add_argument(
        "--data",
        type=str,
        default="ml/data/work_entries.jsonl",
        help="Path to dumped work_entries JSONL file.",
    )
    parser.add_argument(
        "--model",
        type=str,
        required=True,
        choices=["ridge", "random_forest", "gradient_boosting"],
        help="Candidate model family to train.",
    )
    parser.add_argument(
        "--alpha",
        type=float,
        default=1.0,
        help="L2 regularization strength for ridge.",
    )
    parser.add_argument(
        "--n-estimators",
        type=int,
        default=100,
        help="Number of trees for random_forest or gradient_boosting.",
    )
    parser.add_argument(
        "--max-depth",
        type=int,
        default=None,
        help="Maximum tree depth (None = unlimited for random_forest, 3 for gradient_boosting).",
    )
    parser.add_argument(
        "--learning-rate",
        type=float,
        default=0.1,
        help="Learning rate for gradient_boosting.",
    )
    parser.add_argument(
        "--test-size",
        type=float,
        default=0.2,
        help="Fraction of rows reserved for validation.",
    )
    parser.add_argument(
        "--split",
        type=str,
        default="chronological",
        choices=["random", "chronological"],
        help="Train/test split strategy (default: chronological).",
    )
    parser.add_argument(
        "--random-state",
        type=int,
        default=42,
        help="Random seed for splitting and tree models.",
    )
    parser.add_argument(
        "--max-tfidf-features",
        type=int,
        default=200,
        help="Maximum TF-IDF vocabulary size for description + summary.",
    )
    parser.add_argument(
        "--out-dir",
        type=str,
        default=None,
        help="Output directory for model.json and metrics.json (default: ml/artifacts/<model>).",
    )
    return parser.parse_args()


def load_dataset(path: Path) -> pd.DataFrame:
    df = pd.read_json(path, lines=True)
    if df.empty:
        raise ValueError(f"Training dataset at {path} is empty.")

    required_cols = {"client_id", "hours", "date"}
    missing = required_cols - set(df.columns)
    if missing:
        raise ValueError(f"Dataset missing required columns: {sorted(missing)}")

    for col, fill_val in [
        ("client_department", DEFAULT_DEPARTMENT),
        ("category", DEFAULT_CATEGORY),
        ("description", ""),
        ("summary", ""),
    ]:
        if col not in df.columns:
            df[col] = fill_val
        else:
            df[col] = df[col].fillna(fill_val)

    df["client_id"] = df["client_id"].astype(str)
    df["client_department"] = df["client_department"].astype(str).replace("", DEFAULT_DEPARTMENT)
    df["category"] = df["category"].astype(str).replace("", DEFAULT_CATEGORY)
    df["description"] = df["description"].astype(str)
    df["summary"] = df["summary"].astype(str)

    parsed_dates = pd.to_datetime(df["date"], errors="raise")
    df["day_of_week"] = parsed_dates.dt.dayofweek.astype(float)
    df["month"] = parsed_dates.dt.month.astype(float)
    df["text"] = (df["description"] + " " + df["summary"]).str.strip()
    df["hours"] = pd.to_numeric(df["hours"], errors="raise")

    return df


def split_dataset(
    df: pd.DataFrame,
    split: str,
    test_size: float,
    random_state: int,
) -> tuple[pd.DataFrame, pd.DataFrame]:
    if not 0.0 < test_size < 1.0:
        raise ValueError(f"test_size must be between 0 and 1 (exclusive), got {test_size}.")
    if len(df) < 2:
        raise ValueError(f"Dataset must contain at least 2 rows to split, got {len(df)}.")

    if split == "random":
        df_train, df_test = train_test_split(
            df,
            test_size=test_size,
            random_state=random_state,
        )
        return df_train.copy(), df_test.copy()

    if split == "chronological":
        parsed_dates = pd.to_datetime(df["date"], errors="raise")
        order = parsed_dates.argsort(kind="mergesort")
        df_sorted = df.iloc[order]
        sorted_dates = parsed_dates.iloc[order].to_numpy()
        n_test = max(1, int(math.ceil(len(df_sorted) * test_size)))
        if n_test >= len(df_sorted):
            raise ValueError(
                f"Chronological split left no training rows (n={len(df_sorted)}, test_size={test_size})."
            )
        split_idx = len(df_sorted) - n_test
        if sorted_dates[split_idx - 1] == sorted_dates[split_idx]:
            cutoff_date = sorted_dates[split_idx]
            left = split_idx
            while left > 0 and sorted_dates[left - 1] == cutoff_date:
                left -= 1
            right = split_idx
            while right < len(sorted_dates) and sorted_dates[right] == cutoff_date:
                right += 1
            candidates = [idx for idx in (left, right) if 0 < idx < len(sorted_dates)]
            if candidates:
                split_idx = min(candidates, key=lambda idx: (abs(idx - split_idx), idx))
        return df_sorted.iloc[:split_idx].copy(), df_sorted.iloc[split_idx:].copy()

    raise ValueError(f"Unsupported split strategy: {split}")


def compute_baseline_metrics(
    df_train: pd.DataFrame,
    df_test: pd.DataFrame,
) -> dict[str, Any]:
    global_mean = float(df_train["hours"].mean())
    category_means = df_train.groupby("category")["hours"].mean().to_dict()
    baseline_preds = (
        df_test["category"].map(category_means).fillna(global_mean).to_numpy(dtype=float)
    )
    y_test = df_test["hours"].to_numpy(dtype=float)
    baseline_mae = float(mean_absolute_error(y_test, baseline_preds))
    baseline_rmse = float(math.sqrt(mean_squared_error(y_test, baseline_preds)))
    return {
        "strategy": "category_mean",
        "mae": round(baseline_mae, 6),
        "rmse": round(baseline_rmse, 6),
    }


def compute_segment_metrics(
    df_test: pd.DataFrame,
    preds: np.ndarray,
) -> dict[str, dict[str, dict[str, Any]]]:
    eval_df = pd.DataFrame(
        {
            "client_id": df_test["client_id"].astype(str).to_numpy(),
            "client_department": df_test["client_department"].astype(str).to_numpy(),
            "category": df_test["category"].astype(str).to_numpy(),
            "month": pd.to_datetime(df_test["date"], errors="raise")
            .dt.strftime("%Y-%m")
            .to_numpy(),
            "y_true": df_test["hours"].to_numpy(dtype=float),
            "y_pred": np.asarray(preds, dtype=float),
        }
    )

    segments: dict[str, dict[str, dict[str, Any]]] = {}
    for col in ("client_id", "client_department", "category", "month"):
        col_metrics: dict[str, dict[str, Any]] = {}
        for value, group in eval_df.groupby(col, sort=True):
            seg_mae = float(mean_absolute_error(group["y_true"], group["y_pred"]))
            seg_rmse = float(math.sqrt(mean_squared_error(group["y_true"], group["y_pred"])))
            col_metrics[str(value)] = {
                "mae": round(seg_mae, 6),
                "rmse": round(seg_rmse, 6),
                "n": int(len(group)),
            }
        segments[col] = col_metrics
    return segments


def build_feature_pipeline(max_tfidf_features: int) -> tuple[OneHotEncoder, TfidfVectorizer]:
    ohe = OneHotEncoder(handle_unknown="ignore", sparse_output=True)
    tfidf = TfidfVectorizer(
        max_features=max_tfidf_features,
        lowercase=True,
        token_pattern=TOKEN_PATTERN,
        norm="l2",
        use_idf=True,
        smooth_idf=True,
        sublinear_tf=False,
    )
    return ohe, tfidf


def fit_transform_features(
    df_train: pd.DataFrame,
    df_test: pd.DataFrame,
    ohe: OneHotEncoder,
    tfidf: TfidfVectorizer,
) -> tuple[np.ndarray, np.ndarray]:
    cat_cols = ["client_id", "client_department", "category"]
    x_cat_train = ohe.fit_transform(df_train[cat_cols])
    x_cat_test = ohe.transform(df_test[cat_cols])

    x_date_train = sparse.csr_matrix(df_train[["day_of_week", "month"]].to_numpy(dtype=float))
    x_date_test = sparse.csr_matrix(df_test[["day_of_week", "month"]].to_numpy(dtype=float))

    try:
        x_text_train = tfidf.fit_transform(df_train["text"])
        x_text_test = tfidf.transform(df_test["text"])
    except ValueError as err:
        if "empty vocabulary" not in str(err).lower():
            raise
        x_text_train = sparse.csr_matrix((len(df_train), 0), dtype=float)
        x_text_test = sparse.csr_matrix((len(df_test), 0), dtype=float)

    x_train = sparse.hstack([x_cat_train, x_date_train, x_text_train], format="csr").toarray()
    x_test = sparse.hstack([x_cat_test, x_date_test, x_text_test], format="csr").toarray()
    return x_train, x_test


def build_regressor(args: argparse.Namespace) -> tuple[Any, dict[str, Any]]:
    if args.model == "ridge":
        reg = Ridge(alpha=args.alpha, random_state=args.random_state)
        hyperparams = {
            "alpha": args.alpha,
            "max_tfidf_features": args.max_tfidf_features,
        }
        return reg, hyperparams

    if args.model == "random_forest":
        reg = RandomForestRegressor(
            n_estimators=args.n_estimators,
            max_depth=args.max_depth,
            random_state=args.random_state,
            n_jobs=-1,
        )
        hyperparams = {
            "n_estimators": args.n_estimators,
            "max_depth": args.max_depth,
            "max_tfidf_features": args.max_tfidf_features,
        }
        return reg, hyperparams

    if args.model == "gradient_boosting":
        max_depth = 3 if args.max_depth is None else args.max_depth
        reg = GradientBoostingRegressor(
            n_estimators=args.n_estimators,
            max_depth=max_depth,
            learning_rate=args.learning_rate,
            random_state=args.random_state,
        )
        hyperparams = {
            "n_estimators": args.n_estimators,
            "max_depth": max_depth,
            "learning_rate": args.learning_rate,
            "max_tfidf_features": args.max_tfidf_features,
        }
        return reg, hyperparams

    raise ValueError(f"Unsupported model: {args.model}")


def serialize_tree(tree: Any) -> dict[str, list[Any]]:
    return {
        "feature": [int(v) for v in tree.feature.tolist()],
        "threshold": [float(v) for v in tree.threshold.tolist()],
        "children_left": [int(v) for v in tree.children_left.tolist()],
        "children_right": [int(v) for v in tree.children_right.tolist()],
        "value": [float(v) for v in tree.value.reshape(-1).tolist()],
    }


def export_regressor(model_name: str, reg: Any) -> dict[str, Any]:
    if model_name == "ridge":
        return {
            "type": "ridge",
            "intercept": float(reg.intercept_),
            "coef": [float(v) for v in reg.coef_.tolist()],
        }

    if model_name == "random_forest":
        return {
            "type": "random_forest",
            "trees": [serialize_tree(est.tree_) for est in reg.estimators_],
        }

    if model_name == "gradient_boosting":
        init_pred = float(reg.init_.constant_[0][0])
        trees = [serialize_tree(est[0].tree_) for est in reg.estimators_]
        return {
            "type": "gradient_boosting",
            "init_prediction": init_pred,
            "learning_rate": float(reg.learning_rate),
            "trees": trees,
        }

    raise ValueError(f"Unsupported model: {model_name}")


def build_model_artifact(
    model_name: str,
    reg: Any,
    ohe: OneHotEncoder,
    tfidf: TfidfVectorizer,
    hyperparams: dict[str, Any],
    n_features: int,
) -> dict[str, Any]:
    raw_vocab = getattr(tfidf, "vocabulary_", None) or {}
    vocab = {term: int(idx) for term, idx in sorted(raw_vocab.items(), key=lambda kv: kv[1])}
    raw_idf = getattr(tfidf, "idf_", None)
    idf_list = [float(v) for v in raw_idf.tolist()] if raw_idf is not None else []
    return {
        "version": MODEL_SCHEMA_VERSION,
        "model": model_name,
        "hyperparameters": hyperparams,
        "feature_metadata": {
            "order": [
                "one_hot:client_id",
                "one_hot:client_department",
                "one_hot:category",
                "date:day_of_week",
                "date:month",
                "tfidf:text",
            ],
            "n_features": int(n_features),
            "defaults": {
                "client_department": DEFAULT_DEPARTMENT,
                "category": DEFAULT_CATEGORY,
            },
        },
        "preprocessing": {
            "one_hot": {
                "client_id": [str(v) for v in ohe.categories_[0].tolist()],
                "client_department": [str(v) for v in ohe.categories_[1].tolist()],
                "category": [str(v) for v in ohe.categories_[2].tolist()],
            },
            "tfidf": {
                "vocabulary": vocab,
                "idf": idf_list,
                "lowercase": True,
                "token_pattern": TOKEN_PATTERN,
                "norm": "l2",
                "use_idf": True,
                "smooth_idf": True,
                "sublinear_tf": False,
            },
        },
        "regressor": export_regressor(model_name, reg),
    }


def main() -> None:
    args = parse_args()
    data_path = Path(args.data)
    out_dir = Path(args.out_dir) if args.out_dir else Path("ml/artifacts") / args.model
    out_dir.mkdir(parents=True, exist_ok=True)

    df = load_dataset(data_path)
    df_train, df_test = split_dataset(
        df,
        split=args.split,
        test_size=args.test_size,
        random_state=args.random_state,
    )

    ohe, tfidf = build_feature_pipeline(args.max_tfidf_features)
    x_train, x_test = fit_transform_features(df_train, df_test, ohe, tfidf)
    y_train = df_train["hours"].to_numpy(dtype=float)
    y_test = df_test["hours"].to_numpy(dtype=float)

    reg, hyperparams = build_regressor(args)
    reg.fit(x_train, y_train)
    preds = reg.predict(x_test)

    mae = float(mean_absolute_error(y_test, preds))
    rmse = float(math.sqrt(mean_squared_error(y_test, preds)))
    baseline = compute_baseline_metrics(df_train, df_test)
    segments = compute_segment_metrics(df_test, preds)

    overall = {
        "mae": round(mae, 6),
        "rmse": round(rmse, 6),
        "n_train": int(len(df_train)),
        "n_test": int(len(df_test)),
    }
    metrics_stdout = {
        "model": args.model,
        "split": args.split,
        "mae": overall["mae"],
        "rmse": overall["rmse"],
        "baseline_mae": baseline["mae"],
        "baseline_rmse": baseline["rmse"],
        "n_train": overall["n_train"],
        "n_test": overall["n_test"],
    }
    metrics_file = {
        "model": args.model,
        "split": args.split,
        "mae": overall["mae"],
        "rmse": overall["rmse"],
        "n_train": overall["n_train"],
        "n_test": overall["n_test"],
        "overall": overall,
        "baseline": baseline,
        "segments": segments,
        "hyperparameters": hyperparams,
        "test_size": args.test_size,
        "random_state": args.random_state,
    }

    artifact = build_model_artifact(
        model_name=args.model,
        reg=reg,
        ohe=ohe,
        tfidf=tfidf,
        hyperparams=hyperparams,
        n_features=x_train.shape[1],
    )

    (out_dir / "model.json").write_text(json.dumps(artifact, indent=2) + "\n", encoding="utf-8")
    (out_dir / "metrics.json").write_text(json.dumps(metrics_file, indent=2) + "\n", encoding="utf-8")

    print(json.dumps(metrics_stdout))


if __name__ == "__main__":
    main()
