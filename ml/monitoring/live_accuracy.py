"""Pooled COD-13 suggestion-shown vs hours-saved accuracy."""

import argparse
import os
from decimal import ROUND_HALF_UP, Decimal

from monitoring.common import OperatorError, clock, entry_window, failure, publish, synthetic_db, window_args
from monitoring.events import VERSION


def live_accuracy(path, start, end, version):
    start, end = entry_window(start, end, None)
    if not VERSION.fullmatch(version):
        raise ValueError("Invalid model version")
    with synthetic_db(path) as db:
        count, total, within = db.execute(
            """
            SELECT COUNT(*), SUM(error), SUM(error <= ?)
            FROM (
                SELECT ABS(CAST(ROUND(hours * 100) AS INTEGER) -
                           CAST(ROUND(predicted_hours * 100) AS INTEGER)) AS error
                FROM work_entries
                WHERE predicted_hours IS NOT NULL AND prediction_model_version = ?
                AND ml_utc_date(date) BETWEEN ? AND ?
            )
            """,
            (50, version, start, end),
        ).fetchone()

    def ratio(numerator, denominator):
        return float((Decimal(numerator) / denominator).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP))

    return {
        "window_start": start,
        "window_end": end,
        "model_version": version,
        "count": count,
        "mae": ratio(total, count * 100) if count else None,
        "withinHalfHourRate": ratio(within, count) if count else None,
        "toleranceHours": 0.5,
    }


def main():
    parser = argparse.ArgumentParser()
    window_args(parser)
    parser.add_argument("--model-version", required=True)
    args = parser.parse_args()
    try:
        start, end = entry_window(args.start, args.end, clock(args.now))
        publish(live_accuracy(os.environ["ML_MONITOR_DB_PATH"], start, end, args.model_version))
    except OperatorError as exc:
        failure(exc, "synthetic_db_required")
        return 1
    except Exception as exc:
        failure(exc, "Live accuracy failed")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
