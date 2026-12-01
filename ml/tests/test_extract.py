import sqlite3

from timesheet_ml.data.extract import (
    RAW_COLUMNS,
    SYNTHETIC_MARKER_TABLE,
    build_query,
    extract,
    is_synthetic_source,
    normalize_date,
)
from timesheet_ml.data.synthetic import generate, to_raw


def test_query_uses_placeholders_only():
    sql, params = build_query("?", ["a@example.com", "b@example.com"])
    assert "a@example.com" not in sql
    assert sql.count("?") == len(params) == 4
    pg_sql, _ = build_query("%s", ["a@example.com"])
    assert "?" not in pg_sql and pg_sql.count("%s") == 3


def test_extract_sqlite_matches_generator(synthetic_db, small_config):
    raw = extract(f"sqlite:///{synthetic_db}")
    expected = to_raw(*generate(small_config))
    assert list(raw.columns) == RAW_COLUMNS
    assert len(raw) == len(expected)
    assert raw["entry_id"].tolist() == expected["entry_id"].tolist()


def test_user_filter_is_bound_not_interpolated(synthetic_db):
    raw = extract(f"sqlite:///{synthetic_db}")
    one_user = raw["user_email"].iloc[0]
    filtered = extract(f"sqlite:///{synthetic_db}", [one_user])
    assert set(filtered["user_email"]) == {one_user}
    assert extract(f"sqlite:///{synthetic_db}", ["x' OR '1'='1"]).empty
    assert set(extract(f"sqlite:///{synthetic_db}", [one_user.upper()])["user_email"]) == {one_user}


def test_synthetic_marker(synthetic_db):
    url = f"sqlite:///{synthetic_db}"
    assert is_synthetic_source(url)
    conn = sqlite3.connect(synthetic_db)
    conn.execute(f"DROP TABLE {SYNTHETIC_MARKER_TABLE}")
    conn.commit()
    conn.close()
    assert not is_synthetic_source(url)
    assert not is_synthetic_source("postgresql://u@h/db")


def test_normalize_date_variants():
    assert normalize_date("2025-03-04") == "2025-03-04"
    assert normalize_date("2025-03-04T00:00:00.000Z") == "2025-03-04"
    assert normalize_date(1741046400000) == "2025-03-04"  # epoch ms from node-sqlite3
    assert normalize_date("1741046400000") == "2025-03-04"
    assert normalize_date("2025-13-40") is None
    assert normalize_date("") is None
    assert normalize_date(None) is None
