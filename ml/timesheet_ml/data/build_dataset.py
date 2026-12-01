"""Build a versioned, pseudonymized training dataset from work entries.

    # Synthetic data (local dev / CI)
    python -m timesheet_ml.data.build_dataset --synthetic --seed 42

    # Synthetic SQLite DB through the real extraction path
    TIMESHEET_ML_PSEUDONYM_KEY=... python -m timesheet_ml.data.build_dataset \
        --db-url sqlite:///synthetic.sqlite --all-users

Real-data export is disabled until the COD-19 privacy review approves it;
see ml/README.md.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Optional, Sequence

import pandas as pd

from . import synthetic
from .clean import DEPARTMENT_CATEGORIES, EXPORTED_DEPARTMENTS, CleaningConfig, cap_outliers, clean
from .datacard import build_card, write_card
from .extract import extract, extract_identifiers, is_synthetic_source
from .pseudonymize import KEY_ENV_VAR, PLACEHOLDERS, SYNTHETIC_DEV_KEY, Pseudonymizer, build_scrubber
from .split import SPLITS, time_split

SCHEMA_VERSION = 3
LIMITATIONS = [
    "Names are detected heuristically: the name lexicon (name_lexicon.txt) in any case, ambiguous names "
    "(May, Grace) after a contact cue or capitalized mid-sentence, capitalized words in neither "
    "allowed_words.txt nor english_words.txt, the word after a detected name, and known users, client "
    "contacts and clients. A lowercase name outside the lexicon (or an ordinary-word name at the start of a "
    "sentence) can still pass, and some capitalized words are over-redacted (see privacy.placeholder_counts).",
    "Any run of 7+ digits joined by spaces, dots, dashes, slashes or parentheses becomes <PHONE> (dates and "
    "times are kept), so long order or ticket numbers are redacted too.",
    "Department text is reduced to an allowlist of categories; any other value is exported as 'Other'.",
    "Real-data export is disabled pending the COD-19 privacy review (minimization, tenant partitioning, "
    "access, retention); all published versions are synthetic.",
    "--all-users exports every tenant into one dataset; user_key and client_key are per-tenant pseudonyms "
    "but rows are not partitioned by tenant.",
    "Pseudonyms are stable only for a given TIMESHEET_ML_PSEUDONYM_KEY; rotating the key changes every key.",
    "Synthetic data is generated from templates and does not represent real task or duration distributions.",
]
REAL_EXPORT_ENV_VAR = "TIMESHEET_ML_ENABLE_REAL_EXPORT"
DEFAULT_OUTPUT_DIR = Path(__file__).resolve().parents[2] / "artifacts" / "datasets"
SUPPORTED_FORMATS = ("csv", "parquet")
DURATION_BINS = [0, 0.5, 1, 2, 4, 8, float("inf")]
DURATION_LABELS = ["0-0.5h", "0.5-1h", "1-2h", "2-4h", "4-8h", "8h+"]

COLUMNS = {
    "record_id": "Pseudonymous row id (HMAC of the source entry id)",
    "date": "Work date, YYYY-MM-DD",
    "split": "train / validation / test (time-based)",
    "user_key": "Pseudonymous user (HMAC of user_email)",
    "client_key": "Pseudonymous client, scoped to its user (HMAC of user_email + client id); never links users",
    "department": "Client department category: one of "
    + ", ".join(DEPARTMENT_CATEGORIES)
    + "; 'Other' for any other text, 'Unknown' when empty",
    "weekday": "Day of week, 0 = Monday",
    "description": "Task description, whitespace-normalized; emails/URLs/phones/client and person names replaced",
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
    all_users: bool = False
    person_names: Sequence[str] = ()
    val_frac: float = 0.15
    test_frac: float = 0.15
    val_start: Optional[str] = None
    test_start: Optional[str] = None
    cleaning: CleaningConfig = field(default_factory=CleaningConfig)
    synthetic: Optional[synthetic.SyntheticConfig] = None
    pseudonym_key: Optional[str] = None


def _load_raw(config: BuildConfig) -> tuple[pd.DataFrame, pd.DataFrame, str]:
    """Return ``(entries, identifiers, source)``; identifiers are the scrub vocabulary."""
    if config.use_synthetic == bool(config.db_url):
        raise ValueError("Provide exactly one of --db-url or --synthetic")
    if config.use_synthetic:
        syn_config = config.synthetic or synthetic.SyntheticConfig(seed=config.seed)
        clients, entries = synthetic.generate(syn_config)
        identifiers = synthetic.to_identifiers(clients)
        return (
            synthetic.to_raw(clients, entries),
            identifiers,
            f"synthetic (seed={syn_config.seed}, users={syn_config.n_users}, days={syn_config.n_days})",
        )
    if bool(config.user_emails) == config.all_users:
        raise ValueError("Database exports need exactly one of --user-email (per tenant) or --all-users")
    synthetic_db = is_synthetic_source(config.db_url)
    if not synthetic_db and os.environ.get(REAL_EXPORT_ENV_VAR) != "1":
        raise PermissionError(
            "Real-data export is disabled until the COD-19 privacy review approves it; "
            f"use --synthetic or a database written by timesheet_ml.data.synthetic ({REAL_EXPORT_ENV_VAR})"
        )
    raw = extract(config.db_url, config.user_emails)
    identifiers = extract_identifiers(config.db_url, config.user_emails)
    scheme = config.db_url.split(":", 1)[0]
    kind = "synthetic " if synthetic_db else ""
    return raw, identifiers, f"{kind}{scheme} database (work_entries JOIN clients)"


def _resolve_key(config: BuildConfig) -> str:
    key = config.pseudonym_key or os.environ.get(KEY_ENV_VAR)
    if key:
        return key
    if config.use_synthetic:
        return SYNTHETIC_DEV_KEY
    raise ValueError(f"Set {KEY_ENV_VAR} to pseudonymize real data (unkeyed hashes of emails are reversible)")


def _split_scrubbers(df: pd.DataFrame, identifiers: pd.DataFrame, person_names: Sequence[str]) -> dict:
    """One scrubber per split, fit only on that split and earlier ones.

    Training text must not depend on clients or users that first appear in
    validation/test, so each split's vocabulary is the identifiers of the clients
    with entries up to that split (test also gets every client in scope).
    Names outside a vocabulary are still caught by the allowlist rule.
    """
    scrubbers = {}
    for i, name in enumerate(SPLITS):
        if name == SPLITS[-1]:
            ids = identifiers
        else:
            seen = df[df["split"].isin(SPLITS[: i + 1])]
            pairs = set(zip(seen["client_id"], seen["user_email"].str.lower()))
            keep = [(c, str(u).lower()) in pairs for c, u in zip(identifiers["client_id"], identifiers["user_email"])]
            ids = identifiers[keep]
        names = pd.concat([ids["client_name"], df.loc[df["split"].isin(SPLITS[: i + 1]), "client_name"]])
        emails = pd.concat(
            [ids["user_email"], ids["client_email"], df.loc[df["split"].isin(SPLITS[: i + 1]), "user_email"]]
        )
        scrubbers[name] = build_scrubber(names.dropna().astype(str), emails.dropna().astype(str), person_names)
    return scrubbers


def _sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _to_csv_bytes(df: pd.DataFrame) -> bytes:
    return df.to_csv(index=False, lineterminator="\n", float_format="%.2f").encode("utf-8")


def prepare(config: BuildConfig) -> tuple[pd.DataFrame, dict]:
    """Run extraction → cleaning → pseudonymization → split → labeling in memory."""
    # Check the key before touching the database.
    pseudo = Pseudonymizer(_resolve_key(config))
    raw, identifiers, source = _load_raw(config)

    df, stats = clean(raw, config.cleaning)
    if config.start_date:
        df = df[df["date"] >= config.start_date]
    if config.end_date:
        df = df[df["date"] <= config.end_date]
    stats["after_date_filter"] = int(len(df))
    if df.empty:
        raise ValueError("No rows left after cleaning")

    labels, split_info = time_split(df, config.val_frac, config.test_frac, config.val_start, config.test_start)
    df = df.assign(split=labels)
    scrubbers = _split_scrubbers(df, identifiers, config.person_names)
    out = pd.DataFrame(
        {
            "record_id": df["entry_id"].map(pseudo.record),
            "date": df["date"],
            "user_key": df["user_email"].map(pseudo.user),
            "client_key": [pseudo.client(u, c) for u, c in zip(df["user_email"], df["client_id"])],
            "department": df["department"],
            "weekday": pd.to_datetime(df["date"]).dt.weekday,
            "description": [scrubbers[sp].scrub(t) for sp, t in zip(df["split"], df["description"])],
            "hours_raw": df["hours"].astype(float).round(2),
        }
    )

    out["split"] = df["split"]
    # Fit the cap on training rows only so validation/test don't influence it.
    hours_cap = round(
        float(out.loc[out["split"] == "train", "hours_raw"].quantile(config.cleaning.outlier_quantile)), 2
    )
    out["hours"] = cap_outliers(out["hours_raw"], hours_cap)
    stats["capped_outliers"] = int((out["hours_raw"] > hours_cap).sum())
    out["duration_bucket"] = pd.cut(out["hours"], DURATION_BINS, labels=DURATION_LABELS, right=True).astype(str)
    out["description_chars"] = out["description"].str.len()
    out["description_tokens"] = out["description"].str.split(" ").str.len()

    out = out[list(COLUMNS)].sort_values(["date", "user_key", "client_key", "record_id"], kind="mergesort")
    out = out.reset_index(drop=True)

    leaks = [hit for sp, text in zip(out["split"], out["description"]) for hit in scrubbers[sp].find(text)]
    if leaks:
        raise RuntimeError(f"PII check failed: {len(leaks)} identifiers remain in descriptions")
    if not set(out["department"]) <= EXPORTED_DEPARTMENTS:
        raise RuntimeError("Privacy check failed: department values outside the allowlist")
    if out.groupby("client_key")["user_key"].nunique().max() > 1:
        raise RuntimeError("Tenant check failed: a client_key is shared by more than one user")

    meta = {
        "schema_version": SCHEMA_VERSION,
        "source": source,
        "seed": config.seed,
        "split": {**split_info, "val_frac": config.val_frac, "test_frac": config.test_frac},
        "hours_cap": hours_cap,
        "cleaning": asdict(config.cleaning),
        "cleaning_stats": stats,
        "filters": {
            "start_date": config.start_date,
            "end_date": config.end_date,
            "user_filter": bool(config.user_emails),
        },
        "pseudonymization": "HMAC-SHA256 (key not stored); descriptions scrubbed of emails, URLs, phone numbers, "
        "client names and person names (known identities, honorifics, heuristic name detection)",
        "privacy": {
            "tenant_scope": "all users (explicit opt-in)"
            if config.all_users
            else "per user"
            if config.user_emails
            else "synthetic",
            "client_key_scope": "per user",
            "department": "allowlisted categories only",
            "departments_mapped_to_other": int((out["department"] == "Other").sum()),
            "person_name_detection": "known users, client contacts and denylist, then heuristic name detection",
            "scrub_vocabulary": "per split, fit on that split and earlier ones (test: all clients in scope)",
            "unknown_capitalized_words": "replaced with <NAME> unless in allowed_words.txt or english_words.txt",
            "placeholder_counts": {p: int(out["description"].str.count(re.escape(p)).sum()) for p in PLACEHOLDERS},
            "descriptions_with_name_placeholder": int(out["description"].str.contains("<NAME>", regex=False).sum()),
        },
        "limitations": LIMITATIONS,
        "columns": COLUMNS,
    }
    return out, meta


def build_dataset(config: BuildConfig) -> Path:
    df, meta = prepare(config)
    content_hash = hashlib.sha256(
        _to_csv_bytes(df)
        + json.dumps({k: meta[k] for k in ("cleaning", "split", "hours_cap")}, sort_keys=True).encode()
    ).hexdigest()[:12]
    version = config.version or f"v{SCHEMA_VERSION}-{content_hash}"

    out_dir = Path(config.output_dir) / version
    out_dir.mkdir(parents=True, exist_ok=True)
    # A rerun with different --formats must not leave files the data card doesn't list.
    for stale in [*(f"{n}.{f}" for n in SPLITS for f in SUPPORTED_FORMATS), "data_card.json", "data_card.md"]:
        (out_dir / stale).unlink(missing_ok=True)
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
    scope = p.add_mutually_exclusive_group()
    scope.add_argument("--user-email", action="append", dest="user_emails", help="Restrict to these users (repeatable)")
    scope.add_argument("--all-users", action="store_true", help="Export every tenant (explicit opt-in, DB sources)")
    p.add_argument("--person-names-file", type=Path, help="Extra person names to scrub, one per line")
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
        all_users=a.all_users,
        person_names=tuple(a.person_names_file.read_text().splitlines()) if a.person_names_file else (),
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
