"""QE regressions for COD-8: split leakage, backend-schema PII, tenant keys, export order and versioning."""

import json
import sqlite3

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


def test_edge_cases():
    with pytest.raises(ValueError):
        synthetic.generate(synthetic.SyntheticConfig(n_days=0))
    cols = ["entry_id", "description", "hours", "client_id", "date", "user_email", "client_name", "department"]
    raw = pd.DataFrame([(1, "Tiny task entry here", 0.004, 1, "2025-01-06", "a@x.com", "Acme", "")], columns=cols)
    assert clean(raw, CleaningConfig())[1]["dropped_invalid_hours"] == 1
    assert normalize_date("2025-03-04T23:30:00-05:00") == normalize_date(1741149000000) == "2025-03-05"
    assert normalize_date("2025-03-04T23:30:00") == "2025-03-04"
