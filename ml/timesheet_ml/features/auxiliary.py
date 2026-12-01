"""Auxiliary feature transformers (schema adapter, weekday, description stats, tenant user mean)."""

from __future__ import annotations

from collections.abc import Mapping, Sequence

import numpy as np
import pandas as pd
from sklearn.base import BaseEstimator, TransformerMixin

from ..data.clean import normalize_department
from .text import MAX_DESCRIPTION_CHARS, coerce_description, has_number, has_ticket_id

MISSING_TOKEN = "__missing__"
CANONICAL_COLUMNS = ("description", "client_key", "department", "weekday", "user_key")


def _extract_1d(X) -> list:
    if isinstance(X, pd.DataFrame):
        if X.shape[1] != 1:
            raise ValueError(f"Expected a single-column DataFrame, got {X.shape[1]} columns")
        return X.iloc[:, 0].tolist()
    if isinstance(X, pd.Series):
        return X.tolist()
    if isinstance(X, np.ndarray):
        if X.ndim == 2 and X.shape[1] == 1:
            return X[:, 0].tolist()
        if X.ndim == 1:
            return X.tolist()
        raise ValueError(f"Expected 1D or single-column 2D array, got shape {X.shape}")
    return list(X)


def _clean_key(value, *, default: str) -> str:
    if value is None or (isinstance(value, float) and pd.isna(value)):
        return default
    text = str(value).strip()
    return text if text else default


def _parse_weekday(weekday_val, date_val) -> float:
    if weekday_val is not None and not (isinstance(weekday_val, float) and pd.isna(weekday_val)):
        try:
            day = int(float(weekday_val))
            if 0 <= day <= 6:
                return float(day)
        except (TypeError, ValueError):
            pass
    if date_val is not None and not (isinstance(date_val, float) and pd.isna(date_val)):
        ts = pd.to_datetime(date_val, errors="coerce")
        if pd.notna(ts):
            return float(ts.weekday())
    return float("nan")


class InputFrameAdapter(BaseEstimator, TransformerMixin):
    """Normalize training DataFrames or serving dict/list payloads into the canonical schema.

    Missing optional columns (``client_key``, ``department``, ``weekday``/``date``, ``user_key``)
    are filled safely so the exact same pipeline handles COD-8 datasets and minimal serving requests.
    """

    def __init__(self, max_description_chars: int = MAX_DESCRIPTION_CHARS):
        self.max_description_chars = max_description_chars

    def fit(self, X, y=None):
        return self

    def transform(self, X) -> pd.DataFrame:
        if isinstance(X, pd.DataFrame):
            df = X
        elif isinstance(X, Mapping):
            df = pd.DataFrame([dict(X)])
        elif isinstance(X, Sequence) and not isinstance(X, (str, bytes)):
            df = pd.DataFrame([dict(row) for row in X])
        else:
            raise TypeError(f"Expected DataFrame, dict, or sequence of dicts, got {type(X).__name__}")

        n = len(df)
        if n == 0:
            return pd.DataFrame(
                {
                    "description": pd.Series([], dtype="object"),
                    "client_key": pd.Series([], dtype="object"),
                    "department": pd.Series([], dtype="object"),
                    "weekday": pd.Series([], dtype="float64"),
                    "user_key": pd.Series([], dtype="object"),
                }
            )

        descriptions = (
            [coerce_description(v, max_chars=self.max_description_chars) for v in df["description"]]
            if "description" in df.columns
            else [""] * n
        )
        client_keys = (
            [_clean_key(v, default=MISSING_TOKEN) for v in df["client_key"]]
            if "client_key" in df.columns
            else [MISSING_TOKEN] * n
        )
        departments = (
            [normalize_department(v) for v in df["department"]] if "department" in df.columns else ["Unknown"] * n
        )
        weekday_col = df["weekday"].tolist() if "weekday" in df.columns else [None] * n
        date_col = df["date"].tolist() if "date" in df.columns else [None] * n
        weekdays = [_parse_weekday(w, d) for w, d in zip(weekday_col, date_col)]
        user_keys = [_clean_key(v, default="") for v in df["user_key"]] if "user_key" in df.columns else [""] * n

        return pd.DataFrame(
            {
                "description": descriptions,
                "client_key": client_keys,
                "department": departments,
                "weekday": np.asarray(weekdays, dtype=np.float64),
                "user_key": user_keys,
            }
        )


class WeekdayEncoder(BaseEstimator, TransformerMixin):
    """One-hot encode weekday (0=Monday..6=Sunday) plus a missing indicator."""

    _FEATURE_NAMES = np.asarray([*(f"weekday_{i}" for i in range(7)), "weekday_missing"], dtype=object)

    def fit(self, X, y=None):
        return self

    def transform(self, X) -> np.ndarray:
        vals = _extract_1d(X)
        out = np.zeros((len(vals), 8), dtype=np.float64)
        for i, v in enumerate(vals):
            if v is None or (isinstance(v, float) and np.isnan(v)):
                out[i, 7] = 1.0
                continue
            try:
                day = int(float(v))
            except (TypeError, ValueError):
                out[i, 7] = 1.0
                continue
            if 0 <= day <= 6:
                out[i, day] = 1.0
            else:
                out[i, 7] = 1.0
        return out

    def get_feature_names_out(self, input_features=None) -> np.ndarray:
        return self._FEATURE_NAMES.copy()


class DescriptionStatsEncoder(BaseEstimator, TransformerMixin):
    """Numeric length and structural indicators computed directly from description text."""

    _FEATURE_NAMES = np.asarray(
        [
            "desc_chars",
            "desc_log_chars",
            "desc_tokens",
            "desc_avg_token_len",
            "desc_has_ticket",
            "desc_has_number",
        ],
        dtype=object,
    )

    def __init__(self, max_chars: int = MAX_DESCRIPTION_CHARS):
        self.max_chars = max_chars

    def fit(self, X, y=None):
        return self

    def transform(self, X) -> np.ndarray:
        vals = _extract_1d(X)
        out = np.zeros((len(vals), len(self._FEATURE_NAMES)), dtype=np.float64)
        for i, v in enumerate(vals):
            text = coerce_description(v, max_chars=self.max_chars)
            tokens = text.split()
            collapsed = " ".join(tokens)
            n_chars = float(len(collapsed))
            n_tokens = float(len(tokens))
            out[i, 0] = n_chars
            out[i, 1] = float(np.log1p(n_chars))
            out[i, 2] = n_tokens
            out[i, 3] = n_chars / n_tokens if n_tokens > 0 else 0.0
            out[i, 4] = 1.0 if has_ticket_id(text) else 0.0
            out[i, 5] = 1.0 if has_number(text) else 0.0
        return out

    def get_feature_names_out(self, input_features=None) -> np.ndarray:
        return self._FEATURE_NAMES.copy()


class UserHistoricalMeanEncoder(BaseEstimator, TransformerMixin):
    """Tenant-scoped per-user historical mean target encoder with empirical-Bayes shrinkage.

    Each ``user_key`` aggregates only its own training targets. During ``fit_transform``,
    leave-one-out encoding prevents a training row's target from leaking into its own feature.
    Unseen or missing ``user_key`` values fall back to the training global mean.
    """

    _FEATURE_NAMES = np.asarray(["user_hist_mean", "user_has_history"], dtype=object)

    def __init__(self, smoothing: float = 5.0, leave_one_out: bool = True):
        self.smoothing = smoothing
        self.leave_one_out = leave_one_out

    def fit(self, X, y=None):
        if self.smoothing < 0:
            raise ValueError("smoothing must be >= 0")

        users = [_clean_key(v, default="") for v in _extract_1d(X)]
        self.user_sums_: dict[str, float] = {}
        self.user_counts_: dict[str, int] = {}

        if y is None:
            self.global_mean_: float = 0.0
            return self

        y_arr = np.asarray(y, dtype=np.float64).ravel()
        if len(y_arr) != len(users):
            raise ValueError(f"X and y length mismatch: {len(users)} vs {len(y_arr)}")

        valid_mask = np.isfinite(y_arr)
        self.global_mean_ = float(np.mean(y_arr[valid_mask])) if np.any(valid_mask) else 0.0

        for u, target, ok in zip(users, y_arr, valid_mask):
            if not ok or not u:
                continue
            self.user_sums_[u] = self.user_sums_.get(u, 0.0) + float(target)
            self.user_counts_[u] = self.user_counts_.get(u, 0) + 1

        return self

    def transform(self, X) -> np.ndarray:
        users = [_clean_key(v, default="") for v in _extract_1d(X)]
        out = np.empty((len(users), 2), dtype=np.float64)
        g = self.global_mean_
        m = float(self.smoothing)
        for i, u in enumerate(users):
            count = self.user_counts_.get(u, 0)
            if count > 0:
                out[i, 0] = (self.user_sums_[u] + m * g) / (count + m)
                out[i, 1] = 1.0
            else:
                out[i, 0] = g
                out[i, 1] = 0.0
        return out

    def fit_transform(self, X, y=None, **fit_params) -> np.ndarray:
        self.fit(X, y)
        if y is None or not self.leave_one_out:
            return self.transform(X)

        users = [_clean_key(v, default="") for v in _extract_1d(X)]
        y_arr = np.asarray(y, dtype=np.float64).ravel()
        out = np.empty((len(users), 2), dtype=np.float64)
        g = self.global_mean_
        m = float(self.smoothing)

        for i, (u, target) in enumerate(zip(users, y_arr)):
            count = self.user_counts_.get(u, 0)
            if u and np.isfinite(target) and count > 1:
                loo_sum = self.user_sums_[u] - float(target)
                loo_count = count - 1
                out[i, 0] = (loo_sum + m * g) / (loo_count + m)
                out[i, 1] = 1.0
            elif u and not np.isfinite(target) and count > 0:
                out[i, 0] = (self.user_sums_[u] + m * g) / (count + m)
                out[i, 1] = 1.0
            else:
                out[i, 0] = g
                out[i, 1] = 0.0
        return out

    def get_feature_names_out(self, input_features=None) -> np.ndarray:
        return self._FEATURE_NAMES.copy()
