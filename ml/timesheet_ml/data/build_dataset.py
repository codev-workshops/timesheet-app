"""Build a versioned, pseudonymized training dataset from work entries.

    # Synthetic data (local dev / CI)
    python -m timesheet_ml.data.build_dataset --synthetic --seed 42

    # Real data (pseudonymization key required)
    TIMESHEET_ML_PSEUDONYM_KEY=... python -m timesheet_ml.data.build_dataset \
        --db-url sqlite:///path/to/timesheet.sqlite
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Optional, Sequence

import pandas as pd

from . import synthetic
from .clean import CleaningConfig, cap_outliers, clean
from .datacard import build_card, write_card
from .extract import extract
from .pseudonymize import (
    KEY_ENV_VAR,
    SYNTHETIC_DEV_KEY,
    Pseudonymizer,
    client_name_pattern,
    find_pii,
    scrub_text,
)
from .split import SPLITS, time_split

SCHEMA_VERSION = 1
DEFAULT_OUTPUT_DIR = Path(__file__).resolve().parents[2] / "artifacts" / "datasets"
DURATION_BINS = [0, 0.5, 1, 2, 4, 8, float("inf")]
DURATION_LABELS = ["0-0.5h", "0.5-1h", "1-2h", "2-4h", "4-8h", "8h+"]

COLUMNS = {
    "record_id": "Pseudonymous row id (HMAC of the source entry id)",
    "date": "Work date, YYYY-MM-DD",
    "split": "train / validation / test (time-based)",
    "user_key": "Pseudonymous user (HMAC of user_email)",
    "client_key": "Pseudonymous client (HMAC of normalized client name)",
    "department": "Client department ('Unknown' when empty)",
    "weekday": "Day of week, 0 = Monday",
    "description": "Task description, whitespace-normalized; emails/URLs/phones/client names replaced",
    "description_chars": "Description length in characters",
    "description_tokens": "Description length in whitespace tokens",
    "hours": "Target: actual hours, capped at the training-split outlier quantile",
    "hours_raw": "Actual hours before capping",
    "duration_bucket": "Label: bucketed capped hours (" + ", ".join(DURATION_LABELS) + ")",
}


@dataclass
class BuildConfig:
    db_url: Optional[str] = None
    use_synthetic: bool = False
    seed: int = 42
    output_dir: Path = DEFAULT_OUTPUT_DIR
    formats: Sequence[str] = ("csv", "parquet")
    version: Optional[str] = None
    start_date: Optional[str] = None
    end_date: Optional[str] = None
    user_emails: Optional[Sequence[str]] = None
    val_frac: float = 0.15
    test_frac: float = 0.15
    val_start: Optional[str] = None
    test_start: Optional[str] = None
    cleaning: CleaningConfig = field(default_factory=CleaningConfig)
    synthetic: Optional[synthetic.SyntheticConfig] = None
    pseudonym_key: Optional[str] = None


def _load_raw(config: BuildConfig) -> tuple[pd.DataFrame, str]:
    if config.use_synthetic == bool(config.db_url):
        raise ValueError("Provide exactly one of --db-url or --synthetic")
    if config.use_synthetic:
        syn_config = config.synthetic or synthetic.SyntheticConfig(seed=config.seed)
        raw = synthetic.to_raw(*synthetic.generate(syn_config))
        return raw, f"synthetic (seed={syn_config.seed}, users={syn_config.n_users}, days={syn_config.n_days})"
    raw = extract(config.db_url, config.user_emails)
    scheme = config.db_url.split(":", 1)[0]
    return raw, f"{scheme} database (work_entries JOIN clients)"


def _resolve_key(config: BuildConfig) -> str:
    key = config.pseudonym_key or os.environ.get(KEY_ENV_VAR)
    if key:
        return key
    if config.use_synthetic:
        return SYNTHETIC_DEV_KEY
    raise ValueError(f"Set {KEY_ENV_VAR} to pseudonymize real data (unkeyed hashes of emails are reversible)")


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _to_csv_bytes(df: pd.DataFrame) -> bytes:
    return df.to_csv(index=False, lineterminator="\n", float_format="%.2f").encode("utf-8")


def prepare(config: BuildConfig) -> tuple[pd.DataFrame, dict]:
    """Run extraction → cleaning → pseudonymization → split → labeling in memory."""
    raw, source = _load_raw(config)
    pseudo = Pseudonymizer(_resolve_key(config))

    df, stats = clean(raw, config.cleaning)
    if config.start_date:
        df = df[df["date"] >= config.start_date]
    if config.end_date:
        df = df[df["date"] <= config.end_date]
    stats["after_date_filter"] = int(len(df))
    if df.empty:
        raise ValueError("No rows left after cleaning")

    pattern = client_name_pattern(raw["client_name"].dropna().astype(str))
    out = pd.DataFrame(
        {
            "record_id": df["entry_id"].map(pseudo.record),
            "date": df["date"],
            "user_key": df["user_email"].map(pseudo.user),
            "client_key": df["client_name"].map(pseudo.client),
            "department": df["department"],
            "weekday": pd.to_datetime(df["date"]).dt.weekday,
            "description": df["description"].map(lambda t: scrub_text(t, pattern, pseudo)),
            "hours_raw": df["hours"].astype(float).round(2),
        }
    )

    out["split"], split_info = time_split(out, config.val_frac, config.test_frac, config.val_start, config.test_start)
    # Fit the cap on training rows only so validation/test don't influence it.
    hours_cap = round(float(out.loc[out["split"] == "train", "hours_raw"].quantile(config.cleaning.outlier_quantile)), 2)
    out["hours"] = cap_outliers(out["hours_raw"], hours_cap)
    stats["capped_outliers"] = int((out["hours_raw"] > hours_cap).sum())
    out["duration_bucket"] = pd.cut(out["hours"], DURATION_BINS, labels=DURATION_LABELS, right=True).astype(str)
    out["description_chars"] = out["description"].str.len()
    out["description_tokens"] = out["description"].str.split(" ").str.len()

    out = out[list(COLUMNS)].sort_values(["date", "user_key", "client_key", "record_id"], kind="mergesort")
    out = out.reset_index(drop=True)

    leaks = [hit for text in out["description"] for hit in find_pii(text, pattern)]
    if leaks:
        raise RuntimeError(f"PII check failed: {len(leaks)} identifiers remain in descriptions")

    meta = {
        "schema_version": SCHEMA_VERSION,
        "source": source,
        "seed": config.seed,
        "split": {**split_info, "val_frac": config.val_frac, "test_frac": config.test_frac},
        "hours_cap": hours_cap,
        "cleaning": asdict(config.cleaning),
        "cleaning_stats": stats,
        "filters": {"start_date": config.start_date, "end_date": config.end_date, "user_filter": bool(config.user_emails)},
        "pseudonymization": "HMAC-SHA256 (key not stored); descriptions scrubbed of emails, URLs, phone numbers and client names",
        "columns": COLUMNS,
    }
    return out, meta


def build_dataset(config: BuildConfig) -> Path:
    df, meta = prepare(config)
    content_hash = hashlib.sha256(
        _to_csv_bytes(df) + json.dumps({k: meta[k] for k in ("cleaning", "split", "hours_cap")}, sort_keys=True).encode()
    ).hexdigest()[:12]
    version = config.version or f"v{SCHEMA_VERSION}-{content_hash}"

    out_dir = Path(config.output_dir) / version
    out_dir.mkdir(parents=True, exist_ok=True)
    files = []
    for name in SPLITS:
        part = df[df["split"] == name].reset_index(drop=True)
        for fmt in config.formats:
            path = out_dir / f"{name}.{fmt}"
            if fmt == "csv":
                path.write_bytes(_to_csv_bytes(part))
            elif fmt == "parquet":
                part.to_parquet(path, index=False, engine="pyarrow", compression="snappy")
            else:
                raise ValueError(f"Unsupported format: {fmt}")
            files.append({"name": path.name, "rows": int(len(part)), "sha256": _sha256(path)})

    write_card(build_card(df, version=version, meta={**meta, "files": files}), out_dir)
    return out_dir


def parse_args(argv=None) -> BuildConfig:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    src = p.add_mutually_exclusive_group(required=True)
    src.add_argument("--db-url", help="sqlite:///path/to/db.sqlite or postgresql://user@host/db")
    src.add_argument("--synthetic", action="store_true", help="Use the deterministic synthetic generator")
    p.add_argument("--seed", type=int, default=42)
    p.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT_DIR)
    p.add_argument("--formats", default="csv,parquet", help="Comma-separated: csv,parquet")
    p.add_argument("--version", help="Override the content-hash version label")
    p.add_argument("--start-date", help="Keep entries on/after YYYY-MM-DD")
    p.add_argument("--end-date", help="Keep entries on/before YYYY-MM-DD")
    p.add_argument("--user-email", action="append", dest="user_emails", help="Restrict to these users (repeatable)")
    p.add_argument("--val-frac", type=float, default=0.15)
    p.add_argument("--test-frac", type=float, default=0.15)
    p.add_argument("--val-start", help="Explicit first validation date (YYYY-MM-DD)")
    p.add_argument("--test-start", help="Explicit first test date (YYYY-MM-DD)")
    p.add_argument("--min-description-chars", type=int, default=CleaningConfig.min_description_chars)
    p.add_argument("--min-description-tokens", type=int, default=CleaningConfig.min_description_tokens)
    p.add_argument("--outlier-quantile", type=float, default=CleaningConfig.outlier_quantile)
    p.add_argument("--synthetic-users", type=int, default=synthetic.SyntheticConfig.n_users)
    p.add_argument("--synthetic-days", type=int, default=synthetic.SyntheticConfig.n_days)
    a = p.parse_args(argv)
    return BuildConfig(
        db_url=a.db_url,
        use_synthetic=a.synthetic,
        seed=a.seed,
        output_dir=a.output_dir,
        formats=tuple(f.strip() for f in a.formats.split(",") if f.strip()),
        version=a.version,
        start_date=a.start_date,
        end_date=a.end_date,
        user_emails=a.user_emails,
        val_frac=a.val_frac,
        test_frac=a.test_frac,
        val_start=a.val_start,
        test_start=a.test_start,
        cleaning=CleaningConfig(
            min_description_chars=a.min_description_chars,
            min_description_tokens=a.min_description_tokens,
            outlier_quantile=a.outlier_quantile,
        ),
        synthetic=synthetic.SyntheticConfig(seed=a.seed, n_users=a.synthetic_users, n_days=a.synthetic_days)
        if a.synthetic
        else None,
    )


def main(argv=None) -> None:
    out_dir = build_dataset(parse_args(argv))
    card = json.loads((out_dir / "data_card.json").read_text())
    counts = ", ".join(f"{n}={card['splits'][n]['rows']}" for n in SPLITS)
    print(f"Wrote {card['version']} to {out_dir} ({counts})")


if __name__ == "__main__":
    main()
