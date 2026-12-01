"""COD-18 offline monitoring checks (all SQLite and log contents are synthetic)."""

import json
import math
import os
import sqlite3
import time
from contextlib import closing
from datetime import datetime, timedelta, timezone
from fractions import Fraction
from types import SimpleNamespace

import pandas as pd
import pytest
from timesheet_serving.artifact import bundle_sha256

from monitoring import drift as drift_job
from monitoring.common import OperatorError, entry_window
from monitoring.events import API_ROUTE, serving_metrics
from monitoring.live_accuracy import live_accuracy
from monitoring.observability import evaluate_alerts
from monitoring.sinks import Sinks
from timesheet_ml.data.pseudonymize import SYNTHETIC_DEV_KEY
from timesheet_ml.data.synthetic import SyntheticConfig, write_sqlite
from timesheet_ml.training import run

NOW = datetime(2024, 3, 1, tzinfo=timezone.utc)
VERSION = "cod10-123456789abc"
OTHER = "cod10-123456789abd"
CANARY = "Jane Synthetic canary@example.com +44 20 7946 0001 42 Main Street GB82WEST12345698765432"


def _line(offset, status, latency, api=False):
    values = {"timestamp": (NOW + timedelta(seconds=offset)).isoformat(), "status": status, "route": "/predict"}
    if api:
        values.update(modelVersion=VERSION, latencyMs=latency, requestId=CANARY, route=CANARY)
    else:
        values.update(model_version=VERSION, latency_ms=latency, request_id=CANARY)
    return json.dumps(values)


def test_qe01_sanitized_fixed_window_metrics():
    status = (200, 400, 429, 500, 503)
    service = [_line(i * 20, code, (i + 1) * 10) for i, code in enumerate(status)]
    api = [_line(i * 20, code, (i + 1) * 100, api=True) for i, code in enumerate(status)]
    service += [_line(300, 200, 1), "not json", _line(10, 200, float("nan"))]
    report = serving_metrics(service, api, NOW)
    overall = [metric for metric in report["metrics"] if metric["status_class"] == "all"]
    assert [(metric["series"], metric["route"]) for metric in overall] == [("api", API_ROUTE), ("service", "/predict")]
    for metric in overall:
        assert [
            metric[key] for key in ("requests_total", "error_rate", "rate_limited_total", "client_error_total")
        ] == [5, 0.4, 1, 1]
    assert [metric["latency_ms"] for metric in overall] == [
        {"p50": 300, "p95": 500, "p99": 500},
        {"p50": 30, "p95": 50, "p99": 50},
    ]
    assert CANARY not in str(report)
    assert serving_metrics(service, api, NOW + timedelta(minutes=5))["metrics"][0]["requests_total"] == 1


def _feedback(path, rows, marked=True):
    with closing(sqlite3.connect(path)) as db, db:
        if marked:
            db.execute("CREATE TABLE ml_synthetic_marker (seed)")
        db.execute("CREATE TABLE work_entries (date, hours, predicted_hours, prediction_model_version)")
        db.executemany("INSERT INTO work_entries VALUES (?, ?, ?, ?)", rows)


def test_qe03_live_accuracy_half_up_and_synthetic_guard(tmp_path):
    day = "2024-02-29"
    rows = [(day, 2 + delta, 2, VERSION) for delta in (0, 0.5, 0.75)]
    rows.extend([(day, 20, None, VERSION), (day, 5, 2, OTHER), ("2024-03-01", 10, 2, VERSION)])
    path = tmp_path / "feedback.db"
    _feedback(path, rows)
    expected = {
        "window_start": day,
        "window_end": day,
        "model_version": VERSION,
        "count": 3,
        "mae": 0.4167,
        "withinHalfHourRate": 0.6667,
        "toleranceHours": 0.5,
    }
    assert live_accuracy(path, day, day, VERSION) == expected
    assert live_accuracy(path, day, day, OTHER)["count"] == 1
    empty = live_accuracy(path, "2024-01-01", "2024-02-28", VERSION)
    assert (empty["count"], empty["mae"], empty["withinHalfHourRate"]) == (0, None, None)
    shuffled = tmp_path / "shuffled.db"
    _feedback(shuffled, list(reversed(rows)))
    assert live_accuracy(shuffled, day, day, VERSION) == expected
    rounding = tmp_path / "rounding.db"
    _feedback(rounding, [(day, 1, 1, VERSION)] * 7 + [(day, 1.01, 1, VERSION), (day, 1.51, 1, OTHER)])
    assert live_accuracy(rounding, day, day, VERSION)["mae"] == 0.0013
    assert live_accuracy(rounding, day, day, OTHER)["withinHalfHourRate"] == 0
    _feedback(tmp_path / "unmarked.db", rows, marked=False)
    with pytest.raises(OperatorError, match="^synthetic_db_required$"):
        live_accuracy(tmp_path / "unmarked.db", day, day, VERSION)


def _data(count, hours=1, description="bug", tenant="a"):
    return pd.DataFrame({"hours": [hours] * count, "description": [description] * count, "user_key": [tenant] * count})


def test_qe04_qe05_drift_thresholds_and_shape(monkeypatch):
    assert drift_job.hours_psi([1] * 50, [1] * 50) == 0
    p, q = (0.0001 / 1.0006, 1.0001 / 1.0006)
    assert drift_job.hours_psi([1] * 50, [9] * 50) == pytest.approx(2 * (q - p) * math.log(q / p))
    model = SimpleNamespace(version=VERSION, models={"a": {}, "b": {}, "c": {}})
    baseline = pd.concat([_data(50, tenant=user) for user in model.models])
    live = pd.concat(
        [
            _data(45),
            _data(5, description="dashboard"),
            _data(49, tenant="b"),
            _data(50, tenant="c", description=""),
            _data(50, tenant="d"),
        ]
    )
    monkeypatch.setattr(drift_job, "hours_psi", lambda *_: 0.2)
    report = drift_job._summarize(model, baseline, baseline, live, "2024-02-28", "2024-02-29")
    assert set(report) == {
        "window_start",
        "window_end",
        "model_version",
        "tenants_evaluated",
        "tenants_insufficient",
        "tenants_unseen",
        "hours_psi",
        "vocab_oov_rate_delta",
        "alerts",
    }
    assert [report[k] for k in ("tenants_evaluated", "tenants_insufficient", "tenants_unseen")] == [1, 2, 1]
    assert report["alerts"] == [
        {"metric": "hours_psi", "value": 0.2, "threshold": 0.2},
        {"metric": "vocab_oov_rate_delta", "value": 0.1, "threshold": 0.1},
    ]
    monkeypatch.setattr(drift_job, "hours_psi", lambda *_: 0.199999)
    near = pd.concat([_data(91), _data(9, description="dashboard")])
    assert drift_job._summarize(model, baseline, baseline, near, "x", "y")["alerts"] == []
    assert drift_job._tenant_values(_data(100), _data(100), near)[1] == Fraction(9, 100)


def _pin(bundle):
    return bundle_sha256((bundle / "model.joblib").read_bytes(), (bundle / "metadata.json").read_bytes())


def test_qe04_qe05_verified_baseline_and_scrubbed_live(tmp_path, monkeypatch):
    monkeypatch.setenv("TIMESHEET_ML_PSEUDONYM_KEY", SYNTHETIC_DEV_KEY)
    config = SyntheticConfig(n_users=1, n_days=80)
    bundle = run(
        config.seed,
        tmp_path,
        tmp_path / "report",
        synthetic=config,
        val_start="2025-02-24",
        test_start="2025-03-10",
        dataset_dir=tmp_path / "data",
    )
    dbfile = tmp_path / "live.db"
    write_sqlite(str(dbfile), config)
    with closing(sqlite3.connect(dbfile)) as db, db:
        db.execute("UPDATE work_entries SET description = ?", (CANARY,))
    meta_file = bundle / "metadata.json"
    original = json.loads(meta_file.read_text())
    pin = _pin(bundle)
    args = (dbfile, str(tmp_path), bundle.name)
    window = (SYNTHETIC_DEV_KEY, "2025-01-06", "2025-03-31")
    report = drift_job.drift(*args, pin, *window)
    assert report["tenants_evaluated"] == 1
    assert all(
        canary not in json.dumps(report)
        for canary in (
            "Jane Synthetic",
            "canary@example.com",
            "+44 20 7946 0001",
            "42 Main Street",
            "GB82WEST12345698765432",
        )
    )
    scrubbed = drift_job._read_live(dbfile, *window[1:], window[0])
    assert "<EMAIL>" in scrubbed.description.iloc[0]
    assert "canary@example.com" not in scrubbed.description.iloc[0]
    with closing(sqlite3.connect(dbfile)) as db, db:
        db.execute("DROP TABLE ml_synthetic_marker")
    with pytest.raises(OperatorError, match="^synthetic_db_required$"):
        drift_job.drift(*args, pin, *window)
    hashes = original.pop("dataset_sha256")
    meta_file.write_text(json.dumps(original))
    for digest in (pin, _pin(bundle)):
        with pytest.raises(OperatorError, match="^baseline_unverified$"):
            drift_job.drift(*args, digest, *window)
    hashes["train.csv"] = "0" * 64
    meta_file.write_text(json.dumps({**original, "dataset_sha256": hashes}))
    with pytest.raises(OperatorError, match="^baseline_mismatch$"):
        drift_job.drift(*args, _pin(bundle), *window)


def test_qe11_utc_and_alert_boundaries(tmp_path, monkeypatch):
    rows = [
        ("2023-12-31", 1, 1, VERSION),
        ("2024-01-01T01:00:00+02:00", 1, 1, VERSION),
        (int(datetime(2024, 2, 29, tzinfo=timezone.utc).timestamp() * 1000), 1, 1, VERSION),
        ("2024-03-01", 1, 1, VERSION),
    ]
    path = tmp_path / "dates.db"
    _feedback(path, rows)
    original = os.environ.get("TZ")
    try:
        for tz in ("Asia/Colombo", "America/New_York"):
            monkeypatch.setenv("TZ", tz)
            time.tzset()
            assert [
                live_accuracy(path, day, day, VERSION)["count"]
                for day in ("2023-12-31", "2024-01-01", "2024-02-29", "2024-03-01")
            ] == [2, 0, 1, 1]
            assert entry_window(None, None, NOW) == ("2024-02-23", "2024-02-29")
    finally:
        if original is None:
            monkeypatch.delenv("TZ")
        else:
            monkeypatch.setenv("TZ", original)
        time.tzset()
    sample = {
        "series": "service",
        "status_class": "all",
        "requests_total": 20,
        "error_rate": 0.05,
        "latency_ms": {"p95": 100},
    }
    serving = {
        "metrics": [sample],
        "window_start": NOW.isoformat(),
        "window_end": (NOW + timedelta(minutes=15)).isoformat(),
    }
    accuracy = {"mae": 1, "count": 30}
    assert evaluate_alerts(serving, accuracy, 0.8, {"alerts": [{}]}, [], NOW, NOW) == [
        "drift",
        "live_mae",
        "service_error_rate",
        "service_p95",
    ]
    sample.update(requests_total=19, latency_ms={"p95": 99.99})
    assert not evaluate_alerts(serving, {**accuracy, "count": 29}, 0.8, None, [], NOW, NOW)
    sample.update(requests_total=20, error_rate=0.04999)
    assert not evaluate_alerts(serving, {**accuracy, "mae": 0.9999}, 0.8, None, [], NOW, NOW)
    for decision in ("failed", "promotion_failed"):
        record = {"decision": decision, "run_at": NOW.isoformat()}
        assert evaluate_alerts({}, None, None, None, [record], NOW + timedelta(hours=191), NOW) == ["retrain_failure"]
        assert evaluate_alerts({}, None, None, None, [record], NOW + timedelta(hours=192), NOW) == [
            "retrain_failure",
            "stale_gate",
        ]


def test_qe12_local_sink_purges_older_than_30_days(tmp_path):
    sinks = Sinks(tmp_path)
    cutoff = NOW - timedelta(days=30)
    for name in ("metrics", "logs"):
        sinks.append(name, {"test": "removed"}, cutoff - timedelta(microseconds=1))
        sinks.append(name, {"test": "kept"}, cutoff)
    sinks.purge(NOW)
    for name in ("metrics", "logs"):
        assert [json.loads(line)["value"] for line in (sinks.root / f"{name}.jsonl").read_text().splitlines()] == [
            {"test": "kept"}
        ]
