"""CLI entrypoint orchestrating load -> split -> train -> evaluate -> report."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path
from typing import Any, Dict, Optional, Sequence

if __package__ in (None, ""):
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from ml.evaluation.config import (  # noqa: E402
    DEFAULT_OUTPUT_DIR,
    EvaluationConfig,
    load_category_keywords,
)
from ml.evaluation.data_loader import load_and_prepare_data  # noqa: E402
from ml.evaluation.metrics import evaluate_splits  # noqa: E402
from ml.evaluation.model import BaselineHoursModel  # noqa: E402
from ml.evaluation.report import build_report, write_reports  # noqa: E402
from ml.evaluation.splitter import split_dataset  # noqa: E402


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "Evaluate a baseline LinearRegression model predicting work-entry hours "
            "with per-segment metrics and bias analysis."
        )
    )
    parser.add_argument(
        "--data",
        required=True,
        type=Path,
        help="Path to SQLite (.db/.sqlite), CSV (.csv), or JSON (.json) data source.",
    )
    parser.add_argument(
        "--format",
        dest="data_format",
        choices=["sqlite", "csv", "json"],
        default=None,
        help="Explicit data format (auto-detected from file extension if omitted).",
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=DEFAULT_OUTPUT_DIR,
        help=f"Directory for metrics_report.json and summary.md (default: {DEFAULT_OUTPUT_DIR}).",
    )
    parser.add_argument(
        "--train-ratio",
        type=float,
        default=0.70,
        help="Fraction of data used for training (default: 0.70).",
    )
    parser.add_argument(
        "--val-ratio",
        type=float,
        default=0.15,
        help="Fraction of data used for validation (default: 0.15).",
    )
    parser.add_argument(
        "--test-ratio",
        type=float,
        default=0.15,
        help="Fraction of data used for testing (default: 0.15).",
    )
    parser.add_argument(
        "--seed",
        type=int,
        default=42,
        help="Random seed for deterministic train/val/test split (default: 42).",
    )
    parser.add_argument(
        "--segment-column",
        type=str,
        default="department",
        help="Client segment column name (default: department).",
    )
    parser.add_argument(
        "--category-column",
        type=str,
        default="project_type",
        help="Project-type/category column name (default: project_type).",
    )
    parser.add_argument(
        "--category-source",
        type=str,
        default="description",
        help=(
            "Source column used to derive project type if category-column is absent "
            "(e.g., description or client_name; default: description)."
        ),
    )
    parser.add_argument(
        "--category-mode",
        choices=["auto", "keywords", "direct"],
        default="auto",
        help=(
            "How to derive category-column: 'auto' uses existing category-column if present, "
            "keyword matching for description, or direct values otherwise; 'keywords' forces "
            "keyword matching on category-source; 'direct' copies category-source values."
        ),
    )
    parser.add_argument(
        "--category-keywords",
        type=Path,
        default=None,
        help="Optional JSON file mapping {category: [keyword, ...]} for keyword derivation.",
    )
    parser.add_argument(
        "--bias-threshold",
        type=float,
        default=0.5,
        help="Absolute mean signed error threshold (hours) for flagging bias (default: 0.5).",
    )
    parser.add_argument(
        "--bias-alpha",
        type=float,
        default=0.05,
        help="Significance level for t-test and sign test bias flags (default: 0.05).",
    )
    parser.add_argument(
        "--min-group-size",
        type=int,
        default=5,
        help="Minimum group sample count for statistical bias test flags (default: 5).",
    )
    parser.add_argument(
        "--eval-split",
        choices=["test", "val", "all"],
        default="test",
        help="Split used for per-segment and bias breakdown (default: test).",
    )
    return parser


def run_evaluation(config: EvaluationConfig) -> Dict[str, Any]:
    """Execute the end-to-end evaluation pipeline and write reports."""
    df, load_summary = load_and_prepare_data(config)

    splits = split_dataset(
        df,
        train_ratio=config.train_ratio,
        val_ratio=config.val_ratio,
        test_ratio=config.test_ratio,
        random_seed=config.random_seed,
    )

    model = BaselineHoursModel(
        numeric_features=load_summary.feature_columns_numeric,
        categorical_features=load_summary.feature_columns_categorical,
    )
    model.fit(splits.train)
    predictions = model.predict_splits(splits)

    split_metrics = evaluate_splits(splits, predictions)
    report = build_report(
        config=config,
        load_summary=load_summary,
        splits=splits,
        predictions=predictions,
        split_metrics=split_metrics,
    )
    json_path, md_path = write_reports(report, config.output_dir)

    report["_artifacts"] = {
        "metrics_report_json": str(json_path),
        "summary_md": str(md_path),
    }
    return report


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    kwargs: Dict[str, Any] = {
        "data_path": args.data,
        "data_format": args.data_format,
        "output_dir": args.output_dir,
        "train_ratio": args.train_ratio,
        "val_ratio": args.val_ratio,
        "test_ratio": args.test_ratio,
        "random_seed": args.seed,
        "segment_column": args.segment_column,
        "category_column": args.category_column,
        "category_source": args.category_source,
        "category_mode": args.category_mode,
        "bias_threshold": args.bias_threshold,
        "bias_alpha": args.bias_alpha,
        "min_group_size": args.min_group_size,
        "eval_split": args.eval_split,
    }
    if args.category_keywords is not None:
        kwargs["category_keywords"] = load_category_keywords(args.category_keywords)

    config = EvaluationConfig(**kwargs)
    report = run_evaluation(config)

    test_m = report["split_metrics"]["test"]
    flagged = report["bias_analysis"]["flagged_count"]
    artifacts = report["_artifacts"]

    print(
        f"Evaluation complete | test RMSE={test_m['rmse']:.4f}, "
        f"MAE={test_m['mae']:.4f}, R2={test_m['r2']} | bias flags={flagged}"
    )
    print(f"JSON report: {artifacts['metrics_report_json']}")
    print(f"Markdown summary: {artifacts['summary_md']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
