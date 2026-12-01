import numpy as np
import pytest
from sklearn.base import clone
from sklearn.linear_model import Ridge
from sklearn.model_selection import cross_val_score

from timesheet_ml.data.build_dataset import BuildConfig, prepare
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
