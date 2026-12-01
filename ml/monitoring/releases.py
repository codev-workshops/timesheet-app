"""Local synthetic release store and loopback serving supervisor."""

import argparse
import fcntl
import json
import os
import shutil
import signal
import subprocess
import sys
import time
from contextlib import contextmanager
from dataclasses import asdict, dataclass
from pathlib import Path
from threading import Thread
from urllib.request import ProxyHandler, build_opener

from timesheet_serving.artifact import METADATA_FILE, MODEL_FILE, load_artifact

from monitoring.common import OperatorError, clock, failure
from monitoring.events import VERSION, _event
from monitoring.sinks import Sinks

HEALTH_TIMEOUT_S = 120


@dataclass(frozen=True)
class Release:
    version: str
    sha256: str


class Store:
    def __init__(self, root):
        self.root = Path(root).resolve()
        if self.root.is_relative_to(Path(__file__).resolve().parents[2]):
            raise OperatorError("external_operator_storage_required")
        self.bundles = self.root / "bundles"
        self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.bundles.mkdir(exist_ok=True, mode=0o700)
        self.active_file = self.root / "active.json"
        self.records_file = self.root / "gates.jsonl"

    def load(self, release):
        if not VERSION.fullmatch(release.version):
            raise ValueError("Invalid release version")
        model = load_artifact(str(self.bundles), release.version, release.sha256)
        if model.version != release.version:
            raise ValueError("Invalid release version")
        return model

    def install(self, bundle, release):
        target = self.bundles / release.version
        if not target.exists():
            pending = self.bundles / ".pending"
            pending.mkdir(mode=0o700)
            try:
                for file in (MODEL_FILE, METADATA_FILE):
                    shutil.copyfile(bundle / file, pending / file)
                load_artifact(str(self.bundles), pending.name, release.sha256)
                pending.rename(target)
            finally:
                if pending.exists():
                    shutil.rmtree(pending)
        self.load(release)

    def current(self):
        return Release(**json.loads(self.active_file.read_text()))

    def select(self, release):
        pending = self.root / ".active.tmp"
        pending.write_text(json.dumps(asdict(release)) + "\n")
        pending.replace(self.active_file)

    @contextmanager
    def locked(self):
        with (self.root / ".lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            yield

    def append(self, record):
        entry = (json.dumps(record, allow_nan=False) + "\n").encode()
        with self.records_file.open("ab", buffering=0) as records:
            offset = records.seek(0, os.SEEK_END)
            try:
                if records.write(entry) != len(entry):
                    raise OSError("Incomplete release journal append")
                os.fsync(records.fileno())
            except Exception:
                try:
                    records.truncate(offset)
                    os.fsync(records.fileno())
                except OSError as exc:
                    failure(exc, "Release journal recovery failed")
                raise

    def previous(self, current):
        lineage = []
        if self.records_file.exists():
            with self.records_file.open() as records:
                for line in records:
                    row = json.loads(line)
                    if row["decision"] == "promoted":
                        lineage.append(Release(row["current_version"], row["current_sha256"]))
                        tip = Release(row["candidate_version"], row["candidate_sha256"])
                    elif row["decision"] == "rolled_back":
                        tip = Release(row["to_version"], row["to_sha256"])
                        if not lineage or tip != lineage.pop():
                            raise OperatorError("invalid_release_lineage")
        if not lineage:
            raise OperatorError("no_previous_promoted_bundle")
        if tip != current:
            raise OperatorError("invalid_release_lineage")
        return lineage[-1]


def wait_for_health(version, port, *, timeout=HEALTH_TIMEOUT_S, monotonic=time.monotonic, sleep=time.sleep):
    end = monotonic() + timeout
    opener = build_opener(ProxyHandler({}))
    while (remaining := end - monotonic()) > 0:
        try:
            with opener.open(f"http://127.0.0.1:{port}/health", timeout=min(1, remaining)) as response:
                body = json.load(response)
                if (
                    response.status == 200
                    and isinstance(body, dict)
                    and body.get("model_version") == version
                    and monotonic() <= end
                ):
                    return True
        except (OSError, ValueError):
            pass
        sleep(max(0, min(0.1, end - monotonic())))
    return False


def change_release(store, current, target, healthy):
    store.select(target)
    try:
        if healthy(target.version):
            return True
    except Exception as exc:
        failure(exc, "Candidate health check failed")
    restore_release(store, current, healthy)
    return False


def restore_release(store, current, healthy):
    store.select(current)
    try:
        if not healthy(current.version):
            raise OperatorError("prior_release_unhealthy")
    except Exception as exc:
        failure(exc, "Prior release health check failed")


def journal_transition(store, current, record, healthy):
    try:
        store.append(record)
    except Exception:
        try:
            restore_release(store, current, healthy)
        except Exception as exc:
            failure(exc, "Prior release selection restore failed")
        raise


def rollback(store, now, healthy):
    with store.locked():
        current = store.current()
        prior = store.previous(current)
        store.load(prior)
        if not change_release(store, current, prior, healthy):
            raise OperatorError("rollback_health_check_failed")
        record = {
            "run_at": now.isoformat(),
            "decision": "rolled_back",
            "reason": "operator_rollback",
            "from_version": current.version,
            "from_sha256": current.sha256,
            "to_version": prior.version,
            "to_sha256": prior.sha256,
        }
        journal_transition(store, current, record, healthy)
        return record


def _stop(child):
    if child is not None:
        child.terminate()
        try:
            child.wait(timeout=5)
        except subprocess.TimeoutExpired:
            child.kill()
            child.wait()


def _capture_logs(stream, sinks):
    try:
        with stream:
            for line in stream:
                if _event(line, "service") is not None:
                    row = json.loads(line)
                    fields = ("timestamp", "route", "model_version", "status", "latency_ms")
                    sinks.append("logs", {name: row[name] for name in fields}, clock())
    except Exception as exc:
        failure(exc, "Serving log capture failed")


def _serve(store, port):

    def stop(_signum, _frame):
        raise SystemExit

    signal.signal(signal.SIGTERM, stop)
    child, live, capture = None, None, None
    sinks = Sinks(store.root)
    next_purge = 0
    try:
        while True:
            if time.monotonic() >= next_purge:
                sinks.purge(clock())
                next_purge = time.monotonic() + 60
            desired = store.current()
            if desired != live:
                _stop(child)
                if capture is not None:
                    capture.join()
                live = desired
                child = subprocess.Popen(
                    [sys.executable, "-m", "timesheet_serving"],
                    env={
                        **os.environ,
                        "ML_MODEL_ROOT": str(store.bundles),
                        "ML_MODEL_DIR": live.version,
                        "ML_MODEL_SHA256": live.sha256,
                        "ML_SERVING_HOST": "127.0.0.1",
                        "ML_SERVING_PORT": str(port),
                        "PYTHONPATH": os.pathsep.join(
                            str(Path(__file__).resolve().parents[1] / part) for part in (".", "serving")
                        ),
                    },
                    stdout=subprocess.PIPE,
                    text=True,
                    stderr=subprocess.DEVNULL,
                )
                capture = Thread(target=_capture_logs, args=(child.stdout, sinks), daemon=True)
                capture.start()
            time.sleep(0.1)
    finally:
        _stop(child)
        if capture is not None:
            capture.join()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=("init", "serve", "rollback"))
    parser.add_argument("--now")
    args = parser.parse_args()
    try:
        os.umask(0o077)
        store = Store(os.environ["ML_OPERATOR_STORE"])
        port = int(os.environ.get("ML_HARNESS_PORT", "8000"))
        if args.action == "init":
            with store.locked():
                if store.active_file.exists():
                    raise OperatorError("operator_store_already_initialized")
                root = Path(os.environ["ML_MODEL_ROOT"])
                directory = os.environ.get("ML_MODEL_DIR", "")
                model = load_artifact(str(root), directory, os.environ["ML_MODEL_SHA256"])
                release = Release(model.version, model.checksum)
                store.install(root / directory, release)
                store.select(release)
        elif args.action == "serve":
            _serve(store, port)
        else:
            rollback(store, clock(args.now), lambda version: wait_for_health(version, port))
    except OperatorError as exc:
        failure(exc, exc.args[0])
        return 1
    except Exception as exc:
        failure(exc, "Release operation failed")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
