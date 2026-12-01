import joblib
import numpy as np
import pandas as pd
import pytest

from timesheet_ml.data.pseudonymize import PLACEHOLDERS
from timesheet_ml.features.text import (
    MAX_DESCRIPTION_CHARS,
    SafeTfidfVectorizer,
    SentenceEmbeddingTransformer,
    TextNormalizer,
    coerce_description,
    normalize_description,
)


class TestNormalizeDescription:
    @pytest.mark.parametrize("raw", ["", None, float("nan"), pd.NA, pd.NaT, "   \t\n  ", "!!! --- ??? ..."])
    def test_empty_nulls_and_punctuation_only(self, raw):
        assert normalize_description(raw) == ""

    def test_pandas_nullable_string_series_with_pd_na(self):
        series = pd.Series(["Fix COD-9 bug", pd.NA, None, "Review API"], dtype="string")
        out = TextNormalizer().fit_transform(series)
        assert out == ["fix tok_ticket bug", "", "", "review api"]

    def test_placeholder_straddling_1000_char_cutoff_does_not_emit_fragment(self):
        # 995 'q's + '<EMAIL>' (len 1002): must not emit 'emai'
        cut_email = "q" * 995 + "<EMAIL>"
        out = normalize_description(cut_email)
        assert out == "q" * 995
        assert "emai" not in out

        # Every COD-8 placeholder cut mid-token at the 1000-char boundary is cleanly dropped.
        for placeholder in PLACEHOLDERS:
            prefix_len = MAX_DESCRIPTION_CHARS - (len(placeholder) - 2)
            out_p = normalize_description("q" * prefix_len + placeholder)
            assert out_p == "q" * prefix_len

        # Complete placeholder fitting at or before char 1000 is preserved as tok_*.
        exact_fit = "q" * (MAX_DESCRIPTION_CHARS - len("<EMAIL>")) + "<EMAIL>"
        assert len(exact_fit) == MAX_DESCRIPTION_CHARS
        assert normalize_description(exact_fit) == ("q" * (MAX_DESCRIPTION_CHARS - len("<EMAIL>")) + " tok_email")

        before_cut = "q" * 990 + " <EMAIL> trailing words past cutoff"
        assert "tok_email" in normalize_description(before_cut).split()

    def test_fullwidth_nfkc_placeholder_at_1000_char_cutoff(self):
        # Fullwidth '＜ＥＭＡＩＬ＞' straddling the 1000-char boundary must not emit 'emai' after NFKC.
        fullwidth_cut = "q" * 995 + "\uff1c\uff25\uff2d\uff21\uff29\uff2c\uff1e"
        out = normalize_description(fullwidth_cut)
        assert out == "q" * 995
        assert "emai" not in out

        # With trailing text past the cutoff too.
        fullwidth_cut_trailing = fullwidth_cut + " trailing text"
        assert normalize_description(fullwidth_cut_trailing) == "q" * 995

        # Fullwidth placeholder fitting completely within 1000 chars normalizes to tok_email.
        fullwidth_fit = "q" * (MAX_DESCRIPTION_CHARS - len("<EMAIL>")) + "\uff1c\uff25\uff2d\uff21\uff29\uff2c\uff1e"
        assert normalize_description(fullwidth_fit) == ("q" * (MAX_DESCRIPTION_CHARS - len("<EMAIL>")) + " tok_email")

    def test_stop_words_only_becomes_empty(self):
        assert normalize_description("the and of to in for with on at") == ""
        kept = normalize_description("the and of to", remove_stop_words=False)
        assert kept == "the and of to"

    def test_lowercase_punctuation_and_stop_words(self):
        out = normalize_description("Fix the Front-End bug in billing's API, please!")
        assert out == "fix end bug billing s api"
        # Hyphenated words split cleanly; punctuation is removed; stop words ("the", "in", "please", "front") dropped.
        assert "!" not in out
        assert "," not in out
        assert out == out.lower()

    def test_ticket_ids_normalized_before_numbers(self):
        out = normalize_description("Resolve COD-9 and PROJ-1234 plus #166 regression")
        assert out.count("tok_ticket") == 3
        assert "cod" not in out
        assert "1234" not in out
        assert "166" not in out

    def test_numbers_and_dates_normalized_but_alphanumeric_identifiers_kept(self):
        out = normalize_description("Migrated oauth2 v2 endpoint on 2025-01-06 in 2.5h for 100% coverage (42 tests)")
        assert "oauth2" in out
        assert "v2" in out
        assert "2025" not in out
        assert "42" not in out
        assert "100" not in out
        assert out.count("tok_num") == 4

    def test_preserves_all_cod8_pii_placeholders(self):
        text = "Contact " + " ".join(PLACEHOLDERS) + " about billing"
        out = normalize_description(text)
        for placeholder in PLACEHOLDERS:
            expected_tok = f"tok_{placeholder.strip('<>').lower()}"
            assert expected_tok in out.split()

    def test_unicode_normalization_and_control_chars(self):
        # Full-width digits/letters, accented chars, CJK, emoji, smart quotes, zero-width space, BOM.
        raw = "\ufeff“Café” résumé\u200b naïve — 日本語タスク １２３ 🚀 COD-42"
        out = normalize_description(raw)
        tokens = out.split()
        assert "café" in tokens
        assert "résumé" in tokens
        assert "naïve" in tokens
        assert "日本語タスク" in tokens
        assert "tok_num" in tokens
        assert "tok_ticket" in tokens
        assert "\u200b" not in out
        assert "\ufeff" not in out
        assert "🚀" not in out

    def test_max_1000_chars_truncation(self):
        prefix = "billing " * 125  # 1000 chars exact
        assert len(prefix) == MAX_DESCRIPTION_CHARS
        suffix = "secret_tail_token_xyz"
        assert "secret_tail_token_xyz" not in normalize_description(prefix + suffix)
        # Just under 1000 chars retains the tail token.
        short_prefix = "billing " * 100
        assert "secret_tail_token_xyz" in normalize_description(short_prefix + suffix)

    def test_coerce_description_exact_boundary(self):
        s_999 = "a" * 999
        s_1000 = "a" * 1000
        s_1500 = "a" * 1500
        assert len(coerce_description(s_999)) == 999
        assert len(coerce_description(s_1000)) == 1000
        assert len(coerce_description(s_1500)) == 1000
        assert len(coerce_description(s_1500, max_chars=50)) == 50


class TestTextNormalizer:
    def test_accepts_series_dataframe_ndarray_and_list(self):
        norm = TextNormalizer()
        samples = ["Fix COD-9 bug!", "", None]
        expected = ["fix tok_ticket bug", "", ""]
        assert norm.fit_transform(samples) == expected
        assert norm.transform(pd.Series(samples)) == expected
        assert norm.transform(pd.DataFrame({"description": samples})) == expected
        assert norm.transform(np.asarray(samples, dtype=object)) == expected
        assert norm.transform(np.asarray(samples, dtype=object).reshape(-1, 1)) == expected

    def test_rejects_multi_column_dataframe(self):
        norm = TextNormalizer()
        with pytest.raises(ValueError, match="single-column"):
            norm.transform(pd.DataFrame({"a": ["x"], "b": ["y"]}))

    def test_feature_names_out(self):
        norm = TextNormalizer().fit(["hello"])
        assert list(norm.get_feature_names_out()) == ["description"]
        assert list(norm.get_feature_names_out(["custom"])) == ["custom"]


class TestSafeTfidfVectorizer:
    def test_all_empty_corpus_falls_back_to_zero_columns(self):
        vec = SafeTfidfVectorizer(analyzer="word", lowercase=False)
        X_train = vec.fit_transform(["", "", ""])
        assert X_train.shape == (3, 0)
        assert list(vec.get_feature_names_out()) == []
        X_test = vec.transform(["fix billing bug", ""])
        assert X_test.shape == (2, 0)

        vec_fit = SafeTfidfVectorizer(analyzer="word", lowercase=False).fit(["", ""])
        assert vec_fit.transform(["hello"]).shape == (1, 0)
        vec_nonempty = SafeTfidfVectorizer(analyzer="word", lowercase=False).fit(["fix billing bug"])
        assert vec_nonempty.transform(["fix"]).shape == (1, 3)


class TestSentenceEmbeddingTransformer:
    @staticmethod
    def _dummy_encoder(texts):
        # Deterministic 4-d embedding; empty text maps to zero vector to test safe L2 norm.
        rows = []
        for t in texts:
            if not t:
                rows.append([0.0, 0.0, 0.0, 0.0])
            else:
                rows.append([float(len(t)), float(len(t.split())), 1.0, 2.0])
        return np.asarray(rows, dtype=np.float32)

    def test_injectable_encoder_normalizes_and_handles_empty(self):
        emb = SentenceEmbeddingTransformer(encoder=self._dummy_encoder, normalize_embeddings=True)
        out = emb.fit_transform(["fix billing bug", "", "review pull request"])
        assert out.shape == (3, 4)
        assert np.all(np.isfinite(out))
        assert np.isclose(np.linalg.norm(out[0]), 1.0)
        assert np.allclose(out[1], 0.0)
        assert list(emb.get_feature_names_out()) == ["emb_0", "emb_1", "emb_2", "emb_3"]

    def test_empty_batch_returns_zero_rows_with_fitted_width(self):
        emb = SentenceEmbeddingTransformer(encoder=self._dummy_encoder).fit(["hello"])
        empty = emb.transform([])
        assert empty.shape == (0, 4)

    def test_missing_optional_package_raises_clear_error(self, monkeypatch):
        import builtins

        real_import = builtins.__import__

        def _block_st(name, *args, **kwargs):
            if name == "sentence_transformers":
                raise ImportError("blocked for test")
            return real_import(name, *args, **kwargs)

        monkeypatch.setattr(builtins, "__import__", _block_st)
        emb = SentenceEmbeddingTransformer(model_name="all-MiniLM-L6-v2")
        with pytest.raises(ImportError, match="sentence-transformers"):
            emb.fit(["hello world"])

    def test_pickle_drops_cached_model(self, tmp_path):
        emb = SentenceEmbeddingTransformer(model_name="all-MiniLM-L6-v2")
        emb._model = object()
        emb.n_features_out_ = 384
        path = tmp_path / "emb.joblib"
        joblib.dump(emb, path)
        reloaded = joblib.load(path)
        assert not hasattr(reloaded, "_model")
        assert reloaded.n_features_out_ == 384
