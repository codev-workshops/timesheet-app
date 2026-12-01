"""Rebuild, score and gate a synthetic release on a future-only holdout."""

import argparse
import os
import re
from dataclasses import dataclass, replace
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from fractions import Fraction
from pathlib import Path
from tempfile import TemporaryDirectory

import pandas as pd
from threadpoolctl import threadpool_limits
from timesheet_serving.artifact import METADATA_FILE, MODEL_FILE, ArtifactError, bundle_sha256, load_artifact

from monitoring.common import clock, failure
from monitoring.releases import Release, Store, change_release, journal_transition, wait_for_health
from timesheet_ml.data.build_dataset import BuildConfig, build_dataset
from timesheet_ml.data.synthetic import SyntheticConfig
from timesheet_ml.training import INPUT_SCHEMA, predict_hours, run


class Rejected(Exception):
    pass


@dataclass(frozen=True)
class Scores:
    pooled: Fraction
    tenants: dict[str, Fraction]


def score(model, rows):
    error = count = 0
    tenants = {}
    with threadpool_limits(limits=1):
        for tenant, tenant_rows in rows.groupby("user_key", sort=True):
            if tenant not in model.models:
                continue
            predicted = predict_hours(model.models[tenant], tenant_rows[list(INPUT_SCHEMA)])
            actual = tenant_rows["hours_raw"]
            subtotal = sum(abs(round(a * 100) - round(p * 100)) for a, p in zip(actual, predicted))
            size = len(actual)
            tenants[tenant] = Fraction(subtotal, size * 100)
            error += subtotal
            count += size
    return Scores(Fraction(error, count * 100) if count else Fraction(0), tenants)


def _gate(current, candidate, required):
    if current.tenants.keys() != required or candidate.tenants.keys() != required:
        raise Rejected("missing_tenant_metric")
    if candidate.pooled == current.pooled:
        raise Rejected("pooled_mae_tied")
    if candidate.pooled > current.pooled:
        raise Rejected("pooled_mae_worse")
    if any(candidate.tenants[tenant] - current.tenants[tenant] > Fraction(1, 20) for tenant in required):
        raise Rejected("tenant_mae_regression")


def _calibration_end(model):
    if "calibration_end" in model.metadata:
        return model.metadata["calibration_end"]
    return str(date.fromisoformat(model.metadata["split"]["test_start"]) - timedelta(days=1))


def _holdout_dates(current, candidate, rows):
    if rows.empty:
        raise Rejected("holdout_empty")
    start, end = rows.date.min(), rows.date.max()
    if start <= max(_calibration_end(current), _calibration_end(candidate)):
        raise Rejected("holdout_overlaps_training")
    return start, end


def _inputs(current, seed, scratch):
    meta = current.metadata
    if "synthetic_config" in meta:
        config = SyntheticConfig(**meta["synthetic_config"])
    else:
        original_seed, users, days = map(int, re.findall(r"\d+", meta["dataset_source"]))
        config = SyntheticConfig(seed=original_seed, n_users=users, n_days=days)
    extension = timedelta(days=56)
    config = replace(config, seed=seed, n_days=config.n_days + extension.days)
    val_start, test_start = (
        str(date.fromisoformat(meta["split"][key]) + extension) for key in ("val_start", "test_start")
    )
    bundle = run(
        seed,
        scratch / "candidates",
        scratch / "report.md",
        dataset_dir=scratch / "training",
        synthetic=config,
        val_start=val_start,
        test_start=test_start,
    )
    holdout = replace(
        config,
        seed=seed + 1,
        start_date=str(date.fromisoformat(config.start_date) + timedelta(days=config.n_days)),
        n_days=28,
    )
    dataset = build_dataset(
        BuildConfig(use_synthetic=True, synthetic=holdout, seed=holdout.seed, output_dir=scratch / "holdout")
    )
    pin = bundle_sha256((bundle / MODEL_FILE).read_bytes(), (bundle / METADATA_FILE).read_bytes())
    rows = pd.concat([pd.read_parquet(dataset / f"{split}.parquet") for split in ("train", "validation", "test")])
    return bundle, pin, rows


def _mae_for_record(value):
    return float((Decimal(value.numerator) / value.denominator).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP))


def retrain(store, seed, trigger, now, healthy):
    record = {
        "run_at": now.isoformat(),
        "trigger": trigger,
        "decision": "failed",
        "reason": "retrain_failed",
        "candidate_version": None,
        "candidate_sha256": None,
        "current_version": None,
        "current_sha256": None,
        "dataset_version": None,
        "dataset_sha256": None,
        "seed": seed,
        "holdout_start": None,
        "holdout_end": None,
        "holdout_count": None,
        "candidate_mae": None,
        "current_mae": None,
    }
    with store.locked():
        try:
            active = store.current()
            record.update(current_version=active.version, current_sha256=active.sha256)
            current = store.load(active)
            with TemporaryDirectory(prefix="retrain-", dir=store.root) as scratch:
                bundle, pin, holdout = _inputs(current, seed, Path(scratch))
                try:
                    candidate = load_artifact(str(bundle.parent), bundle.name, pin)
                except ArtifactError:
                    raise Rejected("candidate_artifact_invalid") from None
                release = Release(candidate.version, candidate.checksum)
                record.update(
                    candidate_version=release.version,
                    candidate_sha256=release.sha256,
                    dataset_version=candidate.metadata["dataset_version"],
                    dataset_sha256=candidate.metadata["dataset_sha256"],
                    holdout_count=len(holdout),
                )
                start, end = _holdout_dates(current, candidate, holdout)
                record.update(holdout_start=start, holdout_end=end)
                required = set(current.models) | set(candidate.models) | set(holdout["user_key"])
                incumbent_score, candidate_score = score(current, holdout), score(candidate, holdout)
                if incumbent_score.tenants.keys() == required:
                    record["current_mae"] = _mae_for_record(incumbent_score.pooled)
                if candidate_score.tenants.keys() == required:
                    record["candidate_mae"] = _mae_for_record(candidate_score.pooled)
                _gate(incumbent_score, candidate_score, required)
                store.install(bundle, release)
            changed = change_release(store, active, release, healthy)
        except Rejected as exc:
            record.update(decision="rejected", reason=exc.args[0])
        except Exception as exc:
            failure(exc, "Retrain failed")
        else:
            if changed:
                record.update(decision="promoted", reason="gate_passed")
                journal_transition(store, active, record, healthy)
                return record
            record.update(decision="promotion_failed", reason="candidate_health_check_failed")
        store.append(record)
    return record


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--trigger", choices=("schedule", "manual"), required=True)
    parser.add_argument("--seed", type=int, default=43)
    parser.add_argument("--now", help="ISO-8601 clock override with offset")
    args = parser.parse_args()
    try:
        os.umask(0o077)
        store = Store(os.environ["ML_OPERATOR_STORE"])
        port = int(os.environ.get("ML_HARNESS_PORT", "8000"))
        record = retrain(
            store, args.seed, args.trigger, clock(args.now), lambda version: wait_for_health(version, port)
        )
    except Exception as exc:
        failure(exc, "Retrain failed")
        return 1
    return int(record["decision"] in {"failed", "promotion_failed"})


if __name__ == "__main__":
    raise SystemExit(main())
