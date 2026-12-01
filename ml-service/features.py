"""Feature engineering shared by training and inference (pickled into the model)."""

import numpy as np
import pandas as pd

FEATURE_COLUMNS = ["client_id", "description", "date"]
DATE_FEATURES = ["day_of_week", "month", "is_weekend", "dow_sin", "dow_cos", "month_sin", "month_cos"]


def date_features(frame: pd.DataFrame) -> pd.DataFrame:
    """Derive day-of-week and month numerics from the `date` column."""
    dates = pd.to_datetime(frame["date"])
    dow = dates.dt.dayofweek.to_numpy()
    month = dates.dt.month.to_numpy()
    return pd.DataFrame(
        {
            "day_of_week": dow,
            "month": month,
            "is_weekend": (dow >= 5).astype(int),
            "dow_sin": np.sin(2 * np.pi * dow / 7),
            "dow_cos": np.cos(2 * np.pi * dow / 7),
            "month_sin": np.sin(2 * np.pi * (month - 1) / 12),
            "month_cos": np.cos(2 * np.pi * (month - 1) / 12),
        },
        index=frame.index,
    )


def date_feature_names(transformer, input_features):
    return np.array(DATE_FEATURES, dtype=object)
