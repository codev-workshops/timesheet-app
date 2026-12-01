import json
import re
import sqlite3

import pandas as pd
import pytest

from timesheet_ml.data import synthetic
from timesheet_ml.data.build_dataset import BuildConfig, build_dataset, main
from timesheet_ml.data.clean import EXPORTED_DEPARTMENTS
from timesheet_ml.data.extract import SYNTHETIC_MARKER_TABLE
from timesheet_ml.data.pseudonymize import KEY_ENV_VAR
from timesheet_ml.data.synthetic import FIRST_NAMES, LAST_NAMES, OUTSIDE_NAMES


def _files(path):
    return {p.name: p.read_bytes() for p in sorted(path.iterdir())}


def _strip_marker(db):
    conn = sqlite3.connect(db)
    conn.execute(f"DROP TABLE {SYNTHETIC_MARKER_TABLE}")
    conn.commit()
    conn.close()


def test_synthetic_build_is_deterministic(tmp_path, small_config):
    cfg = dict(use_synthetic=True, seed=small_config.seed, synthetic=small_config)
    a = build_dataset(BuildConfig(output_dir=tmp_path / "a", **cfg))
    b = build_dataset(BuildConfig(output_dir=tmp_path / "b", **cfg))
    assert a.name == b.name and a.name.startswith("v3-")
    assert _files(a) == _files(b)
    other = build_dataset(
        BuildConfig(
            output_dir=tmp_path / "c",
            use_synthetic=True,
            seed=99,
            synthetic=synthetic.SyntheticConfig(seed=99, n_users=4, n_days=90),
        )
    )
    assert other.name != a.name


def test_artifacts_contain_no_pii_and_card_is_consistent(tmp_path, synthetic_db, monkeypatch):
    monkeypatch.setenv(KEY_ENV_VAR, "test-key")
    out = build_dataset(BuildConfig(db_url=f"sqlite:///{synthetic_db}", all_users=True, output_dir=tmp_path))

    clients, entries = synthetic.generate(synthetic.SyntheticConfig(seed=7, n_users=4, n_days=90))
    raw_text = " ".join(entries["description"].dropna()) + " " + " ".join(clients["department"])
    blob = b"".join(_files(out).values()).decode("utf-8", errors="ignore").lower()
    assert not re.search(r"[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}", blob)
    assert not re.search(r"\d{3}-\d{3}-\d{4}", blob)
    for name in clients["name"].unique():
        assert name.lower() not in blob
    names = [n for n in FIRST_NAMES + LAST_NAMES if re.search(rf"\b{n}\b", raw_text, re.IGNORECASE)]
    assert names, "synthetic data should contain person names to scrub"
    for name in names:
        assert not re.search(rf"\b{name}\b", blob), name
    assert "lead:" in raw_text and "lead:" not in blob
    # Decode the Parquet files too: their raw bytes are compressed, so a byte search proves nothing.
    decoded = " ".join(
        " ".join(pd.read_parquet(p)["description"]) + " " + " ".join(pd.read_csv(p.with_suffix(".csv"))["description"])
        for p in sorted(out.glob("*.parquet"))
    ).lower()
    outside = [n for n in OUTSIDE_NAMES if n in raw_text]
    assert outside and "+1555" in raw_text, "synthetic data should contain outside names and compact phones"
    assert "+1555" not in blob and "+1555" not in decoded and not re.search(r"\+\d{8,15}", decoded)
    for full in outside:
        assert full.lower() not in blob
        for part in full.lower().split():
            assert not re.search(rf"\b{part}\b", decoded), part

    card = json.loads((out / "data_card.json").read_text())
    assert card["source"].startswith("synthetic sqlite")
    assert card["privacy"]["tenant_scope"] == "all users (explicit opt-in)"
    assert card["privacy"]["departments_mapped_to_other"] > 0
    total = 0
    for split in ("train", "validation", "test"):
        csv = pd.read_csv(out / f"{split}.csv")
        pq = pd.read_parquet(out / f"{split}.parquet")
        assert len(csv) == len(pq) == card["splits"][split]["rows"]
        assert set(csv["split"]) == {split}
        assert set(csv["department"]) <= EXPORTED_DEPARTMENTS
        total += len(csv)
    assert total == card["overall"]["rows"] == card["cleaning_stats"]["output_rows"]
    assert card["splits"]["train"]["date_max"] < card["splits"]["validation"]["date_min"]
    assert card["splits"]["validation"]["date_max"] < card["splits"]["test"]["date_min"]
    assert card["overall"]["hours"]["max"] <= card["hours_cap"] <= 24
    assert (out / "data_card.md").read_text().startswith("# Data card")


def test_client_keys_never_link_users(tmp_path, synthetic_db, monkeypatch):
    monkeypatch.setenv(KEY_ENV_VAR, "test-key")
    out = build_dataset(BuildConfig(db_url=f"sqlite:///{synthetic_db}", all_users=True, output_dir=tmp_path))
    df = pd.concat(pd.read_csv(out / f"{s}.csv") for s in ("train", "validation", "test"))
    assert df.groupby("client_key")["user_key"].nunique().max() == 1
    clients, _ = synthetic.generate(synthetic.SyntheticConfig(seed=7, n_users=4, n_days=90))
    assert clients["name"].duplicated().any(), "fixture should share company names across users"
    assert df["client_key"].nunique() <= len(clients)


def test_user_filter_exports_one_tenant(tmp_path, synthetic_db, monkeypatch):
    monkeypatch.setenv(KEY_ENV_VAR, "test-key")
    clients, _ = synthetic.generate(synthetic.SyntheticConfig(seed=7, n_users=4, n_days=90))
    user = clients["user_email"].iloc[0]
    out = build_dataset(BuildConfig(db_url=f"sqlite:///{synthetic_db}", user_emails=[user], output_dir=tmp_path))
    card = json.loads((out / "data_card.json").read_text())
    assert card["overall"]["distinct_users"] == 1
    assert card["privacy"]["tenant_scope"] == "per user"


def test_db_export_requires_explicit_tenant_scope(tmp_path, synthetic_db, monkeypatch):
    monkeypatch.setenv(KEY_ENV_VAR, "test-key")
    with pytest.raises(ValueError, match="--all-users"):
        build_dataset(BuildConfig(db_url=f"sqlite:///{synthetic_db}", output_dir=tmp_path))


def test_real_data_export_is_disabled(tmp_path, synthetic_db, monkeypatch):
    monkeypatch.setenv(KEY_ENV_VAR, "test-key")
    monkeypatch.delenv("TIMESHEET_ML_ENABLE_REAL_EXPORT", raising=False)
    _strip_marker(synthetic_db)
    cfg = BuildConfig(db_url=f"sqlite:///{synthetic_db}", all_users=True, output_dir=tmp_path / "out")
    with pytest.raises(PermissionError, match="COD-19"):
        build_dataset(cfg)
    assert not (tmp_path / "out").exists()
    monkeypatch.setenv("TIMESHEET_ML_ENABLE_REAL_EXPORT", "1")
    with pytest.raises(PermissionError, match="COD-19"):
        build_dataset(cfg)
    assert not (tmp_path / "out").exists()


def test_real_source_requires_key(tmp_path, synthetic_db, monkeypatch):
    monkeypatch.delenv(KEY_ENV_VAR, raising=False)
    with pytest.raises(ValueError, match=KEY_ENV_VAR):
        build_dataset(BuildConfig(db_url=f"sqlite:///{synthetic_db}", all_users=True, output_dir=tmp_path))


def test_cli(tmp_path, capsys):
    main(
        [
            "--synthetic",
            "--synthetic-users",
            "3",
            "--synthetic-days",
            "60",
            "--formats",
            "csv",
            "--output-dir",
            str(tmp_path),
            "--version",
            "dev",
        ]
    )
    assert "Wrote dev" in capsys.readouterr().out
    assert sorted(p.name for p in (tmp_path / "dev").iterdir()) == [
        "data_card.json",
        "data_card.md",
        "test.csv",
        "train.csv",
        "validation.csv",
    ]


def test_cli_person_names_file(tmp_path, synthetic_db, monkeypatch):
    monkeypatch.setenv(KEY_ENV_VAR, "test-key")
    names = tmp_path / "names.txt"
    names.write_text("Implement\n")
    out_dir = tmp_path / "out"
    main(
        [
            "--db-url",
            f"sqlite:///{synthetic_db}",
            "--all-users",
            "--person-names-file",
            str(names),
            "--formats",
            "csv",
            "--output-dir",
            str(out_dir),
            "--version",
            "n",
        ]
    )
    assert "implement " not in (out_dir / "n" / "train.csv").read_text().lower()
