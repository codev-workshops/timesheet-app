"""QE regressions for COD-8: split leakage, backend-schema PII, tenant keys, export order and versioning."""

import hashlib
import json
import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pandas as pd
import pytest

from timesheet_ml.data import synthetic
from timesheet_ml.data.build_dataset import BuildConfig, build_dataset
from timesheet_ml.data.clean import CleaningConfig, clean
from timesheet_ml.data.extract import SYNTHETIC_MARKER_TABLE, normalize_date
from timesheet_ml.data.name_audit import has_person_entity
from timesheet_ml.data.pseudonymize import KEY_ENV_VAR, Pseudonymizer, build_scrubber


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


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("742 Evergreen Terrace", "<ADDRESS>"),
        ("<PHONE>, ext. 45", "<PHONE>"),
        ("Call 202-555-0100, ext. 45", "Call <PHONE>"),
        ("Call ext 123", "Call <PHONE>"),
        ("Call ext. 123", "Call <PHONE>"),
        ("Call x123 today", "Call <PHONE> today"),
        ("Call extension 123", "Call <PHONE>"),
        ("OpenTelemetry Pipeline v1.2.3-x123 at 192.0.2.123", "OpenTelemetry Pipeline v1.2.3-x123 at 192.0.2.123"),
        ("Review GB82-WEST-1234-5698-7654-32", "Review <IBAN>"),
        ("Review GB00-TEST-1234-5678-9012-34", "Review <IBAN>"),
        ("Email qa.person\t(at)\texample\t[dot]\tcom", "Email <EMAIL>"),
        ("Email qa.person\t@\texample\t.\tcom", "Email <EMAIL>"),
        ("OpenTelemetry Pipeline", "OpenTelemetry Pipeline"),
        ("Profile OpenTelemetry Pipeline", "Profile OpenTelemetry Pipeline"),
        ("Build pipeline responded to the request", "Build pipeline responded to the request"),
    ],
)
def test_qe_privacy_cases_in_exported_dataset(raw, expected, tmp_path, monkeypatch, synthetic_db):
    _assert_exported_description(raw, expected, tmp_path, monkeypatch, synthetic_db)


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("x86", "x86"),
        ("x64", "x64"),
        ("browser extension 2", "browser extension 2"),
        ("1920 x 1080", "1920 x 1080"),
        ("ext 123", "<PHONE>"),
        ("ext. 123", "<PHONE>"),
        ("x123", "<PHONE>"),
        ("extension 123", "<PHONE>"),
    ],
)
def test_qe_standalone_extensions_in_exported_dataset(raw, expected, tmp_path, monkeypatch, synthetic_db):
    _assert_exported_description(
        raw,
        expected,
        tmp_path,
        monkeypatch,
        synthetic_db,
        cleaning=CleaningConfig(min_description_chars=1, min_description_tokens=1),
    )


def _assert_exported_description(raw, expected, tmp_path, monkeypatch, synthetic_db, **config):
    key = "test-key"
    monkeypatch.setenv(KEY_ENV_VAR, key)
    with sqlite3.connect(synthetic_db) as conn:
        entry_id = conn.execute("SELECT MIN(id) FROM work_entries").fetchone()[0]
        conn.execute("UPDATE work_entries SET description = ? WHERE id = ?", (raw, entry_id))
    output = build_dataset(_db_config(synthetic_db, tmp_path / "out", **config))
    record_id = Pseudonymizer(key).record(entry_id)
    for fmt, read in (("csv", pd.read_csv), ("parquet", pd.read_parquet)):
        rows = pd.concat(read(path) for path in sorted(output.glob(f"*.{fmt}")))
        assert rows.loc[rows["record_id"] == record_id, "description"].tolist() == [expected]


def test_independent_name_audit_blocks_publish_without_exposing_text(tmp_path, monkeypatch, synthetic_db):
    monkeypatch.setenv(KEY_ENV_VAR, "test-key")
    name = "zaymori velnashi"
    raw = f"{name} replied about the invoice"
    scrubber = build_scrubber([])
    assert scrubber.scrub(raw) == raw and not scrubber.find(raw)
    assert has_person_entity(raw)
    assert has_person_entity(f"{name} responded to the request")
    assert has_person_entity(f"Contact name: {name}")
    assert has_person_entity("Contact name: <NAME> velnashi")
    assert not has_person_entity("Triage Elasticsearch Regression on 192.0.2.123")
    with sqlite3.connect(synthetic_db) as conn:
        conn.execute("UPDATE work_entries SET description = ? WHERE id = (SELECT MIN(id) FROM work_entries)", (raw,))
    output = tmp_path / "out"
    with pytest.raises(RuntimeError, match=r"PII check failed: 1 descriptions flagged") as exc:
        build_dataset(_db_config(synthetic_db, output))
    assert name not in str(exc.value)
    assert not output.exists()


def test_other_tenant_identifiers_and_targets_do_not_change_output_rows(tmp_path, monkeypatch):
    monkeypatch.setenv(KEY_ENV_VAR, "test-key")
    db = tmp_path / "two-tenants.sqlite"
    primary, other = "first@example.test", "second@example.test"
    days = ("2025-01-06", "2025-01-07", "2025-01-08", "2025-01-09")
    conn = sqlite3.connect(db)
    with conn:
        conn.executescript(synthetic._SCHEMA)
        conn.execute(f"CREATE TABLE {SYNTHETIC_MARKER_TABLE} (seed INTEGER NOT NULL)")
        conn.executemany("INSERT INTO users (email) VALUES (?)", [(primary,), (other,)])
        for client_id, owner in enumerate((primary, other), start=1):
            conn.execute("INSERT INTO clients (id, name, user_email) VALUES (?, 'Acme', ?)", (client_id, owner))
            conn.executemany(
                "INSERT INTO work_entries (client_id, user_email, hours, description, date) "
                "VALUES (?, ?, ?, 'Review Postgres deployment', ?)",
                [(client_id, owner, hours, day) for hours, day in zip((1, 2, 3, 4), days)],
            )
    config = dict(val_start="2025-01-08", test_start="2025-01-09")
    before = build_dataset(_db_config(db, tmp_path / "before", **config))
    with conn:
        conn.execute("UPDATE clients SET name = 'Postgres' WHERE user_email = ?", (other,))
        conn.execute("UPDATE work_entries SET hours = hours + 10 WHERE user_email = ?", (other,))
    after = build_dataset(_db_config(db, tmp_path / "after", **config))
    per_tenant = build_dataset(
        BuildConfig(db_url=f"sqlite:///{db}", user_emails=[primary], output_dir=tmp_path / "single", **config)
    )
    for split in ("train", "validation", "test"):
        only = pd.read_csv(per_tenant / f"{split}.csv")
        original, mutated = [pd.read_csv(folder / f"{split}.csv") for folder in (before, after)]
        primary_key = only["user_key"].iloc[0]
        for frame in (original, mutated):
            pd.testing.assert_frame_equal(frame[frame["user_key"] == primary_key].reset_index(drop=True), only)
        assert len(mutated) > len(only)
        assert mutated.loc[mutated["user_key"] != primary_key, "description"].eq("Review <CLIENT> deployment").all()
    with conn:
        conn.execute("UPDATE clients SET user_email = ? WHERE user_email = ?", (primary.upper(), other))
    conn.close()
    with pytest.raises(RuntimeError, match="distinct owner emails normalize to the same key"):
        build_dataset(_db_config(db, tmp_path / "collision", **config))


def test_data_card_records_name_lexicon_provenance(tmp_path, small_config):
    output = build_dataset(BuildConfig(use_synthetic=True, synthetic=small_config, output_dir=tmp_path))
    lexicon = (Path(synthetic.__file__).with_name("name_lexicon.txt")).read_bytes()
    entries = len(
        {
            line.strip().removeprefix("~")
            for line in lexicon.decode().splitlines()
            if line.strip() and not line.startswith("#")
        }
    )
    sha256 = hashlib.sha256(lexicon).hexdigest()
    card = json.loads((output / "data_card.json").read_text())
    assert card["privacy"]["name_lexicon"] == {"entries": entries, "bytes": len(lexicon), "sha256": sha256}
    assert f"{entries} entries, {len(lexicon)} bytes; SHA-256 `{sha256}`" in (output / "data_card.md").read_text()
