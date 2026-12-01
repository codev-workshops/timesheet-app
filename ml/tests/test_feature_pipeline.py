import numpy as np
import pandas as pd
import pytest
from sklearn.base import clone
from sklearn.linear_model import Ridge
from sklearn.model_selection import cross_val_score

from timesheet_ml.data.build_dataset import BuildConfig, prepare
from timesheet_ml.data.pseudonymize import PLACEHOLDERS
from timesheet_ml.features import (
    FeatureConfig,
    build_feature_pipeline,
    build_model_pipeline,
    get_feature_names,
    load_pipeline,
    save_pipeline,
)


@pytest.fixture
def synthetic_splits(small_config):
    df, _ = prepare(BuildConfig(use_synthetic=True, synthetic=small_config))
    return (
        df[df["split"] == "train"].reset_index(drop=True),
        df[df["split"] == "validation"].reset_index(drop=True),
        df[df["split"] == "test"].reset_index(drop=True),
    )


class TestFeaturePipelineOnCod8Contract:
    def test_fit_transform_on_cod8_synthetic_splits(self, synthetic_splits):
        train_df, val_df, test_df = synthetic_splits
        pipe = build_feature_pipeline()

        X_train = pipe.fit_transform(train_df, train_df["hours"])
        X_val = pipe.transform(val_df)
        X_test = pipe.transform(test_df)

        names = get_feature_names(pipe)
        assert X_train.shape[0] == len(train_df)
        assert X_val.shape[0] == len(val_df)
        assert X_test.shape[0] == len(test_df)
        assert X_train.shape[1] == X_val.shape[1] == X_test.shape[1] == len(names)

        # Verify all expected feature groups are present.
        assert any(n.startswith("text__word_tfidf__") for n in names)
        assert any(n.startswith("text__char_tfidf__") for n in names)
        assert any(n.startswith("client__client_key_") for n in names)
        assert any(n.startswith("department__department_") for n in names)
        assert any(n.startswith("weekday__weekday_") for n in names)
        assert any(n.startswith("text_stats__desc_") for n in names)
        assert "user_history__user_hist_mean" in names
        assert "user_history__user_has_history" in names

        # All values must be finite.
        assert np.all(np.isfinite(X_train.toarray()))
        assert np.all(np.isfinite(X_val.toarray()))
        assert np.all(np.isfinite(X_test.toarray()))

    def test_train_and_serving_use_exact_same_serialized_pipeline(self, synthetic_splits, tmp_path):
        train_df, _, test_df = synthetic_splits
        model_pipe = build_model_pipeline(Ridge(alpha=1.0))
        model_pipe.fit(train_df, train_df["hours"])

        in_memory_features = model_pipe.named_steps["features"].transform(test_df).toarray()
        in_memory_preds = model_pipe.predict(test_df)

        artifact = save_pipeline(model_pipe, tmp_path / "duration_pipeline.joblib")
        serving_pipe = load_pipeline(artifact)

        served_features = serving_pipe.named_steps["features"].transform(test_df).toarray()
        served_preds = serving_pipe.predict(test_df)

        assert np.allclose(in_memory_features, served_features, atol=1e-12)
        assert np.allclose(in_memory_preds, served_preds, atol=1e-12)
        assert get_feature_names(model_pipe) == get_feature_names(serving_pipe)

        # Single-row dict payload matching test_df.iloc[0] gives identical prediction.
        row_dict = test_df.iloc[0].to_dict()
        assert np.isclose(serving_pipe.predict(row_dict)[0], served_preds[0], atol=1e-12)

    def test_serving_handles_minimal_and_edge_case_payloads(self, synthetic_splits, tmp_path):
        train_df, _, _ = synthetic_splits
        model_pipe = build_model_pipeline(Ridge(alpha=1.0)).fit(train_df, train_df["hours"])
        serving_pipe = load_pipeline(save_pipeline(model_pipe, tmp_path / "model.joblib"))

        edge_payloads = [
            {"description": "Implement billing API endpoint"},
            {"description": ""},
            {"description": None},
            {"description": "Café résumé 日本語 🚀 COD-99 2.5h", "date": "2025-05-01"},
            {"description": "a " * 1200, "department": "Unseen Dept", "client_key": "client_unseen"},
        ]
        preds = serving_pipe.predict(edge_payloads)
        assert preds.shape == (len(edge_payloads),)
        assert np.all(np.isfinite(preds))

    def test_optional_embeddings_branch_integrates_with_pipeline(self, synthetic_splits):
        train_df, _, test_df = synthetic_splits

        def _fake_encoder(texts):
            return np.asarray([[float(len(t)), 1.0, 0.5] for t in texts], dtype=np.float32)

        base_pipe = build_feature_pipeline(FeatureConfig(use_embeddings=False))
        emb_pipe = build_feature_pipeline(FeatureConfig(use_embeddings=True), embedding_encoder=_fake_encoder)

        X_base = base_pipe.fit_transform(train_df, train_df["hours"])
        X_emb = emb_pipe.fit_transform(train_df, train_df["hours"])

        assert X_emb.shape[1] == X_base.shape[1] + 3
        emb_names = get_feature_names(emb_pipe)
        assert "text__embeddings__emb_0" in emb_names
        assert "text__embeddings__emb_2" in emb_names

        model_pipe = build_model_pipeline(
            Ridge(alpha=1.0),
            FeatureConfig(use_embeddings=True),
            embedding_encoder=_fake_encoder,
        ).fit(train_df, train_df["hours"])
        preds = model_pipe.predict(test_df)
        assert preds.shape == (len(test_df),)
        assert np.all(np.isfinite(preds))

    def test_sklearn_clone_and_cross_val_score_compatibility(self, synthetic_splits):
        train_df, _, _ = synthetic_splits
        model_pipe = build_model_pipeline(Ridge(alpha=1.0))
        cloned = clone(model_pipe)
        assert isinstance(cloned, type(model_pipe))

        scores = cross_val_score(model_pipe, train_df, train_df["hours"], cv=3, scoring="neg_mean_absolute_error")
        assert scores.shape == (3,)
        assert np.all(np.isfinite(scores))

    def test_save_and_load_reject_non_pipeline(self, tmp_path):
        import joblib

        with pytest.raises(TypeError, match="Pipeline"):
            save_pipeline({"not": "a pipeline"}, tmp_path / "bad.joblib")

        bad_path = tmp_path / "not_pipeline.joblib"
        joblib.dump({"not": "a pipeline"}, bad_path)
        with pytest.raises(TypeError, match="Pipeline"):
            load_pipeline(bad_path)


class TestQeRegressions:
    def test_default_pipeline_history_invariance_and_chronology(self):
        train_df = pd.DataFrame(
            {
                "description": [
                    "Implement billing endpoint",
                    "Review billing pull request",
                    "Write billing unit tests",
                    "Prepare budget report",
                    "Triage support ticket",
                ],
                "client_key": ["client_a1", "client_a1", "client_a1", "client_b1", None],
                "department": ["Engineering", "Engineering", "Engineering", "Finance", "Support"],
                "date": ["2025-01-01", "2025-01-01", "2025-01-02", "2025-01-01", "2025-01-01"],
                "weekday": [2, 2, 3, 2, 2],
                "user_key": ["user_a", "user_a", "user_a", "user_b", None],
            }
        )
        y_base = np.array([2.0, 6.0, 4.0, 8.0, 10.0])
        holdout_df = pd.DataFrame(
            {
                "description": ["Fix billing bug", "Draft launch email", "Weekly status meeting"],
                "client_key": ["client_a1", "client_c1", None],
                "department": ["Engineering", "Marketing", "Unknown"],
                "date": ["2025-02-01", "2025-02-01", None],
                "user_key": ["user_a", "user_unseen", None],
            }
        )

        pipe_base = build_feature_pipeline()
        X_base = pipe_base.fit_transform(train_df, y_base).toarray()
        X_holdout_base = pipe_base.transform(holdout_df).toarray()

        # 1. Perturb each row's own target -> its own training row is bit-identical.
        for idx in range(len(y_base)):
            y_pert = y_base.copy()
            y_pert[idx] += 8.0
            X_pert = build_feature_pipeline().fit_transform(train_df, y_pert).toarray()
            assert np.array_equal(X_pert[idx], X_base[idx])

        # 2. Perturb user_a's same-day tie row (row 1) -> row 0 is bit-identical.
        y_tie = y_base.copy()
        y_tie[1] += 8.0
        X_tie = build_feature_pipeline().fit_transform(train_df, y_tie).toarray()
        assert np.array_equal(X_tie[0], X_base[0])

        # 3. Perturb user_a's later day (row 2, Jan 2) -> both Jan 1 rows are bit-identical.
        y_future = y_base.copy()
        y_future[2] += 8.0
        X_future = build_feature_pipeline().fit_transform(train_df, y_future).toarray()
        assert np.array_equal(X_future[:2], X_base[:2])

        # 4. Perturb tenant B (row 3) -> tenant A (train & holdout), unseen user, and missing user are bit-identical.
        y_other = y_base.copy()
        y_other[3] += 8.0
        pipe_other = build_feature_pipeline()
        X_other = pipe_other.fit_transform(train_df, y_other).toarray()
        X_holdout_other = pipe_other.transform(holdout_df).toarray()
        assert np.array_equal(X_other[:3], X_base[:3])
        assert np.array_equal(X_other[4], X_base[4])
        assert np.array_equal(X_holdout_other, X_holdout_base)

    def test_all_empty_normalized_corpus_and_all_placeholder_serving(self, tmp_path):
        empty_df = pd.DataFrame(
            {
                "description": pd.Series(["", "   ", "the and of", pd.NA], dtype="string"),
                "client_key": ["client_a", "client_a", "client_b", "client_b"],
                "department": ["Engineering", "Engineering", "Design", "Design"],
                "date": ["2025-01-01", "2025-01-02", "2025-01-01", "2025-01-02"],
                "user_key": ["user_a", "user_a", "user_b", "user_b"],
            }
        )
        y = np.array([1.0, 2.0, 3.0, 4.0])

        model_pipe = build_model_pipeline(Ridge(alpha=1.0)).fit(empty_df, y)
        names = get_feature_names(model_pipe)
        assert not any(n.startswith("text__") for n in names)

        reloaded = load_pipeline(save_pipeline(model_pipe, tmp_path / "empty_corpus.joblib"))
        all_placeholders = " ".join(PLACEHOLDERS)
        preds = reloaded.predict(
            [
                {"description": all_placeholders, "user_key": "user_a"},
                {"description": "q" * 995 + "<EMAIL>"},
                {"description": pd.NA},
            ]
        )
        assert preds.shape == (3,)
        assert np.all(np.isfinite(preds))

    def test_serialized_pipeline_date_parity_invalid_vs_omitted(self, tmp_path):
        train_df = pd.DataFrame(
            {
                "description": [
                    "Implement billing endpoint",
                    "Review billing pull request",
                    "Write billing unit tests",
                    "Deploy billing service",
                ],
                "client_key": ["client_a1"] * 4,
                "department": ["Engineering"] * 4,
                "date": ["2025-01-01", "2025-01-01", "2025-01-02", "2025-01-05"],
                "user_key": ["user_a"] * 4,
            }
        )
        y = np.array([2.0, 6.0, 10.0, 1.0])

        model_pipe = build_model_pipeline(Ridge(alpha=1.0)).fit(train_df, y)
        reloaded = load_pipeline(save_pipeline(model_pipe, tmp_path / "date_parity.joblib"))
        feat_pipe = reloaded.named_steps["features"]
        names = get_feature_names(reloaded)
        hist_mean_idx = names.index("user_history__user_hist_mean")
        hist_flag_idx = names.index("user_history__user_has_history")

        base_payload = {
            "description": "Fix billing bug",
            "client_key": "client_a1",
            "department": "Engineering",
            "user_key": "user_a",
        }

        def _to_dense(mat):
            return mat.toarray() if hasattr(mat, "toarray") else np.asarray(mat)

        # Three equivalent COD-8 UTC representations of 2025-01-02 -> identical features & predictions, history [4.0, 1.0].
        equiv_rows = [
            {**base_payload, "date": "2025-01-02"},
            {**base_payload, "date": "2025-01-01T23:30:00-02:00"},
            {**base_payload, "date": 1735776000000},
        ]
        X_equiv = _to_dense(feat_pipe.transform(equiv_rows))
        preds_equiv = reloaded.predict(equiv_rows)
        assert np.array_equal(X_equiv[0], X_equiv[1])
        assert np.array_equal(X_equiv[0], X_equiv[2])
        assert np.allclose(X_equiv[0, [hist_mean_idx, hist_flag_idx]], [4.0, 1.0])
        assert np.allclose(preds_equiv[0], preds_equiv[1], rtol=0.0, atol=1e-12)
        assert np.allclose(preds_equiv[0], preds_equiv[2], rtol=0.0, atol=1e-12)

        # Supplied invalid date explicitly cold-starts [0.0, 0.0] (never silently uses full history).
        X_invalid = _to_dense(feat_pipe.transform([{**base_payload, "date": "invalid"}]))
        assert np.allclose(X_invalid[0, [hist_mean_idx, hist_flag_idx]], [0.0, 0.0])

        # Omitted date uses the documented frozen full training history [4.75, 1.0].
        X_omitted = _to_dense(feat_pipe.transform([base_payload]))
        assert np.allclose(X_omitted[0, [hist_mean_idx, hist_flag_idx]], [4.75, 1.0])
