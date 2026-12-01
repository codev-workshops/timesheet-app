"""Data card (JSON + Markdown) describing a dataset version."""

from __future__ import annotations

import json
from pathlib import Path

import pandas as pd

from .split import SPLITS

QUANTILES = {"p25": 0.25, "p50": 0.5, "p75": 0.75, "p90": 0.9, "p99": 0.99}


def _describe(series: pd.Series) -> dict:
    if series.empty:
        return {}
    out = {
        "mean": round(float(series.mean()), 4),
        "std": round(float(series.std(ddof=0)), 4),
        "min": round(float(series.min()), 4),
        "max": round(float(series.max()), 4),
    }
    for name, q in QUANTILES.items():
        out[name] = round(float(series.quantile(q)), 4)
    return out


def _section(df: pd.DataFrame) -> dict:
    return {
        "rows": int(len(df)),
        "date_min": df["date"].min() if len(df) else None,
        "date_max": df["date"].max() if len(df) else None,
        "distinct_users": int(df["user_key"].nunique()),
        "distinct_clients": int(df["client_key"].nunique()),
        "hours": _describe(df["hours"]),
        "hours_raw": _describe(df["hours_raw"]),
        "duration_buckets": {k: int(v) for k, v in df["duration_bucket"].value_counts().sort_index().items()},
        "description_chars": _describe(df["description_chars"]),
        "description_tokens": _describe(df["description_tokens"]),
        "departments": {k: int(v) for k, v in df["department"].value_counts().sort_index().items()},
    }


def build_card(df: pd.DataFrame, *, version: str, meta: dict) -> dict:
    return {
        "dataset": "timesheet-task-durations",
        "version": version,
        **meta,
        "overall": _section(df),
        "splits": {name: _section(df[df["split"] == name]) for name in SPLITS},
    }


def _table(stats_by_name: dict, keys: list[str]) -> list[str]:
    lines = ["| | " + " | ".join(keys) + " |", "|---" * (len(keys) + 1) + "|"]
    for name, stats in stats_by_name.items():
        lines.append(f"| {name} | " + " | ".join(str(stats.get(k, "")) for k in keys) + " |")
    return lines


def render_markdown(card: dict) -> str:
    sections = {"overall": card["overall"], **card["splits"]}
    stat_keys = ["mean", "std", "min", "p25", "p50", "p75", "p90", "p99", "max"]
    lines = [
        f"# Data card: {card['dataset']} `{card['version']}`",
        "",
        f"- **Source:** {card['source']}",
        f"- **Seed:** {card['seed']}",
        f"- **Target:** `hours` (actual duration, capped at each user's training-split p{int(card['cleaning']['outlier_quantile'] * 100)}; highest applied cap: {card['hours_cap']}h); `hours_raw` keeps the uncapped value",
        f"- **Split boundaries:** validation from {card['split']['val_start']}, test from {card['split']['test_start']} (time-based, whole days)",
        f"- **Pseudonymization:** {card['pseudonymization']}",
        "",
        "## Row counts",
        "",
        "| split | rows | date range | users | clients |",
        "|---|---|---|---|---|",
    ]
    for name, s in sections.items():
        lines.append(
            f"| {name} | {s['rows']} | {s['date_min']} to {s['date_max']} | {s['distinct_users']} | {s['distinct_clients']} |"
        )
    lines += ["", "## Cleaning", "", "| step | rows |", "|---|---|"]
    lines += [f"| {k} | {v} |" for k, v in card["cleaning_stats"].items()]
    lines += ["", "## Hours distribution (target, capped)", ""]
    lines += _table({n: s["hours"] for n, s in sections.items()}, stat_keys)
    lines += ["", "## Duration buckets", ""]
    buckets = sorted({b for s in sections.values() for b in s["duration_buckets"]})
    lines += _table({n: s["duration_buckets"] for n, s in sections.items()}, buckets)
    lines += ["", "## Description length (characters)", ""]
    lines += _table({n: s["description_chars"] for n, s in sections.items()}, stat_keys)
    lines += ["", "## Description length (tokens)", ""]
    lines += _table({n: s["description_tokens"] for n, s in sections.items()}, stat_keys)
    lines += ["", "## Departments", ""]
    depts = sorted({d for s in sections.values() for d in s["departments"]})
    lines += _table({n: s["departments"] for n, s in sections.items()}, depts)
    lines += ["", "## Files", "", "| file | rows | sha256 |", "|---|---|---|"]
    lines += [f"| {f['name']} | {f['rows']} | `{f['sha256']}` |" for f in card["files"]]
    lines += ["", "## Privacy", ""]
    for key, value in card.get("privacy", {}).items():
        if key == "name_lexicon":
            lines.append(
                f"- **Name lexicon:** {value['entries']} entries, {value['bytes']} bytes; SHA-256 `{value['sha256']}`"
            )
        else:
            lines.append(f"- **{key}:** {value}")
    lines += ["", "## Limitations", ""]
    lines += [f"- {item}" for item in card.get("limitations", [])]
    lines += ["", "## Columns", ""]
    lines += [f"- `{name}`: {desc}" for name, desc in card["columns"].items()]
    return "\n".join(lines) + "\n"


def write_card(card: dict, out_dir: Path) -> None:
    (out_dir / "data_card.json").write_text(json.dumps(card, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    (out_dir / "data_card.md").write_text(render_markdown(card), encoding="utf-8")
