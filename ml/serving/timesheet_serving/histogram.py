"""Process-local counters; individual predictions are never retained."""

from bisect import bisect_left
from datetime import datetime, timezone

from timesheet_ml.data.build_dataset import DURATION_BINS, DURATION_LABELS


class PredictionHistogram:
    def __init__(self):
        self.reset()

    def reset(self):
        self.window = None
        self.counts = {}

    def _advance(self, timestamp):
        window = int(timestamp // 300) * 300
        if window != self.window:
            self.window = window
            self.counts.clear()

    def record(self, timestamp, version, hours):
        self._advance(timestamp)
        counts = self.counts.setdefault(version, [0] * len(DURATION_LABELS))
        counts[bisect_left(DURATION_BINS[1:], hours)] += 1

    def report(self, timestamp, version):
        self._advance(timestamp)
        counts = self.counts.get(version, [0] * len(DURATION_LABELS))
        total = sum(counts)
        report = {
            "window_start": datetime.fromtimestamp(self.window, timezone.utc).isoformat(),
            "window_end": datetime.fromtimestamp(self.window + 300, timezone.utc).isoformat(),
            "model_version": version,
            "total": total,
            "status": "ok" if total >= 20 else "insufficient_data",
        }
        if total >= 20:
            report["buckets"] = {label: count if count >= 10 else None for label, count in zip(DURATION_LABELS, counts)}
            report["suppressed_buckets"] = [label for label, count in zip(DURATION_LABELS, counts) if count < 10]
        return report
