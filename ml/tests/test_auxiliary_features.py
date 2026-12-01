import numpy as np
import pandas as pd
import pytest

from timesheet_ml.features.auxiliary import (
    CANONICAL_COLUMNS,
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
        assert out.loc[0, "user_key"] == ""

    def test_derives_weekday_from_date_and_normalizes_department(self):
        adapter = InputFrameAdapter()
        rows = [
            {"description": "Task A", "date": "2025-01-06", "department": "engineering"},  # Monday = 0
            {"description": "Task B", "weekday": 4, "date": "2025-01-06", "department": "Custom Free Text"},
            {"description": "Task C", "date": "not-a-date", "department": None},
        ]
        out = adapter.transform(rows)
        assert out.loc[0, "weekday"] == 0.0
        assert out.loc[0, "department"] == "Engineering"
        # Explicit weekday takes precedence over date.
        assert out.loc[1, "weekday"] == 4.0
        assert out.loc[1, "department"] == "Other"
        assert np.isnan(out.loc[2, "weekday"])
        assert out.loc[2, "department"] == "Unknown"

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
        out = enc.fit_transform([0, 6, np.nan, None, -1, 7, "bad"])
        assert out.shape == (7, 8)
        assert out[0, 0] == 1.0 and out[0, 7] == 0.0
        assert out[1, 6] == 1.0 and out[1, 7] == 0.0
        for row_idx in range(2, 7):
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
                "Fix COD-9 bug",
                "Sprint 2025-01-06 took 3.5h",
                "w" * 1500,
            ]
        )
        assert out.shape == (5, 6)
        # Empty and None -> all zeros.
        assert np.allclose(out[0], 0.0)
        assert np.allclose(out[1], 0.0)
        # Ticket ID only -> has_ticket=1, has_number=0.
        assert out[2, 4] == 1.0
        assert out[2, 5] == 0.0
        # Date & duration -> has_ticket=0, has_number=1.
        assert out[3, 4] == 0.0
        assert out[3, 5] == 1.0
        # Truncated to 1000 chars.
        assert out[4, 0] == 1000.0
        assert np.isclose(out[4, 1], np.log1p(1000.0))


class TestUserHistoricalMeanEncoder:
    def test_tenant_isolation_zero_smoothing(self):
        users = ["user_a", "user_a", "user_b", "user_b"]
        y1 = np.array([1.0, 3.0, 10.0, 14.0])
        y2 = np.array([1.0, 3.0, 0.5, 0.5])  # Change user_b dramatically.

        enc1 = UserHistoricalMeanEncoder(smoothing=0.0).fit(users, y1)
        enc2 = UserHistoricalMeanEncoder(smoothing=0.0).fit(users, y2)

        assert np.allclose(enc1.transform(["user_a"]), [[2.0, 1.0]])
        assert np.allclose(enc2.transform(["user_a"]), [[2.0, 1.0]])
        assert np.allclose(enc1.transform(["user_b"]), [[12.0, 1.0]])
        assert np.allclose(enc2.transform(["user_b"]), [[0.5, 1.0]])

    def test_leave_one_out_prevents_self_target_leakage(self):
        users = ["user_a", "user_a", "user_a", "user_b"]
        y = np.array([1.0, 1.0, 10.0, 4.0])
        enc = UserHistoricalMeanEncoder(smoothing=0.0, leave_one_out=True)
        train_feats = enc.fit_transform(users, y)

        # Row 2 (y=10.0) must see mean of rows 0 and 1 -> 1.0, NOT 4.0!
        assert np.allclose(train_feats[2], [1.0, 1.0])
        # Row 0 (y=1.0) sees mean of rows 1 and 2 -> (1.0 + 10.0) / 2 = 5.5.
        assert np.allclose(train_feats[0], [5.5, 1.0])
        # Single-row user_b falls back to global mean during LOO fit_transform.
        assert np.allclose(train_feats[3], [np.mean(y), 0.0])
        # At transform (val/test/serving) time, user_b uses its full training mean.
        assert np.allclose(enc.transform(["user_b"]), [[4.0, 1.0]])

    def test_smoothing_and_unseen_user_fallback(self):
        users = ["user_a", "user_a", "user_b", "user_b"]
        y = np.array([1.0, 1.0, 5.0, 5.0])  # global_mean = 3.0
        enc = UserHistoricalMeanEncoder(smoothing=2.0).fit(users, y)
        # user_a: (2.0 + 2 * 3.0) / (2 + 2) = 2.0
        assert np.allclose(enc.transform(["user_a"]), [[2.0, 1.0]])
        # Unseen / empty / None user falls back to global_mean=3.0 with has_history=0.
        assert np.allclose(enc.transform(["user_unknown", "", None]), [[3.0, 0.0], [3.0, 0.0], [3.0, 0.0]])

    def test_unsupervised_fit_and_validation(self):
        enc = UserHistoricalMeanEncoder().fit(["user_a", "user_b"])
        assert np.allclose(enc.transform(["user_a"]), [[0.0, 0.0]])
        with pytest.raises(ValueError, match="smoothing"):
            UserHistoricalMeanEncoder(smoothing=-1.0).fit(["user_a"], [1.0])
        with pytest.raises(ValueError, match="mismatch"):
            UserHistoricalMeanEncoder().fit(["user_a", "user_b"], [1.0])
