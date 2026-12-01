"""Cleaning rules: normalize, drop unusable rows, dedupe, cap outliers."""
from __future__ import annotations

import re
from dataclasses import dataclass

import pandas as pd

from .extract import normalize_date

_WHITESPACE = re.compile(r"\s+")


@dataclass(frozen=True)
class CleaningConfig:
    min_description_chars: int = 10
    min_description_tokens: int = 2
    max_hours: float = 24.0
    outlier_quantile: float = 0.99


def normalize_text(value) -> str:
    if value is None or (isinstance(value, float) and pd.isna(value)):
        return ""
    return _WHITESPACE.sub(" ", str(value)).strip()


def clean(raw: pd.DataFrame, config: CleaningConfig) -> tuple[pd.DataFrame, dict]:
    """Return ``(cleaned, stats)`` where stats counts rows dropped per rule."""
    df = raw.copy()
    stats = {"input_rows": int(len(df))}

    df["date"] = df["date"].map(normalize_date)
    mask = df["date"].notna()
    stats["dropped_invalid_date"] = int((~mask).sum())
    df = df[mask]

    df["hours"] = pd.to_numeric(df["hours"], errors="coerce")
    mask = df["hours"].notna() & (df["hours"] > 0) & (df["hours"] <= config.max_hours)
    stats["dropped_invalid_hours"] = int((~mask).sum())
    df = df[mask]

    df["description"] = df["description"].map(normalize_text)
    mask = df["description"] != ""
    stats["dropped_empty_description"] = int((~mask).sum())
    df = df[mask]

    tokens = df["description"].str.split(" ").str.len()
    mask = (df["description"].str.len() >= config.min_description_chars) & (
        tokens >= config.min_description_tokens
    )
    stats["dropped_short_description"] = int((~mask).sum())
    df = df[mask]

    df["client_name"] = df["client_name"].map(normalize_text)
    df["department"] = df["department"].map(normalize_text).replace("", "Unknown")
    df["user_email"] = df["user_email"].map(normalize_text).str.lower()

    df = df.sort_values("entry_id", kind="mergesort")
    dedupe_key = pd.DataFrame(
        {
            "user": df["user_email"],
            "client": df["client_id"],
            "date": df["date"],
            "description": df["description"].str.lower(),
            "hours": df["hours"].round(2),
        }
    )
    mask = ~dedupe_key.duplicated(keep="first")
    stats["dropped_duplicates"] = int((~mask).sum())
    df = df[mask]

    stats["output_rows"] = int(len(df))
    return df.reset_index(drop=True), stats


def cap_outliers(hours: pd.Series, upper: float) -> pd.Series:
    return hours.clip(upper=upper)
