"""Dashboard and alert definitions for the local synthetic harness."""

import argparse
import json
from datetime import timedelta
from decimal import Decimal
from pathlib import Path

from monitoring.common import clock, failure, publish, utc_time

DASHBOARD = {
    "request_window_minutes": 5,
    "panels": (
        ("Requests (count)", "requests_total"),
        ("Rate-limited requests (count)", "rate_limited_total"),
        ("Other client errors (count)", "client_error_total"),
        ("Server error rate (fraction)", "error_rate"),
        ("Request p50/p95/p99 (ms)", "latency_ms"),
        ("Prediction distribution (hours; count per bucket)", "buckets"),
        ("Prediction feedback pairs (count)", "count"),
        ("Live MAE (hours)", "mae"),
        ("Live within half hour (fraction)", "withinHalfHourRate"),
        ("Hours drift PSI (unitless)", "hours_psi"),
        ("Vocabulary drift delta (fraction)", "vocab_oov_rate_delta"),
        (
            "Evaluated, insufficient and unseen tenants (counts)",
            "tenants_evaluated,tenants_insufficient,tenants_unseen",
        ),
    ),
}

ALERTS = {
    "service_error_rate": {"window_minutes": 15, "threshold": 0.05, "minimum": 20},
    "service_p95": {"window_minutes": 15, "threshold": 100},
    "live_mae": {"multiplier": "1.25", "minimum": 30},
    "drift": {},
    "retrain_failure": {"decisions": ("failed", "promotion_failed")},
    "stale_gate": {"days": 8},
}


def evaluate_alerts(serving, accuracy, offline_mae, drift, records, now, initialized_at):
    fired = set()
    if serving and utc_time(serving["window_end"]) - utc_time(serving["window_start"]) == timedelta(
        minutes=ALERTS["service_error_rate"]["window_minutes"]
    ):
        for sample in serving["metrics"]:
            if sample["series"] != "service" or sample["status_class"] != "all":
                continue
            error_rate = ALERTS["service_error_rate"]
            if sample["requests_total"] >= error_rate["minimum"] and sample["error_rate"] >= error_rate["threshold"]:
                fired.add("service_error_rate")
            if sample["latency_ms"]["p95"] >= ALERTS["service_p95"]["threshold"]:
                fired.add("service_p95")
    if accuracy and offline_mae is not None:
        config = ALERTS["live_mae"]
        if accuracy["count"] >= config["minimum"] and Decimal(str(accuracy["mae"])) >= (
            Decimal(config["multiplier"]) * Decimal(str(offline_mae))
        ):
            fired.add("live_mae")
    if drift and drift["alerts"]:
        fired.add("drift")
    completed = [record for record in records if record["decision"] != "rolled_back"]
    latest = max(completed, key=lambda record: utc_time(record["run_at"]), default=None)
    if latest and latest["decision"] in ALERTS["retrain_failure"]["decisions"]:
        fired.add("retrain_failure")
    last_record = utc_time(latest["run_at"]) if latest else initialized_at
    if now - last_record >= timedelta(days=ALERTS["stale_gate"]["days"]):
        fired.add("stale_gate")
    return sorted(fired)


def main():
    parser = argparse.ArgumentParser()
    for arg in ("serving", "accuracy", "drift", "records"):
        parser.add_argument(f"--{arg}", type=Path)
    parser.add_argument("--offline-mae", type=Decimal)
    parser.add_argument("--initialized-at", required=True)
    parser.add_argument("--now")
    args = parser.parse_args()

    def read(path):
        return json.loads(path.read_text()) if path else None

    try:
        records = [json.loads(line) for line in args.records.read_text().splitlines()] if args.records else []
        publish(
            evaluate_alerts(
                read(args.serving),
                read(args.accuracy),
                args.offline_mae,
                read(args.drift),
                records,
                clock(args.now),
                utc_time(args.initialized_at),
            )
        )
    except Exception as exc:
        failure(exc, "Alert evaluation failed")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
