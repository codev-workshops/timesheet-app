import argparse
import json
import os
import sqlite3
import sys
from contextlib import closing, contextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

from timesheet_ml.data.extract import SYNTHETIC_MARKER_TABLE, normalize_date


class OperatorError(Exception):
    pass


def utc_time(text):
    stamp = datetime.fromisoformat(text)
    if stamp.tzinfo is None:
        raise ValueError("UTC offset required")
    return stamp.astimezone(timezone.utc)


def clock(text=None):
    return utc_time(text) if text else datetime.now(timezone.utc)


def entry_window(start, end, now):
    if not start and not end:
        today = now.astimezone(timezone.utc).date()
        return str(today - timedelta(days=7)), str(today - timedelta(days=1))
    if not start or not end or date.fromisoformat(start).isoformat() != start:
        raise ValueError("Invalid entry window")
    if date.fromisoformat(end).isoformat() != end or start > end:
        raise ValueError("Invalid entry window")
    return start, end


def window_args(parser: argparse.ArgumentParser):
    parser.add_argument("--start")
    parser.add_argument("--end")
    parser.add_argument("--now", help="ISO-8601 clock override with offset")


@contextmanager
def synthetic_db(path):
    with closing(sqlite3.connect(Path(path).resolve().as_uri() + "?mode=ro", uri=True)) as db:
        # Check the marker and read the data under one read-only snapshot.
        db.execute("BEGIN")
        if (
            db.execute(
                "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", (SYNTHETIC_MARKER_TABLE,)
            ).fetchone()
            is None
        ):
            raise OperatorError("synthetic_db_required")
        db.create_function("ml_utc_date", 1, normalize_date, deterministic=True)
        yield db


def emit(value, file=None):
    print(json.dumps(value, allow_nan=False, separators=(",", ":")), file=file)


def publish(value):
    root = os.environ.get("ML_OPERATOR_STORE")
    if root:
        from monitoring.sinks import Sinks

        path = Path(root).resolve()
        if path.is_relative_to(Path(__file__).resolve().parents[2]):
            raise OperatorError("external_operator_storage_required")
        sinks = Sinks(path)
        now = clock()
        sinks.purge(now)
        sinks.append("metrics", value, now)
    emit(value)


def failure(exc, message):
    emit({"exception_type": type(exc).__name__, "message": message}, file=sys.stderr)
