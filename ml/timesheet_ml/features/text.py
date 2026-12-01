"""Text normalization and vectorization transformers for task descriptions."""

from __future__ import annotations

import re
import unicodedata
from typing import Callable, Iterable, Optional

import numpy as np
import pandas as pd
from scipy import sparse
from sklearn.base import BaseEstimator, TransformerMixin
from sklearn.feature_extraction.text import ENGLISH_STOP_WORDS, TfidfVectorizer

from ..data.pseudonymize import PLACEHOLDERS

MAX_DESCRIPTION_CHARS = 1000
DEFAULT_EMBEDDING_MODEL = "all-MiniLM-L6-v2"
STOP_WORDS: frozenset[str] = frozenset(ENGLISH_STOP_WORDS)

# Preserve COD-8 PII placeholders (<EMAIL>, <NAME>, ...) as lowercase word tokens before punctuation removal.
_PLACEHOLDERS_UPPER = tuple(p.upper() for p in PLACEHOLDERS)
_MAX_PLACEHOLDER_LEN = max(len(p) for p in _PLACEHOLDERS_UPPER)
_PII_PLACEHOLDERS = tuple(
    (re.compile(re.escape(p), re.IGNORECASE), f" tok_{p.strip('<>').lower()} ") for p in PLACEHOLDERS
)

# Ticket identifiers: Jira-style keys (COD-9, PROJ-1234) and issue refs (#166).
_TICKET_ID = re.compile(r"(?<![\w])(?:[A-Za-z][A-Za-z0-9]{1,9}-\d+|#\d+)(?![\w])")

# Dates and standalone numbers (decimals, percentages, duration suffixes); leaves v2/oauth2 intact.
_ISO_DATE = re.compile(r"\b\d{4}-\d{2}-\d{2}\b")
_NUMBER = re.compile(r"(?<![\w])\d+(?:[.,]\d+)*(?:%|h|hr|hrs|m|min|mins)?(?![\w])", re.IGNORECASE)

_NON_WORD = re.compile(r"[^\w\s]", re.UNICODE)
_WHITESPACE = re.compile(r"\s+")


def is_missing(value) -> bool:
    """Return True for None, NaN, pd.NA, pd.NaT and numpy scalar missing values."""
    if value is None or value is pd.NA or value is pd.NaT:
        return True
    if isinstance(value, (str, bytes)):
        return False
    try:
        res = pd.isna(value)
        return bool(res) if isinstance(res, (bool, np.bool_)) else False
    except (TypeError, ValueError):
        return False


def _truncate_without_partial_placeholder(text: str, max_chars: Optional[int]) -> str:
    """Truncate ``text`` to ``max_chars`` without emitting a sliced COD-8 placeholder."""
    if max_chars is None or max_chars < 0 or len(text) <= max_chars:
        return text
    cut = text[:max_chars]
    search_start = max(0, max_chars - _MAX_PLACEHOLDER_LEN + 1)
    lt_idx = cut.rfind("<", search_start)
    if lt_idx != -1:
        tail = cut[lt_idx:].upper()
        for placeholder in _PLACEHOLDERS_UPPER:
            if (
                len(tail) < len(placeholder)
                and placeholder.startswith(tail)
                and text[lt_idx : lt_idx + len(placeholder)].upper() == placeholder
            ):
                return cut[:lt_idx]
    return cut


def coerce_description(value, max_chars: int = MAX_DESCRIPTION_CHARS) -> str:
    """Coerce any input value to a Unicode-normalized string bounded by ``max_chars``."""
    if is_missing(value):
        return ""
    text = str(value)
    # Pre-bound oversized strings before NFKC while keeping enough lookahead to detect
    # any fullwidth/Unicode placeholder straddling ``max_chars``.
    if max_chars is not None and max_chars >= 0 and len(text) > max_chars + _MAX_PLACEHOLDER_LEN:
        text = text[: max_chars + _MAX_PLACEHOLDER_LEN]
    text = unicodedata.normalize("NFKC", text)
    # Strip control and format characters (e.g. zero-width space, BOM) while keeping whitespace.
    text = "".join(" " if unicodedata.category(ch) in ("Cc", "Cf") else ch for ch in text)
    return _truncate_without_partial_placeholder(text, max_chars)


def has_ticket_id(text: str) -> bool:
    return bool(_TICKET_ID.search(text))


def has_number(text: str) -> bool:
    cleaned = _TICKET_ID.sub(" ", text)
    return bool(_ISO_DATE.search(cleaned) or _NUMBER.search(cleaned))


def normalize_description(
    value,
    *,
    max_chars: int = MAX_DESCRIPTION_CHARS,
    remove_stop_words: bool = True,
    stop_words: Optional[frozenset[str]] = None,
) -> str:
    """Normalize a task description for TF-IDF / embedding extraction.

    Steps:
    1. Handle None/NaN/pd.NA, truncate to ``max_chars`` without slicing placeholders,
       Unicode NFKC normalize, and strip control/format chars.
    2. Preserve COD-8 PII placeholders (``<EMAIL>``, ``<NAME>``, ...) as ``tok_*`` tokens.
    3. Replace ticket IDs (``COD-9``, ``#166``) with ``tok_ticket``.
    4. Replace ISO dates and standalone numbers with ``tok_num``.
    5. Lowercase, strip punctuation/symbols, collapse whitespace.
    6. Optionally drop English stop words.
    """
    text = coerce_description(value, max_chars=max_chars)
    if not text.strip():
        return ""

    for pattern, replacement in _PII_PLACEHOLDERS:
        text = pattern.sub(replacement, text)

    text = _TICKET_ID.sub(" tok_ticket ", text)
    text = _ISO_DATE.sub(" tok_num ", text)
    text = _NUMBER.sub(" tok_num ", text)
    text = text.lower()
    text = _NON_WORD.sub(" ", text)
    tokens = _WHITESPACE.sub(" ", text).strip().split()

    if remove_stop_words:
        sw = STOP_WORDS if stop_words is None else stop_words
        tokens = [t for t in tokens if t not in sw]

    return " ".join(tokens)


def _extract_texts(X) -> list:
    if isinstance(X, pd.DataFrame):
        if X.shape[1] != 1:
            raise ValueError(f"Expected a single-column DataFrame for text input, got {X.shape[1]} columns")
        return X.iloc[:, 0].tolist()
    if isinstance(X, pd.Series):
        return X.tolist()
    if isinstance(X, np.ndarray):
        if X.ndim == 2 and X.shape[1] == 1:
            return X[:, 0].tolist()
        if X.ndim == 1:
            return X.tolist()
        raise ValueError(f"Expected 1D or single-column 2D array for text input, got shape {X.shape}")
    return list(X)


class TextNormalizer(BaseEstimator, TransformerMixin):
    """Sklearn transformer applying :func:`normalize_description` to each row."""

    def __init__(
        self,
        max_chars: int = MAX_DESCRIPTION_CHARS,
        remove_stop_words: bool = True,
        stop_words: Optional[frozenset[str]] = None,
    ):
        self.max_chars = max_chars
        self.remove_stop_words = remove_stop_words
        self.stop_words = stop_words

    def fit(self, X, y=None):
        return self

    def transform(self, X) -> list[str]:
        return [
            normalize_description(
                val,
                max_chars=self.max_chars,
                remove_stop_words=self.remove_stop_words,
                stop_words=self.stop_words,
            )
            for val in _extract_texts(X)
        ]

    def get_feature_names_out(self, input_features=None) -> np.ndarray:
        if input_features is None:
            return np.asarray(["description"], dtype=object)
        return np.asarray(input_features, dtype=object)


class SafeTfidfVectorizer(TfidfVectorizer):
    """``TfidfVectorizer`` with an explicit 0-column fallback on an all-empty corpus.

    When every training document normalizes to empty (e.g., all stop words or blanks),
    emits a ``(n_samples, 0)`` sparse matrix instead of raising sklearn's empty-vocabulary
    error so auxiliary features remain usable.
    """

    def fit(self, raw_documents, y=None):
        docs = list(raw_documents)
        try:
            super().fit(docs, y=y)
            self.empty_vocabulary_ = False
        except ValueError as exc:
            if "empty vocabulary" not in str(exc):
                raise
            self.empty_vocabulary_ = True
            self.vocabulary_ = {}
        return self

    def fit_transform(self, raw_documents, y=None):
        docs = list(raw_documents)
        try:
            out = super().fit_transform(docs, y=y)
            self.empty_vocabulary_ = False
            return out
        except ValueError as exc:
            if "empty vocabulary" not in str(exc):
                raise
            self.empty_vocabulary_ = True
            self.vocabulary_ = {}
            return sparse.csr_matrix((len(docs), 0), dtype=np.float64)

    def transform(self, raw_documents):
        docs = list(raw_documents)
        if getattr(self, "empty_vocabulary_", False):
            return sparse.csr_matrix((len(docs), 0), dtype=np.float64)
        return super().transform(docs)

    def get_feature_names_out(self, input_features=None):
        if getattr(self, "empty_vocabulary_", False):
            return np.asarray([], dtype=object)
        return super().get_feature_names_out(input_features)

    def __getstate__(self):
        state = super().__getstate__().copy()
        state.pop("_stop_words_id", None)
        return state


class SentenceEmbeddingTransformer(BaseEstimator, TransformerMixin):
    """Optional dense sentence-embedding transformer (e.g. ``all-MiniLM-L6-v2``).

    ``sentence-transformers`` is intentionally outside the default hashed lockfile and
    imported lazily only when ``FeatureConfig(use_embeddings=True)``. Pass ``encoder``
    (a callable mapping ``list[str] -> np.ndarray``) for unit tests or custom backends.
    """

    def __init__(
        self,
        model_name: str = DEFAULT_EMBEDDING_MODEL,
        normalize_embeddings: bool = True,
        batch_size: int = 32,
        encoder: Optional[Callable[[Iterable[str]], np.ndarray]] = None,
    ):
        self.model_name = model_name
        self.normalize_embeddings = normalize_embeddings
        self.batch_size = batch_size
        self.encoder = encoder

    def _get_encoder(self) -> Callable[[list[str]], np.ndarray]:
        if self.encoder is not None:
            return self.encoder
        model = getattr(self, "_model", None)
        if model is None:
            try:
                from sentence_transformers import SentenceTransformer
            except ImportError as exc:
                raise ImportError(
                    "SentenceEmbeddingTransformer requires the optional 'sentence-transformers' package "
                    "(pip install sentence-transformers)"
                ) from exc
            model = SentenceTransformer(self.model_name)
            self._model = model
        return lambda texts: model.encode(
            texts,
            batch_size=self.batch_size,
            show_progress_bar=False,
            convert_to_numpy=True,
            normalize_embeddings=False,
        )

    def _encode(self, texts: list[str]) -> np.ndarray:
        raw = np.asarray(self._get_encoder()(texts), dtype=np.float32)
        if raw.ndim == 1:
            raw = raw.reshape(len(texts), -1)
        if self.normalize_embeddings and raw.size > 0:
            norms = np.linalg.norm(raw, axis=1, keepdims=True)
            safe_norms = np.where(norms > 0, norms, 1.0)
            raw = raw / safe_norms
        return raw

    def fit(self, X, y=None):
        sample = self._encode([""])
        self.n_features_out_ = int(sample.shape[1])
        return self

    def transform(self, X) -> np.ndarray:
        texts = ["" if is_missing(t) else str(t) for t in _extract_texts(X)]
        if not texts:
            dim = getattr(self, "n_features_out_", 0)
            return np.empty((0, dim), dtype=np.float32)
        return self._encode(texts)

    def get_feature_names_out(self, input_features=None) -> np.ndarray:
        dim = getattr(self, "n_features_out_", 0)
        return np.asarray([f"emb_{i}" for i in range(dim)], dtype=object)

    def __getstate__(self):
        state = self.__dict__.copy()
        state.pop("_model", None)
        return state

    def __setstate__(self, state):
        self.__dict__.update(state)
