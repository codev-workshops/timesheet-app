"""COD-18 gate, reproducibility, lineage, and real serving contract checks."""

import hashlib
import io
import json
import os
import subprocess
import sys
from contextlib import ExitStack
from datetime import datetime, timezone
from fractions import Fraction
from pathlib import Path

import joblib
import pandas as pd
import pytest
from conftest import ML_ROOT, SECRET, auth
from starlette.testclient import TestClient
from timesheet_serving.app import create_app
from timesheet_serving.artifact import bundle_sha256
from timesheet_serving.config import Settings

from monitoring import releases
from monitoring import retrain as gate
from monitoring.common import OperatorError
from monitoring.drift import _tenant_values
from monitoring.releases import Release, Store, rollback
from timesheet_ml.data.pseudonymize import SYNTHETIC_DEV_KEY
from timesheet_ml.training import INPUT_SCHEMA, TenantModel, fit_tenant_models

NOW = datetime(2026, 5, 4, 2, tzinfo=timezone.utc)
ROOT = ML_ROOT.parent
KEYS = {
    "run_at",
    "trigger",
    "decision",
    "reason",
    "candidate_version",
    "candidate_sha256",
    "current_version",
    "current_sha256",
    "dataset_version",
    "dataset_sha256",
    "seed",
    "holdout_start",
    "holdout_end",
    "holdout_count",
    "candidate_mae",
    "current_mae",
}
CANARY = "Jane Synthetic jane@example.com +44 20 7946 0001 42 Main Street GB82WEST12345698765432"


def _bundle(root, means, **overrides):
    root.mkdir(parents=True, exist_ok=True)
    provisional = root / "prepared"
    provisional.mkdir()
    joblib.dump({key: TenantModel(None, value, 0.5) for key, value in means.items()}, provisional / "model.joblib")
    model = (provisional / "model.joblib").read_bytes()
    digest = hashlib.sha256(model).hexdigest()
    version = "cod10-" + digest[:12]
    meta = {
        "version": version,
        "artifact_sha256": digest,
        "dataset_source": "synthetic (seed=42, users=2, days=35)",
        "dataset_version": "v3-test",
        "dataset_sha256": {"train.csv": "0" * 64},
        "python": sys.version.split()[0],
        "sklearn": __import__("sklearn").__version__,
        "feature_schema": {"inputs": INPUT_SCHEMA},
        "interval": {"nominal_coverage": 0.9},
        "split": {"val_start": "2025-01-23", "test_start": "2025-02-03"},
        **overrides,
    }
    data = json.dumps(meta).encode()
    (provisional / "metadata.json").write_bytes(data)
    return provisional.rename(root / version), Release(version, bundle_sha256(model, data))


def _rows(tenant="a", hours=1.10, day="2026-02-01"):
    return {
        **dict.fromkeys(INPUT_SCHEMA),
        "user_key": tenant,
        "date": day,
        "description": "login bug",
        "hours_raw": hours,
        "hours": hours,
    }


@pytest.fixture
def installed(tmp_path):
    store = Store(tmp_path / "operator")
    path, initial = _bundle(tmp_path / "old", {"a": 1.0, "b": 1.0})
    store.install(path, initial)
    store.select(initial)
    return store, initial


def _candidate(monkeypatch, tmp_path, means, rows=None, tamper=False, **metadata):
    path, release = _bundle(tmp_path, means, **metadata)
    if tamper:
        with (path / "metadata.json").open("a") as out:
            out.write(" ")
    if rows is None:
        rows = pd.DataFrame([_rows(), _rows("b", 2)])
    monkeypatch.setattr(gate, "_inputs", lambda *_: (path, release.sha256, rows))
    return release


def test_qe06_qe08_promote_reject_rollback_and_restore(tmp_path, installed, monkeypatch, capsys):
    store, initial = installed
    tracked = ["ml/REPORT.md", "ml/models", "ml/artifacts"]
    before = subprocess.check_output(["git", "status", "--porcelain", "--", *tracked], cwd=ROOT)
    called = []
    with ExitStack() as servers:

        def healthy(expected):
            called.append(expected)
            active = store.current()
            settings = Settings(
                jwt_secret=SECRET,
                pseudonym_key=SYNTHETIC_DEV_KEY,
                model_root=str(store.bundles),
                model_dir=active.version,
                model_sha256=active.sha256,
            )
            client = servers.enter_context(TestClient(create_app(settings, clock=lambda: NOW.timestamp())))
            assert client.get("/health").json()["model_version"] == active.version
            assert client.get("/model-info", headers=auth(now=NOW.timestamp())).json()["checksum"] == active.sha256
            return active.version == expected

        with pytest.raises(OperatorError, match="^no_previous_promoted_bundle$"):
            rollback(store, NOW, healthy)
        b = _candidate(monkeypatch, tmp_path / "b", {"a": 1.25, "b": 2})
        record = gate.retrain(store, 43, "schedule", NOW, healthy)
        assert set(record) == KEYS
        assert record["decision"] == "promoted"
        assert (record["candidate_mae"], record["current_mae"]) == (0.075, 0.55)
        assert store.current() == b
        _candidate(monkeypatch, tmp_path / "c", {"a": 1.25, "b": 3})
        rejected = gate.retrain(store, 43, "manual", NOW, healthy)
        assert rejected["reason"] == "pooled_mae_worse"
        record = rollback(store, NOW, healthy)
        assert record == {
            "run_at": NOW.isoformat(),
            "decision": "rolled_back",
            "reason": "operator_rollback",
            "from_version": b.version,
            "from_sha256": b.sha256,
            "to_version": initial.version,
            "to_sha256": initial.sha256,
        }
        assert called == [b.version, initial.version]
        _candidate(monkeypatch, tmp_path / "d", {"a": 1.25, "b": 2.25})

        def failure_with_canary(version):
            if version != initial.version:
                raise RuntimeError(CANARY)
            return healthy(version)

        record = gate.retrain(store, 43, "manual", NOW, failure_with_canary)
        assert record["decision"] == "promotion_failed" and store.current() == initial
        assert CANARY not in store.records_file.read_text() + capsys.readouterr().err
    assert subprocess.check_output(["git", "status", "--porcelain", "--", *tracked], cwd=ROOT) == before


@pytest.mark.parametrize("operation", ["promote", "rollback"])
@pytest.mark.parametrize("journal_failure", ["unwritable", "fsync"])
def test_qe06_qe08_journal_failure_restores_selection_and_serving(
    operation, journal_failure, tmp_path, installed, monkeypatch, capsys
):
    store, initial = installed
    candidate = _candidate(monkeypatch, tmp_path / "candidate", {"a": 1.25, "b": 2})
    if operation == "rollback":
        assert gate.retrain(store, 43, "manual", NOW, lambda _: True)["decision"] == "promoted"
        original, target = candidate, initial
        main, args, diagnostic = releases.main, ["rollback"], "Release operation failed"
    else:
        original, target = initial, candidate
        main, args, diagnostic = gate.main, ["--trigger", "manual"], "Retrain failed"

    prior_journal = store.records_file.read_bytes() if store.records_file.exists() else b""
    if journal_failure == "fsync":
        fsync = os.fsync
        synced = []

        def fail_first_sync(fd):
            synced.append(store.records_file.read_bytes())
            if len(synced) == 1:
                raise OSError(CANARY)
            fsync(fd)

        monkeypatch.setattr(releases.os, "fsync", fail_first_sync)
        error_type = "OSError"
    elif operation == "promote":
        store.records_file.mkdir()
        error_type = "IsADirectoryError"
    else:
        open_path = Path.open

        def read_only_journal(path, mode="r", *args, **kwargs):
            if path == store.records_file and "a" in mode:
                raise PermissionError(CANARY)
            return open_path(path, mode, *args, **kwargs)

        monkeypatch.setattr(Path, "open", read_only_journal)
        error_type = "PermissionError"

    seen = []
    with ExitStack() as server:

        def restart(version, _port):
            server.close()
            active = store.current()
            settings = Settings(
                jwt_secret=SECRET,
                pseudonym_key=SYNTHETIC_DEV_KEY,
                model_root=str(store.bundles),
                model_dir=active.version,
                model_sha256=active.sha256,
            )
            client = server.enter_context(TestClient(create_app(settings, clock=lambda: NOW.timestamp())))
            health = client.get("/health")
            model_info = client.get("/model-info", headers=auth(now=NOW.timestamp()))
            assert health.status_code == model_info.status_code == 200
            assert health.json()["model_version"] == version
            assert model_info.json()["model_version"] == version
            seen.append(Release(version, model_info.json()["checksum"]))
            return True

        monkeypatch.setattr(gate if operation == "promote" else releases, "wait_for_health", restart)
        monkeypatch.setattr(sys, "argv", ["operator", *args, "--now", NOW.isoformat()])
        monkeypatch.setenv("ML_OPERATOR_STORE", str(store.root))
        assert main() == 1
        assert seen == [target, original]
        assert store.current() == original

    (diagnostic_line,) = capsys.readouterr().err.splitlines()
    assert json.loads(diagnostic_line) == {"exception_type": error_type, "message": diagnostic}
    if journal_failure == "fsync":
        assert len(synced) == 2
        assert synced[0].startswith(prior_journal) and synced[0] != prior_journal
        assert synced[1] == prior_journal
    if store.records_file.is_file():
        assert store.records_file.read_bytes() == prior_journal
    if operation == "rollback":
        assert store.previous(original) == target


@pytest.mark.parametrize("decision", ["rejected", "failed", "promotion_failed"])
def test_qe07_qe08_failed_gate_journal_cannot_change_active_release(decision, tmp_path, installed, monkeypatch, capsys):
    store, initial = installed
    candidate = _candidate(monkeypatch, tmp_path / "candidate", {"a": 1.25, "b": 3 if decision == "rejected" else 2})
    if decision == "failed":

        def fail_inputs(*_):
            raise RuntimeError(CANARY)

        monkeypatch.setattr(gate, "_inputs", fail_inputs)

    attempted = []

    def fail_append(record):
        attempted.append(record["decision"])
        raise OSError(CANARY)

    seen = []

    def healthy(version, _port):
        seen.append(version)
        return version == initial.version

    monkeypatch.setattr(store, "append", fail_append)
    monkeypatch.setattr(gate, "Store", lambda _: store)
    monkeypatch.setattr(gate, "wait_for_health", healthy)
    monkeypatch.setattr(sys, "argv", ["retrain", "--trigger", "manual", "--now", NOW.isoformat()])
    monkeypatch.setenv("ML_OPERATOR_STORE", str(store.root))
    assert gate.main() == 1
    assert attempted == [decision]
    assert store.current() == initial
    assert seen == ([candidate.version, initial.version] if decision == "promotion_failed" else [])
    errors = capsys.readouterr().err
    assert CANARY not in errors
    assert json.loads(errors.splitlines()[-1]) == {"exception_type": "OSError", "message": "Retrain failed"}


@pytest.mark.parametrize(
    ("means", "days", "artifact", "reason"),
    [
        ({"a": 1, "b": 1}, None, {}, "pooled_mae_tied"),
        ({"a": 1, "b": 0.25}, None, {}, "pooled_mae_worse"),
        ({"a": 1.25, "b": 2}, [], {}, "holdout_empty"),
        ({"a": 1.25, "b": 2}, ["2025-01-01", "2026-02-01"], {}, "holdout_overlaps_training"),
        ({"a": 1.25, "b": 2}, ["2025-01-27", "2026-02-01"], {}, "holdout_overlaps_training"),
        ({"a": 1.25}, None, {}, "missing_tenant_metric"),
        ({"a": 1.25, "b": 2}, None, {"tamper": True}, "candidate_artifact_invalid"),
        ({"a": 1.25, "b": 2}, None, {"python": "0.0.0"}, "candidate_artifact_invalid"),
        ({"a": 1.25, "b": 2}, None, {"sklearn": "0.0.0"}, "candidate_artifact_invalid"),
        ({"a": 1.25, "b": 2}, None, {"dataset_source": "real " + CANARY}, "candidate_artifact_invalid"),
    ],
)
def test_qe07_rejected_artifacts_and_holdout(tmp_path, installed, monkeypatch, means, days, artifact, reason):
    store, initial = installed
    rows = None if days is None else pd.DataFrame([_rows(user, 2, day) for user, day in zip("ab", days)])
    _candidate(monkeypatch, tmp_path / "candidate", means, rows, **artifact)
    record = gate.retrain(store, 43, "manual", NOW, lambda _: pytest.fail("rejected bundle must not restart"))
    assert (record["decision"], record["reason"]) == ("rejected", reason)
    assert store.current() == initial
    assert CANARY not in store.records_file.read_text()


def test_qe07_qe12_unrounded_tenant_gate_and_fixed_failure(installed, monkeypatch, capsys):
    current = gate.Scores(Fraction(1), {"a": Fraction(1), "b": Fraction(1)})
    gate._gate(current, gate.Scores(Fraction(9, 10), {"a": Fraction(105, 100), "b": Fraction(1, 2)}), {"a", "b"})
    with pytest.raises(gate.Rejected, match="^tenant_mae_regression$"):
        gate._gate(
            current, gate.Scores(Fraction(9, 10), {"a": Fraction(10501, 10000), "b": Fraction(1, 2)}), {"a", "b"}
        )
    gate._gate(current, gate.Scores(Fraction(99999, 100000), current.tenants), {"a", "b"})

    def fail(*_):
        raise RuntimeError(CANARY)

    monkeypatch.setattr(gate, "_inputs", fail)
    monkeypatch.setenv("ML_OPERATOR_TOKEN", "synthetic-test-secret-that-must-not-log")
    store, initial = installed
    record = gate.retrain(store, 43, "manual", NOW, fail)
    assert (record["decision"], record["reason"]) == ("failed", "retrain_failed")
    assert store.current() == initial
    assert capsys.readouterr().err == '{"exception_type":"RuntimeError","message":"Retrain failed"}\n'
    assert all(value not in store.records_file.read_text() for value in (CANARY, os.environ["ML_OPERATOR_TOKEN"]))


def test_qe08_waits_for_matching_version_until_120_seconds(monkeypatch):
    elapsed = 0.0

    class Response(io.StringIO):
        status = 200

    class Opener:
        def open(self, url, timeout):
            assert url == "http://127.0.0.1:8000/health" and 0 < timeout <= 1
            return Response('{"model_version":"previous"}')

    def sleep(seconds):
        nonlocal elapsed
        elapsed += seconds

    monkeypatch.setattr(releases, "build_opener", lambda _: Opener())
    assert not releases.wait_for_health("candidate", 8000, monotonic=lambda: elapsed, sleep=sleep)
    assert elapsed == 120


def test_qe09_two_clean_processes_and_workflow_triggers(tmp_path):
    workflow = (ROOT / ".github/workflows/ml-retrain.yml").read_text()
    assert "cron: '0 2 * * 1'" in workflow and "workflow_dispatch:" in workflow
    assert "github.event_name == 'schedule' && 'schedule' || 'manual'" in workflow
    assert 'python monitoring/retrain.py --trigger "$TRIGGER"' in workflow
    old_path, initial = _bundle(tmp_path / "initial", {"a": 1.0, "b": 1.0})
    pins = []
    for trigger in ("schedule", "manual"):
        root = tmp_path / trigger
        store = Store(root)
        store.install(old_path, initial)
        store.select(initial)
        env = {**os.environ, "PYTHONPATH": ".:serving", "ML_OPERATOR_STORE": str(root)}
        result = subprocess.run(
            [sys.executable, "monitoring/retrain.py", "--trigger", trigger, "--now", NOW.isoformat()],
            env=env,
            cwd=ML_ROOT,
            capture_output=True,
            text=True,
            timeout=90,
        )
        assert result.returncode == 0, result.stderr
        record = json.loads(store.records_file.read_text())
        assert record["trigger"] == trigger and record["run_at"] == NOW.isoformat()
        assert record["reason"] == "missing_tenant_metric"
        assert record["dataset_sha256"] and record["holdout_start"] > "2025-03-31"
        pins.append((record["candidate_version"], record["candidate_sha256"], record["decision"]))
    assert pins[0] == pins[1]


def test_qe10_other_tenant_and_holdout_cannot_change_fit_or_calibration():
    train = pd.DataFrame([_rows(tenant, hours) for tenant in "ab" for hours in [1, 1.25, 2]])
    validation = pd.DataFrame([_rows(tenant, 1.5) for tenant in "ab"])
    changed = train.copy()
    changed.loc[changed.user_key == "a", "hours"] = 12
    original, _ = fit_tenant_models(train, validation, 42)
    revised, _ = fit_tenant_models(changed, validation, 42)
    holdout = pd.DataFrame([_rows("a", 2), _rows("b", 2)])
    assert (
        gate.score(type("Model", (), {"models": original}), holdout).tenants["b"]
        == (gate.score(type("Model", (), {"models": revised}), holdout).tenants["b"])
    )
    for models in (original, revised):
        assert models["b"] == TenantModel(None, 4.25 / 3, 0)
    original_b, revised_b = io.BytesIO(), io.BytesIO()
    joblib.dump(original["b"], original_b)
    joblib.dump(revised["b"], revised_b)
    assert original_b.getvalue() == revised_b.getvalue()
    b = train[train.user_key == "b"]
    b_live = pd.concat([b] * 20)
    assert _tenant_values(b, b, b_live) == _tenant_values(changed[changed.user_key == "b"], b, b_live)
    before = original.copy()
    holdout.loc[holdout.user_key == "a", "hours_raw"] = 24
    gate.score(type("Model", (), {"models": original}), holdout)
    assert original == before
