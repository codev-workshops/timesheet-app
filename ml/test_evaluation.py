"""Tests for ml/train.py and ml/evaluate.py evaluation extensions."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

ML_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(ML_DIR))

import evaluate  # noqa: E402
import train  # noqa: E402


def _make_sample_df() -> pd.DataFrame:
    rows = [
        {"client_id": "1", "client_department": "Engineering", "category": "development", "description": "api", "summary": "api", "date": "2025-03-10", "hours": 4.0},
        {"client_id": "2", "client_department": "Finance", "category": "admin", "description": "billing", "summary": "billing", "date": "2025-01-05", "hours": 1.0},
        {"client_id": "1", "client_department": "Engineering", "category": "development", "description": "tests", "summary": "tests", "date": "2025-02-15", "hours": 6.0},
        {"client_id": "2", "client_department": "Finance", "category": "admin", "description": "audit", "summary": "audit", "date": "2025-04-01", "hours": 3.0},
        {"client_id": "3", "client_department": "Operations", "category": "support", "description": "incident", "summary": "incident", "date": "2025-05-20", "hours": 2.0},
    ]
    return pd.DataFrame(rows)


def test_chronological_split_orders_by_date_without_leakage() -> None:
    df = _make_sample_df()
    df_train, df_test = train.split_dataset(df, split="chronological", test_size=0.4, random_state=42)

    assert len(df_train) == 3
    assert len(df_test) == 2
    assert list(df_train["date"]) == ["2025-01-05", "2025-02-15", "2025-03-10"]
    assert list(df_test["date"]) == ["2025-04-01", "2025-05-20"]
    assert pd.to_datetime(df_train["date"]).max() < pd.to_datetime(df_test["date"]).min()


def test_chronological_split_does_not_split_same_cutoff_date() -> None:
    df = pd.DataFrame(
        [
            {"client_id": "1", "client_department": "Eng", "category": "dev", "description": "", "summary": "", "date": "2025-01-01", "hours": 1.0},
            {"client_id": "1", "client_department": "Eng", "category": "dev", "description": "", "summary": "", "date": "2025-01-02", "hours": 2.0},
            {"client_id": "1", "client_department": "Eng", "category": "dev", "description": "", "summary": "", "date": "2025-01-03", "hours": 3.0},
            {"client_id": "1", "client_department": "Eng", "category": "dev", "description": "", "summary": "", "date": "2025-01-03", "hours": 4.0},
            {"client_id": "1", "client_department": "Eng", "category": "dev", "description": "", "summary": "", "date": "2025-01-04", "hours": 5.0},
        ]
    )
    df_train, df_test = train.split_dataset(df, split="chronological", test_size=0.4, random_state=42)
    assert pd.to_datetime(df_train["date"]).max() < pd.to_datetime(df_test["date"]).min()
    assert set(df_train["date"]).isdisjoint(set(df_test["date"]))


def test_random_split_respects_test_size() -> None:
    df = _make_sample_df()
    df_train, df_test = train.split_dataset(df, split="random", test_size=0.4, random_state=42)
    assert len(df_train) == 3
    assert len(df_test) == 2


def test_baseline_uses_category_mean_and_global_fallback() -> None:
    df = _make_sample_df()
    df_train, df_test = train.split_dataset(df, split="chronological", test_size=0.4, random_state=42)
    # Train has: admin=1.0, development=(6.0+4.0)/2=5.0; global mean=(1+6+4)/3=3.666667
    # Test has: admin (true=3.0, pred=1.0, err=2.0), support (unseen -> global=3.666667, true=2.0, err=1.666667)
    baseline = train.compute_baseline_metrics(df_train, df_test)
    expected_mae = (abs(3.0 - 1.0) + abs(2.0 - (11.0 / 3.0))) / 2.0
    expected_rmse = (((3.0 - 1.0) ** 2 + (2.0 - (11.0 / 3.0)) ** 2) / 2.0) ** 0.5

    assert baseline["strategy"] == "category_mean"
    assert baseline["mae"] == pytest.approx(expected_mae, abs=1e-5)
    assert baseline["rmse"] == pytest.approx(expected_rmse, abs=1e-5)


def test_segment_metrics_cover_all_dimensions_and_counts() -> None:
    df = _make_sample_df()
    _, df_test = train.split_dataset(df, split="chronological", test_size=0.4, random_state=42)
    preds = np.array([2.5, 2.5])
    segments = train.compute_segment_metrics(df_test, preds)

    assert set(segments.keys()) == {"client_id", "client_department", "category", "month"}
    assert segments["client_id"]["2"] == {"mae": 0.5, "rmse": 0.5, "n": 1}
    assert segments["client_department"]["Operations"] == {"mae": 0.5, "rmse": 0.5, "n": 1}
    assert segments["category"]["support"] == {"mae": 0.5, "rmse": 0.5, "n": 1}
    assert segments["month"]["2025-04"] == {"mae": 0.5, "rmse": 0.5, "n": 1}
    assert segments["month"]["2025-05"] == {"mae": 0.5, "rmse": 0.5, "n": 1}


def test_train_cli_writes_backward_compatible_metrics_and_evaluate_generates_reports(tmp_path: Path) -> None:
    data_path = ML_DIR / "data" / "work_entries.jsonl"
    ridge_dir = tmp_path / "ridge"
    rf_dir = tmp_path / "random_forest"

    for model, out_dir in [("ridge", ridge_dir), ("random_forest", rf_dir)]:
        proc = subprocess.run(
            [
                sys.executable,
                str(ML_DIR / "train.py"),
                "--data",
                str(data_path),
                "--model",
                model,
                "--out-dir",
                str(out_dir),
            ],
            check=True,
            capture_output=True,
            text=True,
        )
        stdout_json = json.loads(proc.stdout.strip())
        assert stdout_json["split"] == "chronological"

        metrics = json.loads((out_dir / "metrics.json").read_text(encoding="utf-8"))
        # Backward-compatible flat fields for best.json selection
        for key in ("model", "mae", "rmse", "n_train", "n_test", "hyperparameters", "test_size", "random_state"):
            assert key in metrics
        assert metrics["split"] == "chronological"
        assert metrics["overall"]["mae"] == metrics["mae"]
        assert metrics["overall"]["rmse"] == metrics["rmse"]
        assert "mae" in metrics["baseline"] and "rmse" in metrics["baseline"]
        assert set(metrics["segments"].keys()) == {"client_id", "client_department", "category", "month"}

    combined_out = tmp_path / "comparison.md"
    exit_code = evaluate.main(
        [
            str(ridge_dir / "metrics.json"),
            str(rf_dir / "metrics.json"),
            "--min-n",
            "10",
            "--top-worst",
            "3",
            "--write-reports",
            "--out",
            str(combined_out),
        ]
    )
    assert exit_code == 0
    assert combined_out.exists()
    assert (ridge_dir / "report.md").exists()
    assert (rf_dir / "report.md").exists()

    report_text = combined_out.read_text(encoding="utf-8")
    assert "Overall Comparison" in report_text
    assert "Delta MAE" in report_text
    assert "WORST" in report_text
    assert "LOW_N (<10)" in report_text


def test_select_best_model_supports_tie_breakers() -> None:
    records = [
        {"model": "gradient_boosting", "mae": 0.35, "rmse": 0.45},
        {"model": "ridge", "mae": 0.35, "rmse": 0.45},
        {"model": "random_forest", "mae": 0.35, "rmse": 0.45},
    ]
    assert evaluate.select_best_model(records)["model"] == "ridge"


def test_render_overall_skips_winner_on_incompatible_holdouts() -> None:
    records = [
        {"model": "ridge", "split": "chronological", "mae": 0.33, "rmse": 0.44, "n_train": 255, "n_test": 65, "baseline": None, "segments": {}, "raw": {}},
        {"model": "gradient_boosting", "split": "unknown", "mae": 0.34, "rmse": 0.43, "n_train": 256, "n_test": 64, "baseline": None, "segments": {}, "raw": {}},
    ]
    section = evaluate.render_overall_section(records)
    assert "(best)" not in section
    assert "Selected best model:" not in section
    assert "incompatible holdouts" in section


def test_render_segment_table_escapes_pipes_in_segment_names() -> None:
    record = {
        "model": "ridge",
        "segments": {
            "client_department": {
                "Sales | Operations": {"mae": 0.42, "rmse": 0.51, "n": 4},
            }
        },
    }
    section = evaluate.render_model_segment_section(record, min_n=10, top_worst=1)
    assert "| client_department | Sales \\| Operations | 0.420000 | 0.510000 | 4 | WORST, LOW_N (<10) |" in section
