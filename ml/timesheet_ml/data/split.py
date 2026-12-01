"""Time-based train/validation/test split.

Whole calendar days go to exactly one split and every validation date is
after every training date (and test after validation), so no future
information leaks into training.
"""

from __future__ import annotations

from typing import Optional

import pandas as pd

SPLITS = ("train", "validation", "test")


def time_split(
    df: pd.DataFrame,
    val_frac: float = 0.15,
    test_frac: float = 0.15,
    val_start: Optional[str] = None,
    test_start: Optional[str] = None,
) -> tuple[pd.Series, dict]:
    """Return ``(split_labels, info)`` for a frame with an ISO ``date`` column."""
    dates = sorted(df["date"].unique())
    if val_start is None or test_start is None:
        if len(dates) < 3:
            raise ValueError("Need at least 3 distinct dates for a time-based split")
        if not (0 < val_frac < 1 and 0 < test_frac < 1 and val_frac + test_frac < 1):
            raise ValueError("val_frac and test_frac must be in (0, 1) and sum to < 1")
        n = len(dates)
        train_end = min(max(int(n * (1 - val_frac - test_frac)), 1), n - 2)
        val_end = min(max(int(n * (1 - test_frac)), train_end + 1), n - 1)
        val_start = val_start or dates[train_end]
        test_start = test_start or dates[val_end]
    if not val_start < test_start:
        raise ValueError("val_start must be before test_start")

    labels = pd.Series("test", index=df.index)
    labels[df["date"] < test_start] = "validation"
    labels[df["date"] < val_start] = "train"
    for name in SPLITS:
        if not (labels == name).any():
            raise ValueError(f"Split {name!r} is empty; adjust the split boundaries")
    return labels, {"val_start": val_start, "test_start": test_start}
