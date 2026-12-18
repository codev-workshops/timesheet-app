"""Unit and end-to-end tests for the work-entry hours evaluation harness."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from ml.evaluation.config import EvaluationConfig
from ml.evaluation.data_loader import load_and_prepare_data
from ml.evaluation.metrics import compute_regression_metrics
from ml.evaluation.model import BaselineHoursModel
from ml.evaluation.report import analyze_dimension
from ml.evaluation.run_evaluation import main as cli_main
from ml.evaluation.run_evaluation import run_evaluation
from ml.evaluation.sample_data import generate_sample_tables, write_sample_data
from ml.evaluation.splitter import split_dataset


def test_config_rejects_invalid_ratios(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="sum to 1.0"):
        EvaluationConfig(
            data_path=tmp_path / "data.csv",
            train_ratio=0.6,
            val_ratio=0.2,
            test_ratio=0.1,
        )


@pytest.mark.parametrize("fmt,ext", [("csv", ".csv"), ("json", ".json"), ("sqlite", ".db")])
def test_load_and_run_all_formats(tmp_path: Path, fmt: str, ext: str) -> None:
    data_path = tmp_path / f"sample{ext}"
    write_sample_data(data_path, fmt=fmt, n_rows=120, seed=7)

    out_dir = tmp_path / f"out_{fmt}"
    config = EvaluationConfig(data_path=data_path, output_dir=out_dir, random_seed=7)
    report = run_evaluation(config)

    assert report["data_summary"]["source_format"] == fmt
    assert report["data_summary"]["cleaned_rows"] == 120
    assert sum(report["split_counts"].values()) == 120

    for split_name in ("train", "val", "test"):
        m = report["split_metrics"][split_name]
        assert m["rmse"] is not None and m["rmse"] >= 0
        assert m["mae"] is not None and m["mae"] >= 0
        assert m["r2"] is not None

    json_path = out_dir / "metrics_report.json"
    md_path = out_dir / "summary.md"
    assert json_path.exists()
    assert md_path.exists()

    loaded = json.loads(json_path.read_text(encoding="utf-8"))
    assert "split_metrics" in loaded
    assert "per_segment_metrics" in loaded
    assert "bias_analysis" in loaded

    md_text = md_path.read_text(encoding="utf-8")
    assert "## Per-Split Regression Metrics" in md_text
    assert "## Per-Client Segment Breakdown" in md_text
    assert "## Per-Project Type Breakdown" in md_text
    assert "## Bias Findings" in md_text


def test_json_separate_tables_join(tmp_path: Path) -> None:
    clients_df, entries_df = generate_sample_tables(n_rows=40, seed=11)
    json_path = tmp_path / "export.json"
    payload = {
        "clients": clients_df.to_dict(orient="records"),
        "work_entries": entries_df.to_dict(orient="records"),
    }
    json_path.write_text(json.dumps(payload), encoding="utf-8")

    config = EvaluationConfig(data_path=json_path)
    df, summary = load_and_prepare_data(config)

    assert summary.cleaned_rows == 40
    assert "department" in df.columns
    assert "client_name" in df.columns
    assert (df["department"] != "Unknown").all()


def test_cleaning_drops_null_hours_and_bad_dates(tmp_path: Path) -> None:
    csv_path = tmp_path / "dirty.csv"
    raw = pd.DataFrame(
        [
            {"id": 1, "client_id": 1, "hours": 4.0, "description": "Fix bug", "date": "2025-03-01", "department": "Engineering"},
            {"id": 2, "client_id": 1, "hours": None, "description": "Null hours", "date": "2025-03-02", "department": "Engineering"},
            {"id": 3, "client_id": 1, "hours": "bad", "description": "Bad hours", "date": "2025-03-03", "department": "Engineering"},
            {"id": 4, "client_id": 2, "hours": 3.5, "description": "Bad date", "date": "not-a-date", "department": "Design"},
            {"id": 5, "client_id": 2, "hours": 2.5, "description": "Standup meeting", "date": "2025-03-05", "department": "Design"},
        ]
    )
    raw.to_csv(csv_path, index=False)

    config = EvaluationConfig(data_path=csv_path)
    df, summary = load_and_prepare_data(config)

    assert summary.raw_rows == 5
    assert summary.dropped_null_or_invalid_hours == 2
    assert summary.dropped_invalid_dates == 1
    assert summary.cleaned_rows == 2
    assert df["project_type"].tolist() == ["bugfix", "meeting"]
    assert df["day_of_week"].tolist() == [5, 2]
    assert df["is_weekend"].tolist() == [1, 0]
    assert df["month"].tolist() == [3, 3]


def test_category_derivation_from_client_name(tmp_path: Path) -> None:
    data_path = tmp_path / "sample.csv"
    write_sample_data(data_path, fmt="csv", n_rows=30, seed=3)

    config = EvaluationConfig(
        data_path=data_path,
        category_source="client_name",
        category_mode="direct",
    )
    df, _ = load_and_prepare_data(config)
    assert set(df["project_type"].unique()) == set(df["client_name"].unique())


def test_splitter_is_deterministic(tmp_path: Path) -> None:
    data_path = tmp_path / "sample.csv"
    write_sample_data(data_path, fmt="csv", n_rows=100, seed=1)
    df, _ = load_and_prepare_data(EvaluationConfig(data_path=data_path))

    s1 = split_dataset(df, 0.7, 0.15, 0.15, random_seed=99)
    s2 = split_dataset(df, 0.7, 0.15, 0.15, random_seed=99)
    s3 = split_dataset(df, 0.7, 0.15, 0.15, random_seed=100)

    pd.testing.assert_frame_equal(s1.train, s2.train)
    pd.testing.assert_frame_equal(s1.val, s2.val)
    pd.testing.assert_frame_equal(s1.test, s2.test)
    assert not s1.test["id"].equals(s3.test["id"])


def test_model_handles_unseen_categories() -> None:
    train_df = pd.DataFrame(
        {
            "day_of_week": [0, 1, 2, 3],
            "month": [1, 2, 3, 4],
            "is_weekend": [0, 0, 0, 0],
            "description_length": [10, 20, 30, 40],
            "client_id": ["1", "1", "2", "2"],
            "department": ["Engineering", "Engineering", "Design", "Design"],
            "project_type": ["development", "bugfix", "design", "meeting"],
            "hours": [4.0, 3.0, 5.0, 2.0],
        }
    )
    test_df = pd.DataFrame(
        {
            "day_of_week": [4],
            "month": [5],
            "is_weekend": [0],
            "description_length": [25],
            "client_id": ["999"],
            "department": ["UnseenDept"],
            "project_type": ["other"],
            "hours": [3.5],
        }
    )
    model = BaselineHoursModel(
        numeric_features=["day_of_week", "month", "is_weekend", "description_length"],
        categorical_features=["client_id", "department", "project_type"],
    )
    model.fit(train_df)
    preds = model.predict(test_df)
    assert preds.shape == (1,)
    assert np.isfinite(preds[0])


def test_metrics_edge_cases() -> None:
    m = compute_regression_metrics(np.array([3.0]), np.array([3.5]))
    assert m["count"] == 1
    assert m["rmse"] == pytest.approx(0.5)
    assert m["mae"] == pytest.approx(0.5)
    assert m["r2"] is None
    assert m["mean_signed_error"] == pytest.approx(0.5)


def test_bias_analysis_flags_systematic_over_and_under_prediction(tmp_path: Path) -> None:
    df = pd.DataFrame(
        {
            "department": ["OverDept"] * 20 + ["UnderDept"] * 20 + ["FairDept"] * 20,
            "hours": [4.0] * 60,
        }
    )
    rng = np.random.default_rng(0)
    preds = np.concatenate(
        [
            4.0 + 1.2 + rng.normal(0.0, 0.1, size=20),  # systematic over-prediction
            4.0 - 1.1 + rng.normal(0.0, 0.1, size=20),  # systematic under-prediction
            4.0 + np.array([0.05, -0.05] * 10),         # balanced, zero mean error
        ]
    )
    config = EvaluationConfig(
        data_path=tmp_path / "dummy.csv",
        bias_threshold=0.5,
        bias_alpha=0.05,
        min_group_size=5,
    )
    groups, flagged = analyze_dimension(df, preds, "department", config)

    by_group = {g["group"]: g["bias"] for g in groups}
    assert by_group["OverDept"]["flagged"] is True
    assert by_group["OverDept"]["direction"] == "over-prediction"
    assert by_group["OverDept"]["threshold_exceeded"] is True
    assert by_group["OverDept"]["statistically_significant"] is True

    assert by_group["UnderDept"]["flagged"] is True
    assert by_group["UnderDept"]["direction"] == "under-prediction"

    assert by_group["FairDept"]["flagged"] is False
    assert len(flagged) == 2


def test_cli_entrypoint_subprocess(tmp_path: Path) -> None:
    data_path = tmp_path / "entries.csv"
    out_dir = tmp_path / "out"
    write_sample_data(data_path, fmt="csv", n_rows=80, seed=5)

    repo_root = Path(__file__).resolve().parents[3]
    script = repo_root / "ml" / "evaluation" / "run_evaluation.py"
    result = subprocess.run(
        [
            sys.executable,
            str(script),
            "--data",
            str(data_path),
            "--output-dir",
            str(out_dir),
            "--seed",
            "5",
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    assert "Evaluation complete" in result.stdout
    assert (out_dir / "metrics_report.json").exists()
    assert (out_dir / "summary.md").exists()


def test_cli_main_custom_keywords(tmp_path: Path) -> None:
    data_path = tmp_path / "entries.csv"
    out_dir = tmp_path / "out"
    kw_path = tmp_path / "keywords.json"
    write_sample_data(data_path, fmt="csv", n_rows=60, seed=12)
    kw_path.write_text(
        json.dumps({"eng": ["api", "bug", "test"], "collab": ["meeting", "review"]}),
        encoding="utf-8",
    )

    rc = cli_main(
        [
            "--data",
            str(data_path),
            "--output-dir",
            str(out_dir),
            "--category-keywords",
            str(kw_path),
            "--eval-split",
            "all",
        ]
    )
    assert rc == 0
    report = json.loads((out_dir / "metrics_report.json").read_text(encoding="utf-8"))
    groups = {
        g["group"] for g in report["per_segment_metrics"]["project_type"]["groups"]
    }
    assert groups.issubset({"eng", "collab", "other"})
