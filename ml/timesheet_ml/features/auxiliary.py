"""Auxiliary feature transformers (schema adapter, weekday, description stats, tenant user mean)."""

from __future__ import annotations

from bisect import bisect_left
from collections.abc import Mapping, Sequence
from datetime import date

import numpy as np
import pandas as pd
from sklearn.base import BaseEstimator, TransformerMixin

from ..data.clean import normalize_department
from ..data.extract import normalize_date
from .text import MAX_DESCRIPTION_CHARS, coerce_description, has_number, has_ticket_id, is_missing

MISSING_TOKEN = "__missing__"
INVALID_DATE_TOKEN = "__invalid_date__"
CANONICAL_COLUMNS = ("description", "client_key", "department", "weekday", "date", "user_key")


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
    if is_missing(value):
        return default
    text = str(value).strip()
    return text if text else default


def _parse_date_str(value) -> str:
    """Normalize a date using COD-8's UTC/epoch-ms contract.

    Returns ``""`` when omitted/missing, ``"YYYY-MM-DD"`` when valid, or
    :data:`INVALID_DATE_TOKEN` when a non-empty value cannot be parsed.
    """
    if is_missing(value):
        return ""
    if isinstance(value, str):
        stripped = value.strip()
        if not stripped:
            return ""
        if stripped == INVALID_DATE_TOKEN:
            return INVALID_DATE_TOKEN
        value = stripped
    elif isinstance(value, (bool, np.bool_)):
        return INVALID_DATE_TOKEN
    elif isinstance(value, np.integer):
        value = int(value)
    elif isinstance(value, np.floating):
        value = float(value)
    try:
        parsed = normalize_date(value)
    except (OverflowError, OSError, ValueError):
        return INVALID_DATE_TOKEN
    return parsed if parsed is not None else INVALID_DATE_TOKEN


def _parse_weekday(weekday_val, date_val) -> float:
    if not is_missing(weekday_val) and not isinstance(weekday_val, (bool, np.bool_)):
        try:
            day = int(float(weekday_val))
            if 0 <= day <= 6:
                return float(day)
        except (TypeError, ValueError):
            pass
    parsed_date = _parse_date_str(date_val)
    if parsed_date and parsed_date != INVALID_DATE_TOKEN:
        return float(date.fromisoformat(parsed_date).weekday())
    return float("nan")


def _extract_user_and_date(X) -> tuple[list[str], list[str]]:
    if isinstance(X, pd.DataFrame):
        if X.shape[1] == 1:
            users = [_clean_key(v, default="") for v in X.iloc[:, 0].tolist()]
            return users, [""] * len(users)
        if X.shape[1] == 2:
            if "user_key" in X.columns and "date" in X.columns:
                u_col, d_col = X["user_key"].tolist(), X["date"].tolist()
            else:
                u_col, d_col = X.iloc[:, 0].tolist(), X.iloc[:, 1].tolist()
            return (
                [_clean_key(v, default="") for v in u_col],
                [_parse_date_str(v) for v in d_col],
            )
        raise ValueError(f"Expected 1 or 2 columns (user_key[, date]), got {X.shape[1]} columns")
    if isinstance(X, np.ndarray) and X.ndim == 2:
        if X.shape[1] == 1:
            users = [_clean_key(v, default="") for v in X[:, 0].tolist()]
            return users, [""] * len(users)
        if X.shape[1] == 2:
            return (
                [_clean_key(v, default="") for v in X[:, 0].tolist()],
                [_parse_date_str(v) for v in X[:, 1].tolist()],
            )
        raise ValueError(f"Expected 1 or 2 columns (user_key[, date]), got shape {X.shape}")
    users = [_clean_key(v, default="") for v in _extract_1d(X)]
    return users, [""] * len(users)


class InputFrameAdapter(BaseEstimator, TransformerMixin):
    """Normalize training DataFrames or serving dict/list payloads into the canonical schema.

    Missing optional columns (``client_key``, ``department``, ``weekday``, ``date``, ``user_key``)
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
                    "date": pd.Series([], dtype="object"),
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
            [normalize_department(None if is_missing(v) else v) for v in df["department"]]
            if "department" in df.columns
            else ["Unknown"] * n
        )
        weekday_col = df["weekday"].tolist() if "weekday" in df.columns else [None] * n
        date_col = df["date"].tolist() if "date" in df.columns else [None] * n
        weekdays = [_parse_weekday(w, d) for w, d in zip(weekday_col, date_col)]
        dates = [_parse_date_str(d) for d in date_col]
        user_keys = [_clean_key(v, default="") for v in df["user_key"]] if "user_key" in df.columns else [""] * n

        return pd.DataFrame(
            {
                "description": descriptions,
                "client_key": client_keys,
                "department": departments,
                "weekday": np.asarray(weekdays, dtype=np.float64),
                "date": dates,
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
            if is_missing(v):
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
    """Tenant-scoped, strictly-chronological per-user historical mean encoder.

    Guarantees:
    - **Tenant isolation**: statistics are aggregated strictly per ``user_key``; no cross-tenant
      global mean is computed from targets. Cold-start/unseen/missing users receive the
      target-independent constant ``prior`` (default ``0.0``) with ``user_has_history = 0.0``.
    - **Chronology & tie policy**: for any dated row ``(user_key, date)``, only that user's
      training rows with strictly earlier calendar dates (``train_date < date``) are included.
      Same-day ties (``train_date == date``) and future rows are excluded, preventing own-target
      and intra-day/future leakage.
    - **Serving / holdout**: ``transform`` uses the frozen training history; when ``date`` is
      omitted at serving time, a known user's full frozen training history is used. During
      ``fit_transform``, undated training rows have no causal ordering and receive cold-start
      ``(prior, 0.0)``.
    """

    _FEATURE_NAMES = np.asarray(["user_hist_mean", "user_has_history"], dtype=object)

    def __init__(self, smoothing: float = 0.0, prior: float = 0.0):
        self.smoothing = smoothing
        self.prior = prior

    def fit(self, X, y=None):
        if self.smoothing < 0:
            raise ValueError("smoothing must be >= 0")

        users, dates = _extract_user_and_date(X)
        self.user_day_dates_: dict[str, list[str]] = {}
        self.user_day_cum_sums_: dict[str, list[float]] = {}
        self.user_day_cum_counts_: dict[str, list[int]] = {}
        self.user_total_sums_: dict[str, float] = {}
        self.user_total_counts_: dict[str, int] = {}

        if y is None:
            return self

        y_arr = np.asarray(y, dtype=np.float64).ravel()
        if len(y_arr) != len(users):
            raise ValueError(f"X and y length mismatch: {len(users)} vs {len(y_arr)}")

        per_user_days: dict[str, dict[str, list[float]]] = {}
        for u, d, target in zip(users, dates, y_arr):
            if not u or not np.isfinite(target) or d == INVALID_DATE_TOKEN:
                continue
            val = float(target)
            self.user_total_sums_[u] = self.user_total_sums_.get(u, 0.0) + val
            self.user_total_counts_[u] = self.user_total_counts_.get(u, 0) + 1
            if d:
                day_map = per_user_days.setdefault(u, {})
                bucket = day_map.get(d)
                if bucket is None:
                    day_map[d] = [val, 1.0]
                else:
                    bucket[0] += val
                    bucket[1] += 1.0

        for u, day_map in per_user_days.items():
            sorted_days = sorted(day_map)
            cum_sums: list[float] = []
            cum_counts: list[int] = []
            running_sum = 0.0
            running_count = 0
            for d in sorted_days:
                s, c = day_map[d]
                running_sum += s
                running_count += int(c)
                cum_sums.append(running_sum)
                cum_counts.append(running_count)
            self.user_day_dates_[u] = sorted_days
            self.user_day_cum_sums_[u] = cum_sums
            self.user_day_cum_counts_[u] = cum_counts

        return self

    def _encode_rows(self, users: list[str], dates: list[str], *, allow_undated_total: bool) -> np.ndarray:
        out = np.empty((len(users), 2), dtype=np.float64)
        prior = float(self.prior)
        m = float(self.smoothing)

        for i, (u, d) in enumerate(zip(users, dates)):
            if not u or u not in self.user_total_counts_ or d == INVALID_DATE_TOKEN:
                out[i, 0] = prior
                out[i, 1] = 0.0
                continue
            if d:
                day_dates = self.user_day_dates_.get(u)
                if not day_dates:
                    out[i, 0] = prior
                    out[i, 1] = 0.0
                    continue
                idx = bisect_left(day_dates, d)
                if idx == 0:
                    out[i, 0] = prior
                    out[i, 1] = 0.0
                else:
                    s = self.user_day_cum_sums_[u][idx - 1]
                    c = self.user_day_cum_counts_[u][idx - 1]
                    out[i, 0] = (s + m * prior) / (c + m)
                    out[i, 1] = 1.0
            elif allow_undated_total:
                s = self.user_total_sums_[u]
                c = self.user_total_counts_[u]
                out[i, 0] = (s + m * prior) / (c + m)
                out[i, 1] = 1.0
            else:
                out[i, 0] = prior
                out[i, 1] = 0.0
        return out

    def transform(self, X) -> np.ndarray:
        users, dates = _extract_user_and_date(X)
        return self._encode_rows(users, dates, allow_undated_total=True)

    def fit_transform(self, X, y=None, **fit_params) -> np.ndarray:
        self.fit(X, y)
        users, dates = _extract_user_and_date(X)
        return self._encode_rows(users, dates, allow_undated_total=False)

    def get_feature_names_out(self, input_features=None) -> np.ndarray:
        return self._FEATURE_NAMES.copy()
