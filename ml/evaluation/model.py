"""Baseline LinearRegression model for predicting work-entry hours."""

from __future__ import annotations

from typing import Dict, List, Optional

import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.linear_model import LinearRegression
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder

from .data_loader import TARGET_COLUMN
from .splitter import SplitDataset


class BaselineHoursModel:
    """Scikit-learn LinearRegression baseline with one-hot categorical encoding."""

    def __init__(
        self,
        numeric_features: List[str],
        categorical_features: List[str],
    ) -> None:
        self.numeric_features = list(numeric_features)
        self.categorical_features = list(categorical_features)
        self.feature_columns = self.numeric_features + self.categorical_features
        self.pipeline: Optional[Pipeline] = None

    def _build_pipeline(self) -> Pipeline:
        preprocessor = ColumnTransformer(
            transformers=[
                ("num", "passthrough", self.numeric_features),
                (
                    "cat",
                    OneHotEncoder(handle_unknown="ignore", sparse_output=False),
                    self.categorical_features,
                ),
            ],
            remainder="drop",
        )
        return Pipeline(
            steps=[
                ("preprocessor", preprocessor),
                ("regressor", LinearRegression()),
            ]
        )

    def fit(self, train_df: pd.DataFrame) -> "BaselineHoursModel":
        """Fit the baseline regression pipeline on the training split."""
        self.pipeline = self._build_pipeline()
        X_train = train_df[self.feature_columns]
        y_train = train_df[TARGET_COLUMN].to_numpy(dtype=float)
        self.pipeline.fit(X_train, y_train)
        return self

    def predict(self, df: pd.DataFrame) -> np.ndarray:
        """Predict hours for a DataFrame of prepared work entries."""
        if self.pipeline is None:
            raise RuntimeError("Model must be fitted before calling predict().")
        X = df[self.feature_columns]
        return np.asarray(self.pipeline.predict(X), dtype=float)

    def predict_splits(self, splits: SplitDataset) -> Dict[str, np.ndarray]:
        """Generate predictions for train, validation, and test splits."""
        return {
            split_name: self.predict(split_df)
            for split_name, split_df in splits.as_dict().items()
        }
