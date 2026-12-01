"""Single scikit-learn feature Pipeline shared by training and serving."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Iterable, Optional

import joblib
import numpy as np
from sklearn.compose import ColumnTransformer
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.pipeline import FeatureUnion, Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

from ..data.clean import EXPORTED_DEPARTMENTS
from .auxiliary import (
    DescriptionStatsEncoder,
    InputFrameAdapter,
    UserHistoricalMeanEncoder,
    WeekdayEncoder,
)
from .text import (
    DEFAULT_EMBEDDING_MODEL,
    MAX_DESCRIPTION_CHARS,
    SentenceEmbeddingTransformer,
    TextNormalizer,
)

SORTED_DEPARTMENTS = tuple(sorted(EXPORTED_DEPARTMENTS))


@dataclass(frozen=True)
class FeatureConfig:
    """Configuration for the COD-9 feature engineering pipeline."""

    max_description_chars: int = MAX_DESCRIPTION_CHARS
    remove_stop_words: bool = True
    word_ngram_range: tuple[int, int] = (1, 2)
    word_max_features: int = 5000
    word_min_df: int = 1
    char_ngram_range: tuple[int, int] = (3, 5)
    char_max_features: int = 5000
    char_min_df: int = 1
    use_embeddings: bool = False
    embedding_model: str = DEFAULT_EMBEDDING_MODEL
    embedding_batch_size: int = 32
    user_mean_smoothing: float = 5.0
    user_mean_leave_one_out: bool = True


def build_feature_pipeline(
    config: Optional[FeatureConfig] = None,
    *,
    embedding_encoder: Optional[Callable[[Iterable[str]], np.ndarray]] = None,
) -> Pipeline:
    """Build the unified sklearn ``Pipeline`` turning work-entry records into model features.

    Accepts COD-8 dataset DataFrames as well as minimal serving dicts/DataFrames.
    """
    cfg = config or FeatureConfig()

    text_branches: list[tuple[str, object]] = [
        (
            "word_tfidf",
            TfidfVectorizer(
                analyzer="word",
                ngram_range=cfg.word_ngram_range,
                min_df=cfg.word_min_df,
                max_features=cfg.word_max_features,
                sublinear_tf=True,
                lowercase=False,
                token_pattern=r"(?u)\b\w+\b",
            ),
        ),
        (
            "char_tfidf",
            TfidfVectorizer(
                analyzer="char_wb",
                ngram_range=cfg.char_ngram_range,
                min_df=cfg.char_min_df,
                max_features=cfg.char_max_features,
                sublinear_tf=True,
                lowercase=False,
            ),
        ),
    ]
    if cfg.use_embeddings:
        text_branches.append(
            (
                "embeddings",
                SentenceEmbeddingTransformer(
                    model_name=cfg.embedding_model,
                    batch_size=cfg.embedding_batch_size,
                    encoder=embedding_encoder,
                ),
            )
        )

    text_pipeline = Pipeline(
        steps=[
            (
                "normalize",
                TextNormalizer(
                    max_chars=cfg.max_description_chars,
                    remove_stop_words=cfg.remove_stop_words,
                ),
            ),
            ("vectorize", FeatureUnion(transformer_list=text_branches)),
        ]
    )

    text_stats_pipeline = Pipeline(
        steps=[
            ("extract", DescriptionStatsEncoder(max_chars=cfg.max_description_chars)),
            ("scale", StandardScaler()),
        ]
    )

    column_transformer = ColumnTransformer(
        transformers=[
            ("text", text_pipeline, "description"),
            ("client", OneHotEncoder(handle_unknown="ignore", sparse_output=True), ["client_key"]),
            (
                "department",
                OneHotEncoder(categories=[list(SORTED_DEPARTMENTS)], handle_unknown="ignore", sparse_output=True),
                ["department"],
            ),
            ("weekday", WeekdayEncoder(), ["weekday"]),
            ("text_stats", text_stats_pipeline, ["description"]),
            (
                "user_history",
                UserHistoricalMeanEncoder(
                    smoothing=cfg.user_mean_smoothing,
                    leave_one_out=cfg.user_mean_leave_one_out,
                ),
                ["user_key"],
            ),
        ],
        remainder="drop",
    )

    return Pipeline(
        steps=[
            ("schema", InputFrameAdapter(max_description_chars=cfg.max_description_chars)),
            ("features", column_transformer),
        ]
    )


def build_model_pipeline(
    estimator,
    config: Optional[FeatureConfig] = None,
    *,
    embedding_encoder: Optional[Callable[[Iterable[str]], np.ndarray]] = None,
) -> Pipeline:
    """Wrap the feature pipeline and a regression estimator into one serializable ``Pipeline``."""
    return Pipeline(
        steps=[
            ("features", build_feature_pipeline(config, embedding_encoder=embedding_encoder)),
            ("model", estimator),
        ]
    )


def get_feature_names(pipeline: Pipeline) -> list[str]:
    """Return output feature names from a fitted feature or model ``Pipeline``."""
    if "features" not in pipeline.named_steps:
        raise ValueError("Pipeline does not contain a 'features' step")
    step = pipeline.named_steps["features"]
    if isinstance(step, Pipeline):
        step = step.named_steps["features"]
    return [str(name) for name in step.get_feature_names_out()]


def save_pipeline(pipeline: Pipeline, path: Path | str) -> Path:
    """Serialize a fitted feature or model ``Pipeline`` with joblib."""
    if not isinstance(pipeline, Pipeline):
        raise TypeError(f"Expected sklearn.pipeline.Pipeline, got {type(pipeline).__name__}")
    out_path = Path(path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump(pipeline, out_path)
    return out_path


def load_pipeline(path: Path | str) -> Pipeline:
    """Load a serialized ``Pipeline`` from disk and validate its type."""
    loaded = joblib.load(Path(path))
    if not isinstance(loaded, Pipeline):
        raise TypeError(f"Expected sklearn.pipeline.Pipeline artifact, got {type(loaded).__name__}")
    return loaded
