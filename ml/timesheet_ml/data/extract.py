"""Parameterized export of ``work_entries`` joined with ``clients``."""

from __future__ import annotations

import re
import sqlite3
from datetime import date, datetime, timezone
from typing import Callable, Optional, Sequence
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
IDENTIFIER_COLUMNS = ["client_id", "client_name", "client_email", "user_email"]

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

# Written by ``synthetic.write_sqlite``; a database without it is treated as real data.
SYNTHETIC_MARKER_TABLE = "ml_synthetic_marker"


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
        sql += " AND LOWER(we.user_email) IN ({})".format(", ".join([placeholder] * len(user_emails)))
        params.extend(e.strip().lower() for e in user_emails)
    sql += " ORDER BY we.id"
    return sql, params


def build_identifier_query(placeholder: str, user_emails: Optional[Sequence[str]] = None) -> tuple[str, list]:
    """Every client in scope, whether or not it has entries, so the vocabulary doesn't depend on entry rows."""
    sql = "SELECT c.id, c.name, c.email, c.user_email FROM clients c"
    params: list = []
    if user_emails:
        sql += " WHERE LOWER(c.user_email) IN ({})".format(", ".join([placeholder] * len(user_emails)))
        params.extend(e.strip().lower() for e in user_emails)
    return sql + " ORDER BY c.id", params


def normalize_date(value) -> Optional[str]:
    """Normalize a stored work-entry date to ``YYYY-MM-DD``.

    node-sqlite3 binds JS ``Date`` objects (what Joi produces) as epoch
    milliseconds, while other writers store ISO strings, so accept both.
    """
    if value is None or (isinstance(value, float) and pd.isna(value)):
        return None
    if isinstance(value, datetime):
        if value.tzinfo is not None:
            value = value.astimezone(timezone.utc)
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
    if len(text) > 10:
        try:
            parsed = datetime.fromisoformat(text)
        except ValueError:
            parsed = None
        # Timestamps with an offset are reduced to their UTC date, like epoch values.
        if parsed is not None and parsed.tzinfo is not None:
            return parsed.astimezone(timezone.utc).date().isoformat()
    try:
        return date.fromisoformat(match.group(1)).isoformat()
    except ValueError:
        return None


def _sqlite_path(db_url: str) -> str:
    return db_url[len("sqlite:///") :] if db_url.startswith("sqlite:///") else urlparse(db_url).path


def is_synthetic_source(db_url: str) -> bool:
    """True only for a SQLite file written by the synthetic generator."""
    if urlparse(db_url).scheme != "sqlite":
        return False
    conn = sqlite3.connect(f"file:{_sqlite_path(db_url)}?mode=ro", uri=True)
    try:
        row = conn.execute(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?", (SYNTHETIC_MARKER_TABLE,)
        ).fetchone()
        return bool(row and row[0])
    finally:
        conn.close()


def _run(db_url: str, build: Callable[[str], tuple[str, list]], columns: Sequence[str]) -> pd.DataFrame:
    scheme = urlparse(db_url).scheme
    if scheme == "sqlite":
        sql, params = build("?")
        conn = sqlite3.connect(f"file:{_sqlite_path(db_url)}?mode=ro", uri=True)
        try:
            rows = conn.execute(sql, params).fetchall()
        finally:
            conn.close()
    elif scheme in ("postgres", "postgresql"):
        try:
            import psycopg2  # type: ignore
        except ImportError as exc:  # pragma: no cover - optional dependency
            raise RuntimeError("Install psycopg2-binary to extract from PostgreSQL") from exc
        sql, params = build("%s")
        conn = psycopg2.connect(db_url)
        try:
            with conn.cursor() as cur:
                cur.execute(sql, params)
                rows = cur.fetchall()
        finally:
            conn.close()
    else:
        raise ValueError(f"Unsupported database URL scheme: {scheme!r}")
    return pd.DataFrame([tuple(r) for r in rows], columns=list(columns))


def extract(db_url: str, user_emails: Optional[Sequence[str]] = None) -> pd.DataFrame:
    """Extract raw rows from ``sqlite:///path`` or ``postgresql://...``."""
    return _run(db_url, lambda p: build_query(p, user_emails), RAW_COLUMNS)


def extract_identifiers(db_url: str, user_emails: Optional[Sequence[str]] = None) -> pd.DataFrame:
    """Client names/contact emails and owners in scope: the scrub vocabulary, never exported."""
    return _run(db_url, lambda p: build_identifier_query(p, user_emails), IDENTIFIER_COLUMNS)
