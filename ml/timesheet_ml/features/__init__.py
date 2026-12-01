"""Feature engineering package for the task-duration prediction model (COD-9)."""

from .auxiliary import (
    CANONICAL_COLUMNS,
    MISSING_TOKEN,
    DescriptionStatsEncoder,
    InputFrameAdapter,
    UserHistoricalMeanEncoder,
    WeekdayEncoder,
)
from .pipeline import (
    SORTED_DEPARTMENTS,
    FeatureConfig,
    build_feature_pipeline,
    build_model_pipeline,
    get_feature_names,
    load_pipeline,
    save_pipeline,
)
from .text import (
    DEFAULT_EMBEDDING_MODEL,
    MAX_DESCRIPTION_CHARS,
    STOP_WORDS,
    SafeTfidfVectorizer,
    SentenceEmbeddingTransformer,
    TextNormalizer,
    coerce_description,
    is_missing,
    normalize_description,
)

__all__ = [
    "CANONICAL_COLUMNS",
    "DEFAULT_EMBEDDING_MODEL",
    "DescriptionStatsEncoder",
    "FeatureConfig",
    "InputFrameAdapter",
    "MAX_DESCRIPTION_CHARS",
    "MISSING_TOKEN",
    "SORTED_DEPARTMENTS",
    "STOP_WORDS",
    "SafeTfidfVectorizer",
    "SentenceEmbeddingTransformer",
    "TextNormalizer",
    "UserHistoricalMeanEncoder",
    "WeekdayEncoder",
    "build_feature_pipeline",
    "build_model_pipeline",
    "coerce_description",
    "get_feature_names",
    "is_missing",
    "load_pipeline",
    "normalize_description",
    "save_pipeline",
]
