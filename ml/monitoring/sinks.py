"""Local JSONL log and metric sinks with exact rolling retention."""

import fcntl
import json
from contextlib import contextmanager
from datetime import timedelta

from monitoring.common import utc_time

RETENTION = timedelta(days=30)


class Sinks:
    def __init__(self, root):
        self.root = root / "sinks"
        self.root.mkdir(exist_ok=True, mode=0o700)

    @contextmanager
    def _locked(self):
        with (self.root / ".lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            yield

    def append(self, sink, value, now):
        if sink not in ("metrics", "logs"):
            raise ValueError("Unknown sink")
        with self._locked(), (self.root / f"{sink}.jsonl").open("a") as target:
            target.write(json.dumps({"ingested_at": now.isoformat(), "value": value}, allow_nan=False) + "\n")

    def purge(self, now):
        cutoff = now - RETENTION
        with self._locked():
            for path in self.root.glob("*.jsonl"):
                pending = path.with_suffix(".tmp")
                with path.open() as source, pending.open("w") as target:
                    for line in source:
                        try:
                            if utc_time(json.loads(line)["ingested_at"]) >= cutoff:
                                target.write(line)
                        except (TypeError, KeyError, ValueError):
                            continue
                pending.replace(path)
