"""Regression metric computation (RMSE, MAE, R2, and signed error stats)."""

from __future__ import annotations

from typing import Dict, Optional

import numpy as np
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score

from .data_loader import TARGET_COLUMN
from .splitter import SplitDataset


def compute_regression_metrics(
    y_true: np.ndarray,
    y_pred: np.ndarray,
) -> Dict[str, Optional[float]]:
    """Compute RMSE, MAE, R2, and mean signed error (predicted - actual)."""
    y_true_arr = np.asarray(y_true, dtype=float)
    y_pred_arr = np.asarray(y_pred, dtype=float)
    n = int(len(y_true_arr))

    if n == 0:
        return {
            "count": 0,
            "rmse": None,
            "mae": None,
            "r2": None,
            "mean_actual": None,
            "mean_predicted": None,
            "mean_signed_error": None,
        }

    rmse = float(np.sqrt(mean_squared_error(y_true_arr, y_pred_arr)))
    mae = float(mean_absolute_error(y_true_arr, y_pred_arr))

    if n < 2 or float(np.var(y_true_arr)) == 0.0:
        r2_val: Optional[float] = None
    else:
        r2_val = float(r2_score(y_true_arr, y_pred_arr))

    signed_errors = y_pred_arr - y_true_arr
    return {
        "count": n,
        "rmse": round(rmse, 6),
        "mae": round(mae, 6),
        "r2": round(r2_val, 6) if r2_val is not None else None,
        "mean_actual": round(float(np.mean(y_true_arr)), 6),
        "mean_predicted": round(float(np.mean(y_pred_arr)), 6),
        "mean_signed_error": round(float(np.mean(signed_errors)), 6),
    }


def evaluate_splits(
    splits: SplitDataset,
    predictions: Dict[str, np.ndarray],
) -> Dict[str, Dict[str, Optional[float]]]:
    """Evaluate regression metrics across train, validation, and test splits."""
    results: Dict[str, Dict[str, Optional[float]]] = {}
    for split_name, split_df in splits.as_dict().items():
        y_true = split_df[TARGET_COLUMN].to_numpy(dtype=float)
        y_pred = predictions[split_name]
        results[split_name] = compute_regression_metrics(y_true, y_pred)
    return results
