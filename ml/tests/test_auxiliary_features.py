import numpy as np
import pandas as pd
import pytest

from timesheet_ml.features.auxiliary import (
    CANONICAL_COLUMNS,
    INVALID_DATE_TOKEN,
    MISSING_TOKEN,
    DescriptionStatsEncoder,
    InputFrameAdapter,
    UserHistoricalMeanEncoder,
    WeekdayEncoder,
)


class TestInputFrameAdapter:
    def test_single_serving_dict_with_minimal_fields(self):
        adapter = InputFrameAdapter()
        out = adapter.fit_transform({"description": "Fix billing bug"})
        assert list(out.columns) == list(CANONICAL_COLUMNS)
        assert len(out) == 1
        assert out.loc[0, "description"] == "Fix billing bug"
        assert out.loc[0, "client_key"] == MISSING_TOKEN
        assert out.loc[0, "department"] == "Unknown"
        assert np.isnan(out.loc[0, "weekday"])
        assert out.loc[0, "date"] == ""
        assert out.loc[0, "user_key"] == ""

    def test_derives_weekday_date_and_normalizes_department(self):
        adapter = InputFrameAdapter()
        rows = [
            {"description": "Task A", "date": "2025-01-06", "department": "engineering"},  # Monday = 0
            {"description": "Task B", "weekday": 4, "date": "2025-01-06", "department": "Custom Free Text"},
            {"description": "Task C", "date": "not-a-date", "department": None},
        ]
        out = adapter.transform(rows)
        assert out.loc[0, "weekday"] == 0.0
        assert out.loc[0, "date"] == "2025-01-06"
        assert out.loc[0, "department"] == "Engineering"
        # Explicit weekday takes precedence over date.
        assert out.loc[1, "weekday"] == 4.0
        assert out.loc[1, "date"] == "2025-01-06"
        assert out.loc[1, "department"] == "Other"
        assert np.isnan(out.loc[2, "weekday"])
        assert out.loc[2, "date"] == INVALID_DATE_TOKEN
        assert out.loc[2, "department"] == "Unknown"

    def test_utc_offset_epoch_ms_and_invalid_date_parsing(self):
        adapter = InputFrameAdapter()
        rows = [
            {"description": "A", "date": "2025-01-02"},
            {"description": "B", "date": "2025-01-01T23:30:00-02:00"},
            {"description": "C", "date": 1735776000000},
            {"description": "D", "date": "1735776000000"},
            {"description": "E", "date": np.int64(1735776000000)},
            {"description": "F", "date": True},
            {"description": "G", "date": 10**20},
            {"description": "H", "date": "   "},
        ]
        out = adapter.transform(rows)
        for idx in range(5):
            assert out.loc[idx, "date"] == "2025-01-02"
            assert out.loc[idx, "weekday"] == 3.0
        assert out.loc[5, "date"] == INVALID_DATE_TOKEN
        assert out.loc[6, "date"] == INVALID_DATE_TOKEN
        assert out.loc[7, "date"] == ""

    def test_nullable_pandas_pd_na_across_all_columns(self):
        df = pd.DataFrame(
            {
                "description": pd.Series([pd.NA, "Fix bug"], dtype="string"),
                "client_key": pd.Series([pd.NA, "client_1"], dtype="string"),
                "department": pd.Series([pd.NA, "Engineering"], dtype="string"),
                "weekday": pd.Series([pd.NA, 2], dtype="Int64"),
                "date": pd.Series([pd.NA, "2025-01-08"], dtype="string"),
                "user_key": pd.Series([pd.NA, "user_1"], dtype="string"),
            }
        )
        out = InputFrameAdapter().transform(df)
        assert out.loc[0, "description"] == ""
        assert out.loc[0, "client_key"] == MISSING_TOKEN
        assert out.loc[0, "department"] == "Unknown"
        assert np.isnan(out.loc[0, "weekday"])
        assert out.loc[0, "date"] == ""
        assert out.loc[0, "user_key"] == ""

    def test_empty_dataframe_preserves_canonical_columns(self):
        adapter = InputFrameAdapter()
        out = adapter.transform(pd.DataFrame({"description": []}))
        assert list(out.columns) == list(CANONICAL_COLUMNS)
        assert len(out) == 0

    def test_does_not_mutate_input_dataframe_and_clamps_description(self):
        raw = pd.DataFrame({"description": ["x" * 1500]})
        adapter = InputFrameAdapter(max_description_chars=1000)
        out = adapter.transform(raw)
        assert len(raw.loc[0, "description"]) == 1500
        assert len(out.loc[0, "description"]) == 1000

    def test_rejects_invalid_input_type(self):
        with pytest.raises(TypeError, match="DataFrame"):
            InputFrameAdapter().transform("plain string")


class TestWeekdayEncoder:
    def test_one_hot_and_missing_indicator(self):
        enc = WeekdayEncoder()
        out = enc.fit_transform([0, 6, np.nan, None, pd.NA, -1, 7, "bad"])
        assert out.shape == (8, 8)
        assert out[0, 0] == 1.0 and out[0, 7] == 0.0
        assert out[1, 6] == 1.0 and out[1, 7] == 0.0
        for row_idx in range(2, 8):
            assert out[row_idx, :7].sum() == 0.0
            assert out[row_idx, 7] == 1.0
        assert list(enc.get_feature_names_out()) == [*(f"weekday_{i}" for i in range(7)), "weekday_missing"]


class TestDescriptionStatsEncoder:
    def test_stats_for_empty_ticket_number_and_truncated_text(self):
        enc = DescriptionStatsEncoder(max_chars=1000)
        out = enc.fit_transform(
            [
                "",
                None,
                pd.NA,
                "Fix COD-9 bug",
                "Sprint 2025-01-06 took 3.5h",
                "w" * 1500,
            ]
        )
        assert out.shape == (6, 6)
        assert np.allclose(out[0], 0.0)
        assert np.allclose(out[1], 0.0)
        assert np.allclose(out[2], 0.0)
        assert out[3, 4] == 1.0
        assert out[3, 5] == 0.0
        assert out[4, 4] == 0.0
        assert out[4, 5] == 1.0
        assert out[5, 0] == 1000.0
        assert np.isclose(out[5, 1], np.log1p(1000.0))


class TestUserHistoricalMeanEncoder:
    def test_strictly_earlier_chronology_and_same_day_ties(self):
        df = pd.DataFrame(
            {
                "user_key": ["user_a", "user_a", "user_a", "user_a"],
                "date": ["2025-01-01", "2025-01-01", "2025-01-02", "2025-01-05"],
            }
        )
        y = np.array([2.0, 6.0, 10.0, 1.0])
        enc = UserHistoricalMeanEncoder()
        train_feats = enc.fit_transform(df, y)

        # Both Jan 1 tie rows have no strictly earlier history -> cold start (0.0, 0.0).
        assert np.allclose(train_feats[0], [0.0, 0.0])
        assert np.allclose(train_feats[1], [0.0, 0.0])
        # Jan 2 sees mean of both Jan 1 rows: (2 + 6) / 2 = 4.0.
        assert np.allclose(train_feats[2], [4.0, 1.0])
        # Jan 5 sees mean of Jan 1 + Jan 2: (2 + 6 + 10) / 3 = 6.0.
        assert np.allclose(train_feats[3], [6.0, 1.0])
        # Dated transform on training data matches fit_transform identically.
        assert np.allclose(enc.transform(df), train_feats)
        # Future holdout date (and undated serving) sees full frozen training mean: (2+6+10+1)/4 = 4.75.
        assert np.allclose(enc.transform(pd.DataFrame({"user_key": ["user_a"], "date": ["2025-02-01"]})), [[4.75, 1.0]])
        assert np.allclose(enc.transform(pd.DataFrame({"user_key": ["user_a"], "date": [""]})), [[4.75, 1.0]])

    def test_zero_own_target_future_and_cross_tenant_leakage(self):
        df = pd.DataFrame(
            {
                "user_key": ["user_a", "user_a", "user_b", ""],
                "date": ["2025-01-01", "2025-01-02", "2025-01-01", "2025-01-01"],
            }
        )
        y_base = np.array([2.0, 4.0, 8.0, 10.0])

        for smoothing, prior in [(0.0, 0.0), (5.0, 2.0)]:
            base_enc = UserHistoricalMeanEncoder(smoothing=smoothing, prior=prior)
            base_train = base_enc.fit_transform(df, y_base)
            holdout = pd.DataFrame({"user_key": ["user_a", "user_c", ""], "date": ["2025-02-01", "2025-02-01", ""]})
            base_holdout = base_enc.transform(holdout)

            # Perturb each row's own target by +8 -> that row's own training feature never moves.
            for idx in range(len(y_base)):
                y_pert = y_base.copy()
                y_pert[idx] += 8.0
                pert_train = UserHistoricalMeanEncoder(smoothing=smoothing, prior=prior).fit_transform(df, y_pert)
                assert np.array_equal(pert_train[idx], base_train[idx])

            # Perturb user_a's later row (Jan 2) by +8 -> Jan 1 feature never moves.
            y_later = y_base.copy()
            y_later[1] += 8.0
            later_train = UserHistoricalMeanEncoder(smoothing=smoothing, prior=prior).fit_transform(df, y_later)
            assert np.array_equal(later_train[0], base_train[0])

            # Perturb tenant B's target by +8 -> tenant A (train & holdout) and unseen C never move.
            y_other = y_base.copy()
            y_other[2] += 8.0
            other_enc = UserHistoricalMeanEncoder(smoothing=smoothing, prior=prior)
            other_train = other_enc.fit_transform(df, y_other)
            other_holdout = other_enc.transform(holdout)
            assert np.array_equal(other_train[:2], base_train[:2])
            assert np.array_equal(other_holdout, base_holdout)

    def test_smoothing_toward_target_independent_prior(self):
        df = pd.DataFrame({"user_key": ["user_a", "user_a"], "date": ["2025-01-01", "2025-01-02"]})
        y = np.array([6.0, 10.0])
        enc = UserHistoricalMeanEncoder(smoothing=2.0, prior=2.0)
        train_feats = enc.fit_transform(df, y)
        # Jan 1 cold start -> prior=2.0, has_history=0.
        assert np.allclose(train_feats[0], [2.0, 0.0])
        # Jan 2 -> (6.0 + 2 * 2.0) / (1 + 2) = 10/3.
        assert np.allclose(train_feats[1], [10.0 / 3.0, 1.0])
        # Unseen user -> prior=2.0, has_history=0.
        assert np.allclose(enc.transform(["user_unknown", "", None]), [[2.0, 0.0], [2.0, 0.0], [2.0, 0.0]])

    def test_undated_training_rows_do_not_leak_and_unsupervised_fit(self):
        enc = UserHistoricalMeanEncoder().fit(["user_a", "user_b"])
        assert np.allclose(enc.transform(["user_a"]), [[0.0, 0.0]])

        # Undated training rows get cold-start during fit_transform, frozen mean during transform.
        enc_undated = UserHistoricalMeanEncoder()
        ft = enc_undated.fit_transform(pd.DataFrame({"user_key": ["user_a", "user_a"]}), [2.0, 8.0])
        assert np.allclose(ft, [[0.0, 0.0], [0.0, 0.0]])
        assert np.allclose(enc_undated.transform(np.array([["user_a"]])), [[5.0, 1.0]])
        # Undated user queried with a dated row still cold-starts (no dated history).
        assert np.allclose(enc_undated.transform(np.array([["user_a", "2025-01-05"]])), [[0.0, 0.0]])
        # Non-standard 2-column DataFrame works positionally too.
        enc_pos = UserHistoricalMeanEncoder().fit(
            pd.DataFrame({"u": ["user_a"], "d": [np.float64(1735689600000.0)]}), [4.0]
        )
        assert np.allclose(enc_pos.transform(np.array([["user_a", "2025-01-02"]])), [[4.0, 1.0]])
        assert np.allclose(enc_pos.transform(np.array([["user_a", INVALID_DATE_TOKEN]])), [[0.0, 0.0]])

        with pytest.raises(ValueError, match="smoothing"):
            UserHistoricalMeanEncoder(smoothing=-1.0).fit(["user_a"], [1.0])
        with pytest.raises(ValueError, match="mismatch"):
            UserHistoricalMeanEncoder().fit(["user_a", "user_b"], [1.0])
        with pytest.raises(ValueError, match="1 or 2 columns"):
            UserHistoricalMeanEncoder().transform(pd.DataFrame({"a": [1], "b": [2], "c": [3]}))
        with pytest.raises(ValueError, match="1 or 2 columns"):
            UserHistoricalMeanEncoder().transform(np.zeros((1, 3)))
