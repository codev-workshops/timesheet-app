"""QE regressions for COD-8: split leakage, backend-schema PII, tenant keys, export order and versioning."""

import json
import sqlite3
from datetime import datetime, timedelta, timezone

import pandas as pd
import pytest

from timesheet_ml.data import synthetic
from timesheet_ml.data.build_dataset import BuildConfig, build_dataset
from timesheet_ml.data.clean import CleaningConfig, clean
from timesheet_ml.data.extract import SYNTHETIC_MARKER_TABLE, normalize_date
from timesheet_ml.data.pseudonymize import KEY_ENV_VAR


def _db_config(db, out, **kw):
    return BuildConfig(db_url=f"sqlite:///{db}", all_users=True, output_dir=out, version="t", **kw)


def _artifact_text(out_dir):
    return "".join(p.read_text() for p in sorted(out_dir.iterdir()) if p.suffix in (".csv", ".json", ".md")).lower()


def test_new_test_period_rows_do_not_change_training_text(tmp_path, synthetic_db, monkeypatch):
    monkeypatch.setenv(KEY_ENV_VAR, "test-key")
    before = build_dataset(_db_config(synthetic_db, tmp_path / "a"))
    conn = sqlite3.connect(synthetic_db)
    last_date = max(normalize_date(d) for (d,) in conn.execute("SELECT date FROM work_entries"))
    user = conn.execute("SELECT user_email FROM clients ORDER BY id").fetchone()[0]
    conn.execute("INSERT INTO clients (id, name, department, user_email) VALUES (999, 'Nakatomi', 'Sales', ?)", (user,))
    conn.execute(
        "INSERT INTO work_entries (client_id, user_email, hours, description, date) VALUES (999, ?, 2, ?, ?)",
        (user, "Kickoff for Nakatomi rollout", last_date),
    )
    conn.commit()
    conn.close()
    after = build_dataset(_db_config(synthetic_db, tmp_path / "b"))
    assert (before / "train.csv").read_bytes() == (after / "train.csv").read_bytes()
    assert "nakatomi" not in (after / "test.csv").read_text().lower()


def test_holdout_only_client_named_in_training_text_does_not_change_it(tmp_path, synthetic_db, monkeypatch):
    monkeypatch.setenv(KEY_ENV_VAR, "test-key")
    conn = sqlite3.connect(synthetic_db)
    first_id = conn.execute("SELECT MIN(id) FROM work_entries").fetchone()[0]
    conn.execute("UPDATE work_entries SET description = ? WHERE id = ?", ("review holdout client proposal", first_id))
    conn.commit()
    before = build_dataset(_db_config(synthetic_db, tmp_path / "a"))
    last_date = max(normalize_date(d) for (d,) in conn.execute("SELECT date FROM work_entries"))
    other = conn.execute("SELECT user_email FROM clients ORDER BY id DESC").fetchone()[0]
    conn.execute(
        "INSERT INTO clients (id, name, department, user_email) VALUES (998, 'Holdout Client', 'Sales', ?)", (other,)
    )
    conn.execute(
        "INSERT INTO work_entries (client_id, user_email, hours, description, date) VALUES (998, ?, 2, ?, ?)",
        (other, "Holdout Client renewal call", last_date),
    )
    conn.commit()
    conn.close()
    after = build_dataset(_db_config(synthetic_db, tmp_path / "b"))
    train = (after / "train.csv").read_text()
    assert (before / "train.csv").read_text() == train
    assert "review holdout client proposal" in train
    assert "holdout" not in (after / "test.csv").read_text().lower()


def test_decoded_artifacts_have_no_unknown_names_or_compact_phones(tmp_path, monkeypatch):
    monkeypatch.setenv(KEY_ENV_VAR, "test-key")
    db = tmp_path / "fixture.sqlite"
    conn = sqlite3.connect(db)
    conn.executescript(synthetic._SCHEMA)
    conn.execute(f"CREATE TABLE {SYNTHETIC_MARKER_TABLE} (seed INTEGER NOT NULL)")
    owner = "sam.user@example.com"
    conn.execute("INSERT INTO users (email) VALUES (?)", (owner,))
    conn.execute("INSERT INTO clients (id, name, department, user_email) VALUES (1, 'Acme', 'Sales', ?)", (owner,))
    for i, day in enumerate(["2025-01-06", "2025-01-07", "2025-01-08", "2025-01-09"] * 3):
        conn.execute(
            "INSERT INTO work_entries (client_id, user_email, hours, description, date) VALUES (1, ?, ?, ?, ?)",
            (owner, 1 + i * 0.25, f"Sync with Jane Synthetic {i}, call +1555123456{i % 10}", day),
        )
    conn.commit()
    conn.close()
    out = build_dataset(_db_config(db, tmp_path / "out", val_start="2025-01-08", test_start="2025-01-09"))
    for path in sorted(out.glob("*.csv")) + sorted(out.glob("*.parquet")):
        frame = pd.read_csv(path) if path.suffix == ".csv" else pd.read_parquet(path)
        text = " ".join(frame["description"].astype(str))
        assert "Jane" not in text and "Synthetic" not in text and "+1555" not in text, path.name
        assert "<NAME> <NAME>" in text and "<PHONE>" in text


def test_backend_schema_fixture_leaks_no_pii(tmp_path, monkeypatch):
    monkeypatch.setenv(KEY_ENV_VAR, "test-key")
    db = tmp_path / "fixture.sqlite"
    conn = sqlite3.connect(db)
    conn.executescript(synthetic._SCHEMA)
    conn.execute(f"CREATE TABLE {SYNTHETIC_MARKER_TABLE} (seed INTEGER NOT NULL)")
    owner = "priya.raman@example.com"
    conn.execute("INSERT INTO users (email) VALUES (?)", (owner,))
    conn.execute(
        "INSERT INTO clients (id, name, department, email, user_email) VALUES (1, 'HP', ?, 'jane.doe@hp.example', ?)",
        ("Ops - contact jane.doe@hp.example", owner),
    )
    rows = [
        ("Call with Jane about HP renewal", "2025-01-06"),
        ("Priya reviewed HP invoice draft", "2025-01-07"),
        ("Prepare HP quarterly report", "2025-01-08"),
        ("Sync with Dr. Okafor on HP rollout", "2025-01-09"),
    ]
    for i, (text, day) in enumerate(rows * 3):
        conn.execute(
            "INSERT INTO work_entries (client_id, user_email, hours, description, date) VALUES (1, ?, ?, ?, ?)",
            (owner, 1 + i * 0.25, text, day),
        )
    conn.commit()
    conn.close()
    out = build_dataset(_db_config(db, tmp_path / "out", val_start="2025-01-08", test_start="2025-01-09"))
    text = _artifact_text(out)
    for leaked in ("jane", "priya", "raman", "okafor", "@", " hp "):
        assert leaked not in text, leaked
    assert set(pd.read_csv(out / "train.csv")["department"]) == {"Other"}


def test_key_is_checked_before_extraction(tmp_path, monkeypatch):
    monkeypatch.delenv(KEY_ENV_VAR, raising=False)
    with pytest.raises(ValueError, match=KEY_ENV_VAR):
        build_dataset(_db_config(tmp_path / "missing.sqlite", tmp_path))


def test_rerun_with_fewer_formats_leaves_no_stale_files(tmp_path, small_config):
    cfg = dict(use_synthetic=True, synthetic=small_config, output_dir=tmp_path, version="v")
    build_dataset(BuildConfig(**cfg))
    out = build_dataset(BuildConfig(formats=("csv",), **cfg))
    card = json.loads((out / "data_card.json").read_text())
    assert sorted(p.name for p in out.iterdir()) == sorted(
        [f["name"] for f in card["files"]] + ["data_card.json", "data_card.md"]
    )
    assert card["limitations"] and "## Limitations" in (out / "data_card.md").read_text()


@pytest.mark.parametrize(
    "config",
    [
        synthetic.SyntheticConfig(n_days=2, start_date="2025-01-04"),  # Saturday + Sunday
        synthetic.SyntheticConfig(n_days=5, entries_per_workday=0),
    ],
)
def test_positive_day_config_without_entries_fails_cleanly(tmp_path, config):
    clients, entries = synthetic.generate(config)
    assert entries.empty and "date" in entries
    with pytest.raises(ValueError, match="No rows"):
        build_dataset(BuildConfig(use_synthetic=True, synthetic=config, output_dir=tmp_path))


def test_offset_aware_datetimes_use_the_utc_date():
    late = datetime(2025, 3, 4, 23, 30, tzinfo=timezone(timedelta(hours=-5)))
    early = datetime(2025, 3, 5, 0, 30, tzinfo=timezone(timedelta(hours=5)))
    assert (
        normalize_date(late) == normalize_date(late.isoformat()) == normalize_date(pd.Timestamp(late)) == "2025-03-05"
    )
    assert normalize_date(early) == normalize_date(early.isoformat()) == "2025-03-04"
    assert normalize_date(datetime(2025, 3, 4, 23, 30)) == "2025-03-04"


def test_edge_cases():
    with pytest.raises(ValueError):
        synthetic.generate(synthetic.SyntheticConfig(n_days=0))
    cols = ["entry_id", "description", "hours", "client_id", "date", "user_email", "client_name", "department"]
    raw = pd.DataFrame([(1, "Tiny task entry here", 0.004, 1, "2025-01-06", "a@x.com", "Acme", "")], columns=cols)
    assert clean(raw, CleaningConfig())[1]["dropped_invalid_hours"] == 1
    assert normalize_date("2025-03-04T23:30:00-05:00") == normalize_date(1741149000000) == "2025-03-05"
    assert normalize_date("2025-03-04T23:30:00") == "2025-03-04"


def test_decoded_artifacts_have_no_phones_or_lowercase_names_in_any_format(tmp_path, monkeypatch):
    monkeypatch.setenv(KEY_ENV_VAR, "test-key")
    db = tmp_path / "fixture.sqlite"
    conn = sqlite3.connect(db)
    conn.executescript(synthetic._SCHEMA)
    conn.execute(f"CREATE TABLE {SYNTHETIC_MARKER_TABLE} (seed INTEGER NOT NULL)")
    owner = "sam.user@example.com"
    conn.execute("INSERT INTO users (email) VALUES (?)", (owner,))
    conn.execute("INSERT INTO clients (id, name, department, user_email) VALUES (1, 'Acme', 'Sales', ?)", (owner,))
    phones = ["07700 900123", "(555)1234567", "555.123.4567", "+44 20 7946 0958", "5551234567", "+15551234567"]
    texts = [f"jane synthetic reviewed the quote; ask May via {p}" for p in phones]
    texts += ["thanks priya, cc omar", "Triage Elasticsearch Regression", "Sync with Grace"]
    days = ["2025-01-06", "2025-01-07", "2025-01-08", "2025-01-09"]
    for i, text in enumerate(texts * 2):
        conn.execute(
            "INSERT INTO work_entries (client_id, user_email, hours, description, date) VALUES (1, ?, ?, ?, ?)",
            (owner, 1 + i * 0.25, text, days[i % 4]),
        )
    conn.commit()
    conn.close()
    out = build_dataset(_db_config(db, tmp_path / "out", val_start="2025-01-08", test_start="2025-01-09"))
    kept = []
    for path in sorted(out.glob("*.csv")) + sorted(out.glob("*.parquet")):
        frame = pd.read_csv(path) if path.suffix == ".csv" else pd.read_parquet(path)
        text = " ".join(frame["description"].astype(str))
        lowered = text.lower()
        for leaked in ["jane", "synthetic", "priya", "omar", "may", "grace", "7946", "1234567", "900123", "4567"]:
            assert leaked not in lowered, (path.name, leaked)
        kept.append("Triage Elasticsearch Regression" in text)
    assert any(kept)


def test_validator_fails_the_build_on_what_the_scrubber_misses(tmp_path, monkeypatch, small_config):
    from timesheet_ml.data import pseudonymize

    monkeypatch.setattr(pseudonymize.Scrubber, "scrub", lambda self, text: text)
    with pytest.raises(RuntimeError, match="PII check failed"):
        build_dataset(BuildConfig(use_synthetic=True, synthetic=small_config, output_dir=tmp_path))
