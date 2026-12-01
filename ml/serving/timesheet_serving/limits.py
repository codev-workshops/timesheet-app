"""Fixed-window in-memory rate limiters (AC-7)."""

from __future__ import annotations

import math
import threading
from typing import Callable


class FixedWindowLimiter:
    def __init__(self, limit: int, window_s: int, clock: Callable[[], float]):
        self.limit = limit
        self.window_s = window_s
        self._clock = clock
        self._windows: dict[str, tuple[float, int]] = {}
        self._lock = threading.Lock()

    def _current(self, key: str, now: float) -> tuple[float, int]:
        start, count = self._windows.get(key, (now, 0))
        if now - start >= self.window_s:
            return now, 0
        return start, count

    def _prune(self, now: float) -> None:
        if len(self._windows) > 10_000:
            self._windows = {k: v for k, v in self._windows.items() if now - v[0] < self.window_s}

    def retry_after(self, key: str) -> int | None:
        """Seconds until `key` may proceed, or None if it is under the limit."""
        now = self._clock()
        with self._lock:
            start, count = self._current(key, now)
            if count < self.limit:
                return None
            return max(1, math.ceil(start + self.window_s - now))

    def hit(self, key: str) -> None:
        now = self._clock()
        with self._lock:
            self._prune(now)
            start, count = self._current(key, now)
            self._windows[key] = (start, count + 1)

    def acquire(self, key: str) -> int | None:
        """Count a request; returns Retry-After seconds when it is over the limit."""
        now = self._clock()
        with self._lock:
            self._prune(now)
            start, count = self._current(key, now)
            if count >= self.limit:
                return max(1, math.ceil(start + self.window_s - now))
            self._windows[key] = (start, count + 1)
            return None
