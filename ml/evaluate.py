#!/usr/bin/env python3
"""Load one or more metrics.json files and generate a comparison and segment report."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

MODEL_COMPLEXITY_ORDER = {
    "ridge": 0,
    "random_forest": 1,
    "gradient_boosting": 2,
}
DEFAULT_ARTIFACTS_DIR = Path("ml/artifacts")


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description=(
            "Compare duration-model metrics.json files, show baseline deltas, "
            "and highlight worst-performing and low-sample segments."
        )
    )
    parser.add_argument(
        "metrics_files",
        nargs="*",
        help=(
            "Paths to metrics.json files. If omitted, discovers "
            "ml/artifacts/*/metrics.json (excluding best)."
        ),
    )
    parser.add_argument(
        "--min-n",
        type=int,
        default=10,
        help="Flag segments with test sample count n below this threshold (default: 10).",
    )
    parser.add_argument(
        "--top-worst",
        type=int,
        default=3,
        help="Number of highest-MAE segments to highlight as worst-performing per model (default: 3).",
    )
    parser.add_argument(
        "--write-reports",
        action="store_true",
        help="Write a per-model report.md alongside each loaded metrics.json (e.g. ml/artifacts/<model>/report.md).",
    )
    parser.add_argument(
        "--out",
        type=str,
        default=None,
        help="Optional path to write the combined comparison Markdown report.",
    )
    return parser.parse_args(argv)


def discover_metrics_files(artifacts_dir: Path = DEFAULT_ARTIFACTS_DIR) -> list[Path]:
    if not artifacts_dir.exists():
        return []
    discovered = []
    for path in sorted(artifacts_dir.glob("*/metrics.json")):
        if path.parent.name == "best":
            continue
        discovered.append(path)
    return discovered


def load_metrics(path: Path) -> dict[str, Any]:
    raw = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(raw, dict) or "model" not in raw:
        raise ValueError(f"Invalid metrics file (missing 'model'): {path}")
    overall = raw.get("overall") if isinstance(raw.get("overall"), dict) else {}
    mae = overall.get("mae", raw.get("mae"))
    rmse = overall.get("rmse", raw.get("rmse"))
    if mae is None or rmse is None:
        raise ValueError(f"Invalid metrics file (missing mae/rmse): {path}")
    return {
        "path": path,
        "model": str(raw["model"]),
        "split": str(raw.get("split", "unknown")),
        "mae": float(mae),
        "rmse": float(rmse),
        "n_train": int(overall.get("n_train", raw.get("n_train", 0))),
        "n_test": int(overall.get("n_test", raw.get("n_test", 0))),
        "baseline": raw.get("baseline") if isinstance(raw.get("baseline"), dict) else None,
        "segments": raw.get("segments") if isinstance(raw.get("segments"), dict) else {},
        "raw": raw,
    }


def model_selection_key(record: dict[str, Any]) -> tuple[float, float, int, str]:
    complexity = MODEL_COMPLEXITY_ORDER.get(record["model"], len(MODEL_COMPLEXITY_ORDER))
    return (record["mae"], record["rmse"], complexity, record["model"])


def select_best_model(records: list[dict[str, Any]]) -> dict[str, Any]:
    if not records:
        raise ValueError("Cannot select best model from empty records list.")
    return min(records, key=model_selection_key)


def escape_md_cell(value: str) -> str:
    return value.replace("\\", "\\\\").replace("|", "\\|").replace("\r", " ").replace("\n", " ")


def format_delta(model_val: float, baseline_val: float | None) -> str:
    if baseline_val is None:
        return "N/A"
    diff = model_val - baseline_val
    if baseline_val == 0:
        return f"{diff:+.6f}"
    pct = (diff / baseline_val) * 100.0
    return f"{diff:+.6f} ({pct:+.1f}%)"


def flatten_segments(segments: dict[str, dict[str, dict[str, Any]]]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for dimension, values in segments.items():
        if not isinstance(values, dict):
            continue
        for value, stats in values.items():
            if not isinstance(stats, dict):
                continue
            rows.append(
                {
                    "dimension": str(dimension),
                    "value": str(value),
                    "mae": float(stats["mae"]),
                    "rmse": float(stats["rmse"]),
                    "n": int(stats["n"]),
                }
            )
    return rows


def holdout_signature(record: dict[str, Any]) -> tuple[str, int, int, Any]:
    raw = record.get("raw") if isinstance(record.get("raw"), dict) else {}
    split = record.get("split", "unknown")
    seed = raw.get("random_state") if split != "chronological" else None
    return (split, int(record.get("n_train", 0)), int(record.get("n_test", 0)), seed)


def are_holdouts_compatible(records: list[dict[str, Any]]) -> bool:
    if len(records) <= 1:
        return True
    signatures = {holdout_signature(rec) for rec in records}
    return len(signatures) == 1


def render_overall_section(records: list[dict[str, Any]]) -> str:
    compatible = are_holdouts_compatible(records)
    ranked = sorted(records, key=model_selection_key)
    best = ranked[0] if compatible else None
    lines = [
        "## Overall Comparison",
        "",
        "| Model | Split | MAE | RMSE | Baseline MAE | Delta MAE | Baseline RMSE | Delta RMSE | n_train | n_test |",
        "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|",
    ]
    for rec in ranked:
        base = rec["baseline"]
        base_mae = float(base["mae"]) if base and "mae" in base else None
        base_rmse = float(base["rmse"]) if base and "rmse" in base else None
        base_mae_str = f"{base_mae:.6f}" if base_mae is not None else "N/A"
        base_rmse_str = f"{base_rmse:.6f}" if base_rmse is not None else "N/A"
        model_cell = escape_md_cell(rec["model"])
        label = f"**{model_cell}** (best)" if best is not None and rec is best and len(ranked) > 1 else model_cell
        lines.append(
            f"| {label} | {escape_md_cell(rec['split'])} | {rec['mae']:.6f} | {rec['rmse']:.6f} | "
            f"{base_mae_str} | {format_delta(rec['mae'], base_mae)} | "
            f"{base_rmse_str} | {format_delta(rec['rmse'], base_rmse)} | "
            f"{rec['n_train']} | {rec['n_test']} |"
        )
    lines.append("")
    if not compatible:
        splits = sorted({rec["split"] for rec in records})
        lines.append(
            f"Warning: Models were evaluated on incompatible holdouts (splits: {', '.join(splits)}) "
            "— skipping best-model selection. Re-run all models with the same `--split` and `--test-size` "
            "for an apples-to-apples comparison."
        )
    else:
        lines.append(
            "Selection criteria (matches `ml/artifacts/best.json`): lowest MAE, "
            "tie-break lowest RMSE, then simpler model (`ridge` < `random_forest` < `gradient_boosting`)."
        )
        lines.append(f"Selected best model: **{best['model']}** (MAE={best['mae']:.6f}, RMSE={best['rmse']:.6f}).")
    return "\n".join(lines)


def render_model_segment_section(
    record: dict[str, Any],
    min_n: int,
    top_worst: int,
) -> str:
    lines = [f"## Segment Breakdown: `{record['model']}`", ""]
    all_rows = flatten_segments(record["segments"])
    if not all_rows:
        lines.append("_No segment metrics recorded in this metrics.json file._")
        return "\n".join(lines)

    worst_sorted = sorted(all_rows, key=lambda r: (-r["mae"], -r["rmse"], r["dimension"], r["value"]))
    worst_keys = {(r["dimension"], r["value"]) for r in worst_sorted[: max(0, top_worst)]}
    low_n_rows = [r for r in all_rows if r["n"] < min_n]

    if worst_keys:
        lines.append(f"### Worst-Performing Segments (top {min(top_worst, len(worst_sorted))} by MAE)")
        lines.append("")
        for row in worst_sorted[: max(0, top_worst)]:
            low_note = f" — LOW_N (n={row['n']} < {min_n})" if row["n"] < min_n else ""
            lines.append(
                f"- `{row['dimension']}={row['value']}`: MAE={row['mae']:.6f}, "
                f"RMSE={row['rmse']:.6f}, n={row['n']}{low_note}"
            )
        lines.append("")

    lines.append(
        f"Low-sample segments (`n < {min_n}`): **{len(low_n_rows)}** of {len(all_rows)}."
    )
    lines.append("")
    lines.append("| Dimension | Segment | MAE | RMSE | n | Flags |")
    lines.append("|---|---|---:|---:|---:|---|")

    for dimension in record["segments"]:
        dim_rows = [r for r in all_rows if r["dimension"] == str(dimension)]
        dim_rows.sort(key=lambda r: (-r["mae"], -r["rmse"], r["value"]))
        for row in dim_rows:
            flags = []
            if (row["dimension"], row["value"]) in worst_keys:
                flags.append("WORST")
            if row["n"] < min_n:
                flags.append(f"LOW_N (<{min_n})")
            flag_str = ", ".join(flags)
            lines.append(
                f"| {escape_md_cell(row['dimension'])} | {escape_md_cell(row['value'])} | {row['mae']:.6f} | "
                f"{row['rmse']:.6f} | {row['n']} | {flag_str} |"
            )

    return "\n".join(lines)


def render_model_report(record: dict[str, Any], min_n: int, top_worst: int) -> str:
    sections = [
        f"# Evaluation Report: `{record['model']}`",
        "",
        render_overall_section([record]),
        "",
        render_model_segment_section(record, min_n=min_n, top_worst=top_worst),
        "",
    ]
    return "\n".join(sections)


def render_comparison_report(
    records: list[dict[str, Any]],
    min_n: int,
    top_worst: int,
) -> str:
    ranked = sorted(records, key=model_selection_key)
    sections = [
        "# Duration Prediction Evaluation Report",
        "",
        render_overall_section(ranked),
    ]
    for rec in ranked:
        sections.append("")
        sections.append(render_model_segment_section(rec, min_n=min_n, top_worst=top_worst))
    sections.append("")
    return "\n".join(sections)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    if args.min_n < 1:
        raise ValueError(f"--min-n must be >= 1, got {args.min_n}.")
    if args.top_worst < 0:
        raise ValueError(f"--top-worst must be >= 0, got {args.top_worst}.")

    paths = [Path(p) for p in args.metrics_files] if args.metrics_files else discover_metrics_files()
    if not paths:
        raise SystemExit("No metrics.json files provided or discovered under ml/artifacts/*/metrics.json.")

    records = [load_metrics(p) for p in paths]
    report = render_comparison_report(records, min_n=args.min_n, top_worst=args.top_worst)
    print(report)

    if args.out:
        out_path = Path(args.out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(report, encoding="utf-8")

    if args.write_reports:
        for rec in records:
            model_report_path = rec["path"].parent / "report.md"
            model_report_path.write_text(
                render_model_report(rec, min_n=args.min_n, top_worst=args.top_worst),
                encoding="utf-8",
            )

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
