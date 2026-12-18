"""Data loading, cleaning, project-type derivation, and feature engineering."""

from __future__ import annotations

import json
import re
import sqlite3
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np
import pandas as pd

from .config import EvaluationConfig

SQLITE_EXTENSIONS = {".db", ".sqlite", ".sqlite3"}

NUMERIC_FEATURES = ["day_of_week", "month", "is_weekend", "description_length"]
TARGET_COLUMN = "hours"

SQLITE_JOIN_QUERY = """
SELECT
    we.id,
    we.client_id,
    we.user_email,
    we.hours,
    we.description,
    we.date,
    c.name AS client_name,
    c.description AS client_description,
    c.department,
    c.email AS client_email
FROM work_entries we
LEFT JOIN clients c ON we.client_id = c.id
"""


@dataclass
class LoadSummary:
    """Metadata describing raw vs cleaned rows during ingestion."""

    raw_rows: int
    cleaned_rows: int
    dropped_null_or_invalid_hours: int
    dropped_invalid_dates: int
    source_format: str
    feature_columns_numeric: List[str]
    feature_columns_categorical: List[str]

    def to_dict(self) -> Dict[str, object]:
        return {
            "raw_rows": self.raw_rows,
            "cleaned_rows": self.cleaned_rows,
            "dropped_null_or_invalid_hours": self.dropped_null_or_invalid_hours,
            "dropped_invalid_dates": self.dropped_invalid_dates,
            "source_format": self.source_format,
            "feature_columns_numeric": self.feature_columns_numeric,
            "feature_columns_categorical": self.feature_columns_categorical,
        }


def detect_data_format(path: Path, explicit_format: Optional[str] = None) -> str:
    """Infer data format from file extension unless explicitly provided."""
    if explicit_format:
        return explicit_format.lower()
    suffix = path.suffix.lower()
    if suffix in SQLITE_EXTENSIONS:
        return "sqlite"
    if suffix == ".csv":
        return "csv"
    if suffix in {".json", ".jsonl"}:
        return "json"
    raise ValueError(
        f"Could not infer data format from extension {suffix!r}. "
        "Pass --format sqlite|csv|json explicitly."
    )


def _load_sqlite(path: Path) -> pd.DataFrame:
    conn = sqlite3.connect(str(path))
    try:
        return pd.read_sql_query(SQLITE_JOIN_QUERY, conn)
    finally:
        conn.close()


def _load_csv(path: Path) -> pd.DataFrame:
    return pd.read_csv(path)


def _load_json(path: Path) -> pd.DataFrame:
    with path.open("r", encoding="utf-8") as fh:
        raw = json.load(fh)

    if isinstance(raw, list):
        return pd.DataFrame(raw)

    if isinstance(raw, dict):
        if "work_entries" in raw:
            entries_df = pd.DataFrame(raw["work_entries"])
            if "clients" in raw and raw["clients"]:
                clients_df = pd.DataFrame(raw["clients"])
                rename_map = {}
                if "name" in clients_df.columns and "client_name" not in clients_df.columns:
                    rename_map["name"] = "client_name"
                if (
                    "description" in clients_df.columns
                    and "client_description" not in clients_df.columns
                ):
                    rename_map["description"] = "client_description"
                if "email" in clients_df.columns and "client_email" not in clients_df.columns:
                    rename_map["email"] = "client_email"
                clients_df = clients_df.rename(columns=rename_map)
                join_cols = [
                    col
                    for col in ["id", "client_name", "client_description", "department", "client_email"]
                    if col in clients_df.columns
                ]
                return entries_df.merge(
                    clients_df[join_cols],
                    left_on="client_id",
                    right_on="id",
                    how="left",
                    suffixes=("", "_client"),
                )
            return entries_df
        if "records" in raw and isinstance(raw["records"], list):
            return pd.DataFrame(raw["records"])

    raise ValueError(
        "JSON data source must be a list of joined records or an object containing "
        "'work_entries' (and optionally 'clients')."
    )


def _normalize_columns(df: pd.DataFrame) -> pd.DataFrame:
    df = df.copy()
    if "client_name" not in df.columns and "name" in df.columns:
        df["client_name"] = df["name"]
    if "department" not in df.columns:
        df["department"] = "Unknown"
    if "description" not in df.columns:
        df["description"] = ""
    if "client_id" not in df.columns:
        df["client_id"] = -1
    if "client_name" not in df.columns:
        df["client_name"] = "Unknown"
    return df


def _classify_text_by_keywords(
    text: str, category_keywords: Dict[str, List[str]], default: str = "other"
) -> str:
    lowered = text.lower()
    for category, keywords in category_keywords.items():
        for kw in keywords:
            if re.search(rf"\b{re.escape(kw)}\b", lowered):
                return category
    return default


def derive_project_type(df: pd.DataFrame, config: EvaluationConfig) -> pd.DataFrame:
    """Populate config.category_column from an existing column or configured source."""
    df = df.copy()
    cat_col = config.category_column
    source_col = config.category_source
    mode = config.category_mode

    if mode == "auto" and cat_col in df.columns and df[cat_col].notna().any():
        df[cat_col] = (
            df[cat_col].fillna("other").astype(str).str.strip().replace("", "other")
        )
        return df

    if source_col not in df.columns:
        raise ValueError(
            f"Configured category_source column {source_col!r} was not found in dataset. "
            f"Available columns: {sorted(df.columns.tolist())}"
        )

    use_keywords = mode == "keywords" or (mode == "auto" and source_col == "description")

    if use_keywords:
        df[cat_col] = (
            df[source_col]
            .fillna("")
            .astype(str)
            .map(lambda txt: _classify_text_by_keywords(txt, config.category_keywords))
        )
    else:
        df[cat_col] = (
            df[source_col]
            .fillna("Unknown")
            .astype(str)
            .str.strip()
            .replace("", "Unknown")
        )

    return df


def engineer_features(
    df: pd.DataFrame, config: EvaluationConfig
) -> Tuple[pd.DataFrame, List[str], List[str]]:
    """Create calendar, text, and categorical features for regression."""
    df = df.copy()

    df["day_of_week"] = df["date"].dt.dayofweek.astype(int)
    df["month"] = df["date"].dt.month.astype(int)
    df["is_weekend"] = (df["day_of_week"] >= 5).astype(int)
    df["description_length"] = df["description"].fillna("").astype(str).str.len().astype(int)

    df["client_id"] = df["client_id"].fillna(-1).astype(str)

    seg_col = config.segment_column
    if seg_col not in df.columns:
        raise ValueError(
            f"Configured segment_column {seg_col!r} was not found in dataset. "
            f"Available columns: {sorted(df.columns.tolist())}"
        )
    df[seg_col] = df[seg_col].fillna("Unknown").astype(str).str.strip().replace("", "Unknown")

    cat_col = config.category_column
    categorical_features: List[str] = ["client_id"]
    for col in (seg_col, cat_col):
        if col not in categorical_features:
            categorical_features.append(col)

    return df, list(NUMERIC_FEATURES), categorical_features


def load_and_prepare_data(config: EvaluationConfig) -> Tuple[pd.DataFrame, LoadSummary]:
    """Load work entries joined with clients, clean rows, and engineer features."""
    if not config.data_path.exists():
        raise FileNotFoundError(f"Data source not found: {config.data_path}")

    source_format = detect_data_format(config.data_path, config.data_format)
    if source_format == "sqlite":
        df = _load_sqlite(config.data_path)
    elif source_format == "csv":
        df = _load_csv(config.data_path)
    elif source_format == "json":
        df = _load_json(config.data_path)
    else:
        raise ValueError(f"Unsupported source format: {source_format}")

    raw_rows = len(df)
    if raw_rows == 0:
        raise ValueError(f"Data source {config.data_path} contains 0 rows.")

    for required in (TARGET_COLUMN, "date"):
        if required not in df.columns:
            raise ValueError(
                f"Required column {required!r} missing from data source. "
                f"Available columns: {sorted(df.columns.tolist())}"
            )

    df = _normalize_columns(df)

    # Clean hours: coerce to numeric and drop NaN / non-finite values
    df[TARGET_COLUMN] = pd.to_numeric(df[TARGET_COLUMN], errors="coerce")
    valid_hours_mask = df[TARGET_COLUMN].notna() & np.isfinite(df[TARGET_COLUMN])
    dropped_hours = int((~valid_hours_mask).sum())
    df = df.loc[valid_hours_mask].copy()

    # Clean dates: parse and drop unparseable rows
    df["date"] = pd.to_datetime(df["date"], errors="coerce")
    valid_dates_mask = df["date"].notna()
    dropped_dates = int((~valid_dates_mask).sum())
    df = df.loc[valid_dates_mask].copy()

    if len(df) == 0:
        raise ValueError("No valid rows remain after cleaning null hours and invalid dates.")

    df["description"] = df["description"].fillna("").astype(str)
    df = derive_project_type(df, config)
    df, numeric_cols, categorical_cols = engineer_features(df, config)
    df = df.reset_index(drop=True)

    summary = LoadSummary(
        raw_rows=raw_rows,
        cleaned_rows=len(df),
        dropped_null_or_invalid_hours=dropped_hours,
        dropped_invalid_dates=dropped_dates,
        source_format=source_format,
        feature_columns_numeric=numeric_cols,
        feature_columns_categorical=categorical_cols,
    )
    return df, summary
