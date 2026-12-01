"""Aggregate only allowlisted fields from the two existing telemetry streams."""

import argparse
import json
import math
import re
from collections import defaultdict
from datetime import timedelta, timezone
from itertools import chain

from monitoring.common import failure, publish, utc_time

API_ROUTE = "/api/predictions/duration"
SERVICE_ROUTES = {"/predict", "/health", "/model-info", "unmatched"}
VERSION = re.compile(r"cod10-[0-9a-f]{12}")


def _event(line, series):
    try:
        record = json.loads(line)
        if series == "service" and "ingested_at" in record:
            record = record["value"]
        if series == "api":
            route = API_ROUTE
            version = record.get("modelVersion", record.get("model_version"))
            latency = record.get("latencyMs", record.get("latency_ms"))
        else:
            route = record["route"]
            if route not in SERVICE_ROUTES:
                return None
            version, latency = record["model_version"], record["latency_ms"]
        if version is not None and (not isinstance(version, str) or not VERSION.fullmatch(version)):
            return None
        status = record["status"]
        if type(status) is not int or not 100 <= status <= 599:
            return None
        if type(latency) not in (int, float) or not math.isfinite(latency) or latency < 0:
            return None
        return utc_time(record["timestamp"]), series, route, version, status, latency
    except (AttributeError, KeyError, ValueError, TypeError, OverflowError):
        return None


def serving_metrics(service_lines, api_lines, start, minutes=5):
    start = start.astimezone(timezone.utc)
    if minutes not in (5, 15) or start.minute % minutes or start.second or start.microsecond:
        raise ValueError("Unaligned metric window")
    end = start + timedelta(minutes=minutes)
    groups = defaultdict(list)
    for event in chain(
        (_event(line, "service") for line in service_lines), (_event(line, "api") for line in api_lines)
    ):
        if event is None:
            continue
        stamp, series, route, version, status, latency = event
        if start <= stamp < end:
            key = (series, route, version)
            groups[key].append((status, latency))
            groups[(*key, f"{status // 100}xx")].append((status, latency))
    result = []
    for key, samples in sorted(groups.items(), key=lambda item: tuple(part or "" for part in item[0])):
        series, route, version, *status_class = key
        latencies = sorted(latency for _, latency in samples)
        size = len(samples)
        result.append(
            {
                "series": series,
                "route": route,
                "model_version": version,
                "status_class": status_class[0] if status_class else "all",
                "requests_total": size,
                "error_rate": sum(status >= 500 for status, _ in samples) / size,
                "rate_limited_total": sum(status == 429 for status, _ in samples),
                "client_error_total": sum(400 <= status < 500 and status != 429 for status, _ in samples),
                "latency_ms": {f"p{p}": latencies[(p * size + 99) // 100 - 1] for p in (50, 95, 99)},
            }
        )
    return {"window_start": start.isoformat(), "window_end": end.isoformat(), "metrics": result}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--service", required=True)
    parser.add_argument("--api", required=True)
    parser.add_argument("--start", required=True)
    parser.add_argument("--minutes", type=int, choices=(5, 15), default=5)
    args = parser.parse_args()
    try:
        with open(args.service) as service, open(args.api) as api:
            publish(serving_metrics(service, api, utc_time(args.start), args.minutes))
    except Exception as exc:
        failure(exc, "Serving metrics failed")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
