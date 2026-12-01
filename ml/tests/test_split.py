import pandas as pd
import pytest

from timesheet_ml.data.split import time_split


def _frame(n_days=20, per_day=3):
    dates = pd.date_range("2025-01-01", periods=n_days).strftime("%Y-%m-%d")
    return pd.DataFrame({"date": [d for d in dates for _ in range(per_day)]})


def test_time_split_has_no_overlap_and_keeps_days_whole():
    df = _frame()
    labels, info = time_split(df, 0.15, 0.15)
    by = df.assign(split=labels).groupby("split")["date"]
    assert by.max()["train"] < by.min()["validation"]
    assert by.max()["validation"] < by.min()["test"]
    assert df.assign(split=labels).groupby("date")["split"].nunique().max() == 1
    assert info["val_start"] == by.min()["validation"]


def test_explicit_boundaries():
    labels, _ = time_split(_frame(), val_start="2025-01-10", test_start="2025-01-15")
    assert (labels == "train").sum() == 27


def test_invalid_split_raises():
    with pytest.raises(ValueError):
        time_split(_frame(n_days=2))
    with pytest.raises(ValueError):
        time_split(_frame(), val_start="2025-01-15", test_start="2025-01-10")
