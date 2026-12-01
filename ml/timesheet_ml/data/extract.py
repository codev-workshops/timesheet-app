"""Parameterized export of ``work_entries`` joined with ``clients``."""
from __future__ import annotations

import re
import sqlite3
from datetime import date, datetime, timezone
from typing import Iterable, Optional, Sequence
from urllib.parse import urlparse

import pandas as pd

RAW_COLUMNS = [
    "entry_id",
    "description",
    "hours",
    "client_id",
    "date",
    "user_email",
    "client_name",
    "department",
]

# Clients are scoped per user, so the join also matches on user_email.
_BASE_QUERY = """
SELECT we.id AS entry_id,
       we.description,
       we.hours,
       we.client_id,
       we.date,
       we.user_email,
       c.name AS client_name,
       c.department
FROM work_entries we
JOIN clients c ON c.id = we.client_id AND c.user_email = we.user_email
WHERE we.hours > {p} AND we.hours <= {p}
"""

_ISO_DATE_PREFIX = re.compile(r"^(\d{4}-\d{2}-\d{2})")


def build_query(
    placeholder: str,
    user_emails: Optional[Sequence[str]] = None,
    min_hours: float = 0.0,
    max_hours: float = 24.0,
) -> tuple[str, list]:
    """Return ``(sql, params)``; every user-supplied value is a bound parameter."""
    sql = _BASE_QUERY.format(p=placeholder)
    params: list = [min_hours, max_hours]
    if user_emails:
        sql += " AND we.user_email IN ({})".format(", ".join([placeholder] * len(user_emails)))
        params.extend(user_emails)
    sql += " ORDER BY we.id"
    return sql, params


def normalize_date(value) -> Optional[str]:
    """Normalize a stored work-entry date to ``YYYY-MM-DD``.

    node-sqlite3 binds JS ``Date`` objects (what Joi produces) as epoch
    milliseconds, while other writers store ISO strings, so accept both.
    """
    if value is None or (isinstance(value, float) and pd.isna(value)):
        return None
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if isinstance(value, (int, float)):
        return datetime.fromtimestamp(value / 1000, tz=timezone.utc).date().isoformat()
    text = str(value).strip()
    if text.isdigit():
        return normalize_date(int(text))
    match = _ISO_DATE_PREFIX.match(text)
    if not match:
        return None
    try:
        return date.fromisoformat(match.group(1)).isoformat()
    except ValueError:
        return None


def _rows_to_frame(rows: Iterable[Sequence]) -> pd.DataFrame:
    return pd.DataFrame([tuple(r) for r in rows], columns=RAW_COLUMNS)


def extract_sqlite(path: str, user_emails: Optional[Sequence[str]] = None) -> pd.DataFrame:
    sql, params = build_query("?", user_emails)
    conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    try:
        return _rows_to_frame(conn.execute(sql, params).fetchall())
    finally:
        conn.close()


def extract_postgres(dsn: str, user_emails: Optional[Sequence[str]] = None) -> pd.DataFrame:
    try:
        import psycopg2  # type: ignore
    except ImportError as exc:  # pragma: no cover - optional dependency
        raise RuntimeError("Install psycopg2-binary to extract from PostgreSQL") from exc
    sql, params = build_query("%s", user_emails)
    conn = psycopg2.connect(dsn)
    try:
        with conn.cursor() as cur:
            cur.execute(sql, params)
            return _rows_to_frame(cur.fetchall())
    finally:
        conn.close()


def extract(db_url: str, user_emails: Optional[Sequence[str]] = None) -> pd.DataFrame:
    """Extract raw rows from ``sqlite:///path`` or ``postgresql://...``."""
    scheme = urlparse(db_url).scheme
    if scheme == "sqlite":
        path = db_url[len("sqlite:///"):] if db_url.startswith("sqlite:///") else urlparse(db_url).path
        return extract_sqlite(path, user_emails)
    if scheme in ("postgres", "postgresql"):
        return extract_postgres(db_url, user_emails)
    raise ValueError(f"Unsupported database URL scheme: {scheme!r}")
