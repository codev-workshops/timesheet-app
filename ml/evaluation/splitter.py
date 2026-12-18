"""Deterministic train/validation/test dataset splitting."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Dict

import pandas as pd
from sklearn.model_selection import train_test_split


@dataclass
class SplitDataset:
    """Container for train, validation, and test DataFrames."""

    train: pd.DataFrame
    val: pd.DataFrame
    test: pd.DataFrame

    def counts(self) -> Dict[str, int]:
        return {
            "train": len(self.train),
            "val": len(self.val),
            "test": len(self.test),
        }

    def as_dict(self) -> Dict[str, pd.DataFrame]:
        return {
            "train": self.train,
            "val": self.val,
            "test": self.test,
        }


def split_dataset(
    df: pd.DataFrame,
    train_ratio: float = 0.70,
    val_ratio: float = 0.15,
    test_ratio: float = 0.15,
    random_seed: int = 42,
) -> SplitDataset:
    """Split a DataFrame deterministically into train, validation, and test splits."""
    if len(df) < 3:
        raise ValueError(
            f"Need at least 3 rows to create train/val/test splits, got {len(df)}."
        )

    ratio_sum = train_ratio + val_ratio + test_ratio
    if abs(ratio_sum - 1.0) > 1e-6:
        raise ValueError(f"Split ratios must sum to 1.0, got {ratio_sum:.6f}.")

    holdout_ratio = val_ratio + test_ratio
    train_df, holdout_df = train_test_split(
        df,
        test_size=holdout_ratio,
        random_state=random_seed,
        shuffle=True,
    )

    if len(holdout_df) < 2:
        raise ValueError(
            f"Holdout split has only {len(holdout_df)} row(s); cannot divide into "
            "non-empty validation and test sets. Provide more data or adjust ratios."
        )

    relative_test_ratio = test_ratio / holdout_ratio
    val_df, test_df = train_test_split(
        holdout_df,
        test_size=relative_test_ratio,
        random_state=random_seed,
        shuffle=True,
    )

    return SplitDataset(
        train=train_df.reset_index(drop=True),
        val=val_df.reset_index(drop=True),
        test=test_df.reset_index(drop=True),
    )
