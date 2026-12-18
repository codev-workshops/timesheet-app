"""Per-segment evaluation, bias analysis, and JSON/Markdown report generation."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd
from scipy import stats

from .config import EvaluationConfig
from .data_loader import LoadSummary, TARGET_COLUMN
from .metrics import compute_regression_metrics
from .splitter import SplitDataset


def _compute_bias_tests(
    signed_errors: np.ndarray,
    config: EvaluationConfig,
) -> Dict[str, Any]:
    """Run threshold check, one-sample t-test, and two-sided sign test on errors."""
    n = int(len(signed_errors))
    mean_err = float(np.mean(signed_errors)) if n > 0 else 0.0
    std_err = float(np.std(signed_errors, ddof=1)) if n > 1 else None

    if mean_err > 1e-12:
        direction = "over-prediction"
    elif mean_err < -1e-12:
        direction = "under-prediction"
    else:
        direction = "neutral"

    threshold_exceeded = abs(mean_err) > config.bias_threshold

    t_stat: Optional[float] = None
    t_pvalue: Optional[float] = None
    if n >= 2:
        if std_err is not None and std_err == 0.0:
            if abs(mean_err) > 1e-12:
                t_stat = float(np.sign(mean_err) * np.inf)
                t_pvalue = 0.0
            else:
                t_stat = 0.0
                t_pvalue = 1.0
        else:
            t_res = stats.ttest_1samp(signed_errors, popmean=0.0)
            if np.isfinite(t_res.statistic) and np.isfinite(t_res.pvalue):
                t_stat = round(float(t_res.statistic), 6)
                t_pvalue = round(float(t_res.pvalue), 6)

    non_zero = signed_errors[np.abs(signed_errors) > 1e-12]
    n_pos = int(np.sum(non_zero > 0))
    n_neg = int(np.sum(non_zero < 0))
    n_nonzero = n_pos + n_neg
    sign_pvalue: Optional[float] = None
    if n_nonzero >= 1:
        sign_res = stats.binomtest(n_pos, n_nonzero, p=0.5, alternative="two-sided")
        sign_pvalue = round(float(sign_res.pvalue), 6)

    meets_min_size = n >= config.min_group_size
    t_significant = bool(meets_min_size and t_pvalue is not None and t_pvalue < config.bias_alpha)
    sign_significant = bool(
        meets_min_size and sign_pvalue is not None and sign_pvalue < config.bias_alpha
    )
    statistically_significant = t_significant or sign_significant

    reasons: List[str] = []
    if threshold_exceeded:
        reasons.append(
            f"|mean_signed_error| ({abs(mean_err):.3f}h) > threshold ({config.bias_threshold:.3f}h)"
        )
    if t_significant and t_pvalue is not None:
        reasons.append(f"t-test p={t_pvalue:.4f} < {config.bias_alpha}")
    if sign_significant and sign_pvalue is not None:
        reasons.append(f"sign-test p={sign_pvalue:.4f} < {config.bias_alpha}")

    flagged = threshold_exceeded or statistically_significant

    return {
        "mean_signed_error": round(mean_err, 6),
        "std_signed_error": round(std_err, 6) if std_err is not None else None,
        "direction": direction,
        "positive_errors": n_pos,
        "negative_errors": n_neg,
        "t_statistic": t_stat if (t_stat is None or np.isfinite(t_stat)) else None,
        "t_test_pvalue": t_pvalue,
        "sign_test_pvalue": sign_pvalue,
        "threshold_exceeded": threshold_exceeded,
        "statistically_significant": statistically_significant,
        "flagged": flagged,
        "flag_reasons": reasons,
    }


def analyze_dimension(
    df: pd.DataFrame,
    y_pred: np.ndarray,
    group_column: str,
    config: EvaluationConfig,
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Compute per-group regression metrics and bias flags along a column."""
    work = df[[group_column, TARGET_COLUMN]].copy()
    work["_y_pred"] = np.asarray(y_pred, dtype=float)
    work["_signed_error"] = work["_y_pred"] - work[TARGET_COLUMN].to_numpy(dtype=float)

    group_rows: List[Dict[str, Any]] = []
    flagged_rows: List[Dict[str, Any]] = []

    for group_value, grp in work.groupby(group_column, sort=True):
        y_true_g = grp[TARGET_COLUMN].to_numpy(dtype=float)
        y_pred_g = grp["_y_pred"].to_numpy(dtype=float)
        errors_g = grp["_signed_error"].to_numpy(dtype=float)

        metrics = compute_regression_metrics(y_true_g, y_pred_g)
        bias = _compute_bias_tests(errors_g, config)

        entry = {
            "group": str(group_value),
            "metrics": metrics,
            "bias": bias,
        }
        group_rows.append(entry)

        if bias["flagged"]:
            flagged_rows.append(
                {
                    "dimension": group_column,
                    "group": str(group_value),
                    "count": metrics["count"],
                    "mean_signed_error": bias["mean_signed_error"],
                    "direction": bias["direction"],
                    "t_test_pvalue": bias["t_test_pvalue"],
                    "sign_test_pvalue": bias["sign_test_pvalue"],
                    "reasons": bias["flag_reasons"],
                }
            )

    return group_rows, flagged_rows


def _select_eval_frame(
    splits: SplitDataset,
    predictions: Dict[str, np.ndarray],
    eval_split: str,
) -> Tuple[pd.DataFrame, np.ndarray]:
    if eval_split in ("test", "val"):
        return splits.as_dict()[eval_split], predictions[eval_split]
    # "all": concatenate train, val, test
    combined_df = pd.concat(
        [splits.train, splits.val, splits.test], ignore_index=True
    )
    combined_pred = np.concatenate(
        [predictions["train"], predictions["val"], predictions["test"]]
    )
    return combined_df, combined_pred


def build_report(
    config: EvaluationConfig,
    load_summary: LoadSummary,
    splits: SplitDataset,
    predictions: Dict[str, np.ndarray],
    split_metrics: Dict[str, Dict[str, Optional[float]]],
) -> Dict[str, Any]:
    """Assemble the complete machine-readable evaluation report dictionary."""
    eval_df, eval_pred = _select_eval_frame(splits, predictions, config.eval_split)

    segment_groups, segment_flags = analyze_dimension(
        eval_df, eval_pred, config.segment_column, config
    )
    category_groups, category_flags = analyze_dimension(
        eval_df, eval_pred, config.category_column, config
    )

    all_flags = segment_flags + category_flags

    return {
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "model": "sklearn.linear_model.LinearRegression",
        "config": config.to_dict(),
        "data_summary": load_summary.to_dict(),
        "split_counts": splits.counts(),
        "split_metrics": split_metrics,
        "segment_breakdown_split": config.eval_split,
        "per_segment_metrics": {
            "client_segment": {
                "column": config.segment_column,
                "groups": segment_groups,
            },
            "project_type": {
                "column": config.category_column,
                "groups": category_groups,
            },
        },
        "bias_analysis": {
            "threshold_hours": config.bias_threshold,
            "alpha": config.bias_alpha,
            "min_group_size": config.min_group_size,
            "flagged_count": len(all_flags),
            "flagged_groups": all_flags,
        },
    }


def _fmt(val: Optional[float], decimals: int = 4) -> str:
    if val is None:
        return "N/A"
    return f"{val:.{decimals}f}"


def _fmt_signed(val: Optional[float], decimals: int = 4) -> str:
    if val is None:
        return "N/A"
    return f"{val:+.{decimals}f}"


def render_markdown_summary(report: Dict[str, Any]) -> str:
    """Render the evaluation report as human-readable Markdown tables."""
    cfg = report["config"]
    ds = report["data_summary"]
    lines: List[str] = [
        "# Work-Entry Hours Baseline Evaluation Summary",
        "",
        f"- **Generated (UTC):** {report['generated_at_utc']}",
        f"- **Model:** `{report['model']}`",
        f"- **Data source:** `{cfg['data_path']}` (`{ds['source_format']}`)",
        (
            f"- **Rows:** {ds['cleaned_rows']} cleaned "
            f"(raw: {ds['raw_rows']}, dropped hours: {ds['dropped_null_or_invalid_hours']}, "
            f"dropped dates: {ds['dropped_invalid_dates']})"
        ),
        (
            f"- **Split ratios (seed={cfg['random_seed']}):** "
            f"train={cfg['train_ratio']}, val={cfg['val_ratio']}, test={cfg['test_ratio']}"
        ),
        f"- **Breakdown split:** `{report['segment_breakdown_split']}`",
        "",
        "## Per-Split Regression Metrics",
        "",
        "| Split | Count | RMSE | MAE | R² | Mean Actual (h) | Mean Pred (h) | Mean Signed Error (h) |",
        "|---|---:|---:|---:|---:|---:|---:|---:|",
    ]

    for split_name in ("train", "val", "test"):
        m = report["split_metrics"][split_name]
        lines.append(
            f"| {split_name} | {m['count']} | {_fmt(m['rmse'])} | {_fmt(m['mae'])} | "
            f"{_fmt(m['r2'])} | {_fmt(m['mean_actual'], 3)} | {_fmt(m['mean_predicted'], 3)} | "
            f"{_fmt_signed(m['mean_signed_error'], 4)} |"
        )

    for label, key in (
        ("Client Segment", "client_segment"),
        ("Project Type", "project_type"),
    ):
        section = report["per_segment_metrics"][key]
        col = section["column"]
        lines.extend(
            [
                "",
                f"## Per-{label} Breakdown (`{col}` on `{report['segment_breakdown_split']}` split)",
                "",
                "| Group | Count | RMSE | MAE | R² | Mean Signed Error (h) | Direction | t-test p | Sign-test p | Bias Flag |",
                "|---|---:|---:|---:|---:|---:|---|---:|---:|---|",
            ]
        )
        for row in section["groups"]:
            m = row["metrics"]
            b = row["bias"]
            flag_str = "FLAGGED" if b["flagged"] else "OK"
            lines.append(
                f"| {row['group']} | {m['count']} | {_fmt(m['rmse'])} | {_fmt(m['mae'])} | "
                f"{_fmt(m['r2'])} | {_fmt_signed(b['mean_signed_error'], 4)} | {b['direction']} | "
                f"{_fmt(b['t_test_pvalue'])} | {_fmt(b['sign_test_pvalue'])} | {flag_str} |"
            )

    bias_section = report["bias_analysis"]
    lines.extend(
        [
            "",
            "## Bias Findings",
            "",
            (
                f"Groups are flagged when `|mean_signed_error| > {bias_section['threshold_hours']}h` "
                f"or when `count >= {bias_section['min_group_size']}` and a two-sided t-test or "
                f"sign test on `(predicted - actual)` has `p < {bias_section['alpha']}`."
            ),
            "",
        ]
    )

    flagged_groups = bias_section["flagged_groups"]
    if not flagged_groups:
        lines.append("No systematic bias flags triggered for any client segment or project type.")
    else:
        lines.extend(
            [
                "| Dimension | Group | Count | Mean Signed Error (h) | Direction | Reasons |",
                "|---|---|---:|---:|---|---|",
            ]
        )
        for item in flagged_groups:
            reasons_str = "; ".join(item["reasons"])
            lines.append(
                f"| `{item['dimension']}` | {item['group']} | {item['count']} | "
                f"{_fmt_signed(item['mean_signed_error'], 4)} | {item['direction']} | {reasons_str} |"
            )

    lines.append("")
    return "\n".join(lines)


def write_reports(
    report: Dict[str, Any],
    output_dir: Path,
) -> Tuple[Path, Path]:
    """Write metrics_report.json and summary.md to output_dir."""
    output_dir.mkdir(parents=True, exist_ok=True)
    json_path = output_dir / "metrics_report.json"
    md_path = output_dir / "summary.md"

    with json_path.open("w", encoding="utf-8") as fh:
        json.dump(report, fh, indent=2)

    markdown = render_markdown_summary(report)
    md_path.write_text(markdown, encoding="utf-8")

    return json_path, md_path
