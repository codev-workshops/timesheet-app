"""Picklable pipeline stubs for serving tests (bundles are written with joblib and loaded by the service)."""

from __future__ import annotations

import threading
import time

import numpy as np

CALLS: list[dict] = []
EVENTS: dict[str, threading.Event] = {}


def _rows(features) -> int:
    return 1 if isinstance(features, dict) else len(features)


class ConstPipeline:
    def __init__(self, value: float, name: str = "const"):
        self.value = value
        self.name = name

    def predict(self, features):
        CALLS.append({"pipeline": self.name, "features": dict(features)})
        return np.full(_rows(features), self.value)


class SleepPipeline(ConstPipeline):
    def __init__(self, value: float, seconds: float):
        super().__init__(value, "sleep")
        self.seconds = seconds

    def predict(self, features):
        started = time.monotonic()
        CALLS.append({"pipeline": "sleep-start", "at": started})
        time.sleep(self.seconds)
        CALLS.append({"pipeline": "sleep-end", "at": time.monotonic()})
        return np.full(_rows(features), self.value)


class GatedPipeline(ConstPipeline):
    """Blocks until EVENTS['release'] is set; records each start."""

    def __init__(self, value: float):
        super().__init__(value, "gated")

    def predict(self, features):
        CALLS.append({"pipeline": "gated-start"})
        EVENTS["release"].wait(10)
        return np.full(_rows(features), self.value)


class RaisingPipeline(ConstPipeline):
    def __init__(self, message: str):
        super().__init__(0.0, "raising")
        self.message = message

    def predict(self, features):
        raise RuntimeError(self.message)


class RecordingPipeline(ConstPipeline):
    """Records the raw feature mapping plus what real COD-9 transformers derive from it."""

    def __init__(self, value: float, encoder=None):
        super().__init__(value, "recording")
        self.encoder = encoder

    def predict(self, features):
        from timesheet_ml.features.auxiliary import InputFrameAdapter

        frame = InputFrameAdapter().fit(None).transform(features)
        record = {"pipeline": self.name, "features": dict(features), "frame": frame.to_dict("records")[0]}
        if self.encoder is not None:
            record["encoded"] = self.encoder.transform(frame[["user_key", "date"]]).tolist()[0]
        CALLS.append(record)
        return np.full(_rows(features), self.value)
