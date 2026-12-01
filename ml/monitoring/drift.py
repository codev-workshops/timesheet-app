"""Compare a synthetic live window with a checksum-pinned training baseline."""

import argparse
import hashlib
import math
import os
from bisect import bisect_left
from collections import Counter
from fractions import Fraction
from pathlib import Path
from statistics import median
from tempfile import TemporaryDirectory

import pandas as pd
from timesheet_serving.artifact import ArtifactError, load_artifact

from monitoring.common import OperatorError, clock, entry_window, failure, publish, synthetic_db, window_args
from timesheet_ml.data.build_dataset import DURATION_BINS, SUPPORTED_FORMATS, BuildConfig, build_dataset
from timesheet_ml.data.pseudonymize import KEY_ENV_VAR, Pseudonymizer, build_scrubber
from timesheet_ml.data.split import SPLITS
from timesheet_ml.data.synthetic import SyntheticConfig
from timesheet_ml.features.text import normalize_description

BASELINE_FILES = {f"{split}.{fmt}" for split in SPLITS for fmt in SUPPORTED_FORMATS}
HOURS_THRESHOLD = 0.2
OOV_THRESHOLD = Fraction(1, 10)


def _baseline(root, directory, digest, key, scratch):
    try:
        model = load_artifact(root, directory, digest)
        meta = model.metadata
        hashes = meta["dataset_sha256"]
        if not isinstance(hashes, dict) or hashes.keys() != BASELINE_FILES:
            raise ValueError
        config = BuildConfig(
            use_synthetic=True,
            output_dir=scratch,
            seed=meta["seed"],
            synthetic=SyntheticConfig(**meta["synthetic_config"]),
            val_start=meta["split"]["val_start"],
            test_start=meta["split"]["test_start"],
            pseudonym_key=key,
        )
        expected_version = meta["dataset_version"]
    except (ArtifactError, KeyError, TypeError, ValueError) as exc:
        raise OperatorError("baseline_unverified") from exc
    rebuilt = build_dataset(config)
    if rebuilt.name != expected_version or any(
        hashlib.sha256((rebuilt / file).read_bytes()).hexdigest() != pin for file, pin in hashes.items()
    ):
        raise OperatorError("baseline_mismatch")
    return model, pd.read_parquet(rebuilt / "train.parquet"), pd.read_parquet(rebuilt / "validation.parquet")


def hours_psi(training, live):
    def shares(values):
        buckets = Counter(bisect_left(DURATION_BINS[1:], value) for value in values)
        epsilon = 0.0001
        return [(buckets[i] / len(values) + epsilon) / (1 + 6 * epsilon) for i in range(6)]

    return math.fsum((q - p) * math.log(q / p) for p, q in zip(shares(training), shares(live)))


def _tokens(descriptions):
    return Counter(token for description in descriptions for token in normalize_description(description).split())


def _oov(tokens, vocabulary):
    total = sum(tokens.values())
    return Fraction(sum(count for token, count in tokens.items() if token not in vocabulary), total) if total else 0


def _tenant_values(train, validation, samples):
    live_tokens = _tokens(samples["description"])
    if len(samples) < 50 or not live_tokens:
        return None
    vocabulary = _tokens(train["description"]).keys()
    delta = _oov(live_tokens, vocabulary) - _oov(_tokens(validation["description"]), vocabulary)
    return hours_psi(train["hours"], samples["hours"]), delta


def _summarize(model, train, validation, live, start, end):
    if live.empty:
        groups = ()
    else:
        groups = live.groupby("user_key")
    hours, vocab = [], []
    unseen = insufficient = 0
    for tenant, samples in groups:
        if tenant not in model.models:
            unseen += 1
            continue
        values = _tenant_values(train[train.user_key == tenant], validation[validation.user_key == tenant], samples)
        if values is None:
            insufficient += 1
            continue
        psi, delta = values
        hours.append(psi)
        vocab.append(delta)

    def summary(values):
        return {"max": float(max(values)), "median": float(median(values))} if values else {"max": None, "median": None}

    return {
        "window_start": start,
        "window_end": end,
        "model_version": model.version,
        "tenants_evaluated": len(hours),
        "tenants_insufficient": insufficient,
        "tenants_unseen": unseen,
        "hours_psi": summary(hours),
        "vocab_oov_rate_delta": summary(vocab),
        "alerts": [
            {"metric": metric, "value": float(max(values)), "threshold": float(threshold)}
            for metric, values, threshold in (
                ("hours_psi", hours, HOURS_THRESHOLD),
                ("vocab_oov_rate_delta", vocab, OOV_THRESHOLD),
            )
            if values and max(values) >= threshold
        ],
    }


def _read_live(path, start, end, key):
    with synthetic_db(path) as db:
        rows = db.execute(
            """
            SELECT we.user_email, we.description, we.hours
            FROM work_entries we
            JOIN clients c ON c.id = we.client_id AND c.user_email = we.user_email
            WHERE ml_utc_date(we.date) BETWEEN ? AND ? AND we.hours > ?
            """,
            (start, end, 0),
        ).fetchall()
        clients = pd.DataFrame(
            db.execute("SELECT user_email, name, email FROM clients").fetchall(), columns=["owner", "name", "email"]
        )
    pseudo = Pseudonymizer(key)
    scrubbers = {
        owner: build_scrubber(identifiers.name.dropna(), [owner, *identifiers.email.dropna()])
        for owner, identifiers in clients.groupby("owner")
    }
    return pd.DataFrame(
        ((pseudo.user(owner), scrubbers[owner].scrub(description or ""), hours) for owner, description, hours in rows),
        columns=["user_key", "description", "hours"],
    )


def drift(path, root, directory, digest, key, start, end):
    start, end = entry_window(start, end, None)
    with TemporaryDirectory(prefix="timesheet-drift-") as scratch:
        model, train, validation = _baseline(root, directory, digest, key, Path(scratch))
        live = _read_live(path, start, end, key)
        return _summarize(model, train, validation, live, start, end)


def main():
    parser = argparse.ArgumentParser()
    window_args(parser)
    args = parser.parse_args()
    try:
        start, end = entry_window(args.start, args.end, clock(args.now))
        publish(
            drift(
                os.environ["ML_MONITOR_DB_PATH"],
                os.environ["ML_MODEL_ROOT"],
                os.environ.get("ML_MODEL_DIR", ""),
                os.environ["ML_MODEL_SHA256"],
                os.environ[KEY_ENV_VAR],
                start,
                end,
            )
        )
    except OperatorError as exc:
        failure(exc, exc.args[0])
        return 1
    except Exception as exc:
        failure(exc, "Drift check failed")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
