"""T15-T22: trusted startup artifact loading (AC-4)."""

import json
import os
import sys

import joblib
import pytest
import serving_stubs
from conftest import PINNED_META, A, auth, body, const, tenant_key, write_bundle
from timesheet_serving import artifact

UNAVAILABLE = {"error": "Prediction unavailable", "code": "model_unavailable"}


@pytest.fixture
def load_spy(monkeypatch):
    calls = []
    real = joblib.load

    def spy(*args, **kwargs):
        calls.append(args)
        return real(*args, **kwargs)

    monkeypatch.setattr(joblib, "load", spy)
    return calls


def assert_unhealthy(client, reason):
    response = client.get("/health")
    assert response.status_code == 503
    assert response.json() == {"status": "unhealthy", "reason": reason}
    for response in (
        client.post("/predict", json=body(), headers=auth(A)),
        client.get("/model-info", headers=auth(A)),
    ):
        assert response.status_code == 503 and response.json() == UNAVAILABLE
    assert serving_stubs.CALLS == []


def bundle(model_root, models=None, **meta):
    return write_bundle(model_root / "bundle", models or {tenant_key(A): const(2.0)}, **meta)


def test_t15_valid_artifact_is_healthy_with_metadata_version(serve, pinned_root):
    client = serve(model_sha256=PINNED_META["artifact_sha256"])
    assert client.get("/health").json() == {"status": "ok", "model_version": PINNED_META["version"]}


@pytest.mark.parametrize("missing", ["model.joblib", "metadata.json", "both-dir"])
def test_t16_missing_artifact_files_are_model_missing(serve, model_root, missing, load_spy):
    digest = bundle(model_root)
    if missing == "both-dir":
        for name in ("model.joblib", "metadata.json"):
            (model_root / "bundle" / name).unlink()
    else:
        (model_root / "bundle" / missing).unlink()
    assert_unhealthy(serve(model_sha256=digest), "model_missing")
    assert load_spy == []


def test_t16_missing_model_dir_is_model_missing(serve, model_root):
    assert_unhealthy(serve(model_dir="absent", model_sha256="0" * 64), "model_missing")


@pytest.mark.parametrize("key", [None, ""], ids=["missing", "empty"])
def test_t16_missing_pseudonym_key_does_not_fall_back(serve, pinned_root, key):
    client = serve(model_sha256=PINNED_META["artifact_sha256"], pseudonym_key=key)
    assert_unhealthy(client, "pseudonym_misconfigured")


def test_t17_flipped_byte_is_integrity_failure_without_load(serve, model_root, load_spy):
    digest = bundle(model_root)
    path = model_root / "bundle" / "model.joblib"
    data = bytearray(path.read_bytes())
    data[len(data) // 2] ^= 0xFF
    path.write_bytes(bytes(data))
    assert_unhealthy(serve(model_sha256=digest), "model_integrity_failed")
    assert load_spy == []


@pytest.mark.parametrize("configured", [None, "", "0" * 64, "not-hex"], ids=["missing", "empty", "mismatch", "bad"])
def test_t18_missing_or_mismatched_configured_digest(serve, model_root, load_spy, configured):
    bundle(model_root)
    assert_unhealthy(serve(model_sha256=configured), "model_integrity_failed")
    assert load_spy == []


@pytest.mark.parametrize(
    "source",
    [artifact.METADATA_FILE, None, 42, "synthetic", "db (users=8)", "synthetic (seed=42, users=0, days=365)"],
    ids=["filename", "missing", "int", "bare", "non-synthetic", "zero-users"],
)
def test_t18_dataset_source_must_be_synthetic(serve, model_root, load_spy, source):
    digest = bundle(model_root, dataset_source=source)
    if source is None:
        meta_path = model_root / "bundle" / "metadata.json"
        meta = json.loads(meta_path.read_text())
        del meta["dataset_source"]
        meta_path.write_text(json.dumps(meta))
    assert_unhealthy(serve(model_sha256=digest), "model_integrity_failed")
    assert load_spy == []


@pytest.mark.parametrize(
    "mutation",
    ["metadata-digest", "not-json", "not-object", "no-interval"],
)
def test_t18_metadata_must_match_and_be_well_formed(serve, model_root, load_spy, mutation):
    digest = bundle(model_root)
    meta_path = model_root / "bundle" / "metadata.json"
    meta = json.loads(meta_path.read_text())
    if mutation == "metadata-digest":
        meta["artifact_sha256"] = "1" * 64
        meta_path.write_text(json.dumps(meta))
    elif mutation == "not-json":
        meta_path.write_text("{")
    elif mutation == "not-object":
        meta_path.write_text("[]")
    else:
        del meta["interval"]
        meta_path.write_text(json.dumps(meta))
    assert_unhealthy(serve(model_sha256=digest), "model_integrity_failed")
    assert load_spy == []


def test_t19_version_must_match_digest_prefix(serve, model_root, load_spy):
    digest = bundle(model_root, version="cod10-000000000000")
    assert_unhealthy(serve(model_sha256=digest), "model_integrity_failed")
    assert load_spy == []


@pytest.mark.parametrize("field,value", [("python", "3.11.9"), ("python", "4.12.0"), ("sklearn", "1.9.0")])
def test_t20_runtime_mismatch(serve, model_root, load_spy, field, value):
    digest = bundle(model_root, **{field: value})
    assert_unhealthy(serve(model_sha256=digest), "model_runtime_mismatch")
    assert load_spy == []


def test_t20_python_patch_difference_is_accepted(serve, model_root):
    patch = f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro + 1}"
    digest = bundle(model_root, python=patch)
    assert serve(model_sha256=digest).get("/health").status_code == 200


@pytest.mark.parametrize(
    "models",
    [[1, 2], {}, {"user_x": "not-a-model"}, {1: const(2.0)}],
    ids=["list", "empty", "wrong-value", "non-string-key"],
)
def test_t21_invalid_bundle_contents(serve, model_root, models):
    digest = write_bundle(model_root / "bundle", models)
    assert_unhealthy(serve(model_sha256=digest), "model_invalid")


def test_t21_undeserializable_bundle_is_model_invalid(serve, model_root):
    path = model_root / "bundle"
    digest = bundle(model_root)
    (path / "model.joblib").write_bytes(b"not a pickle")
    import hashlib

    digest = hashlib.sha256(b"not a pickle").hexdigest()
    meta = json.loads((path / "metadata.json").read_text())
    meta.update(artifact_sha256=digest, version=f"cod10-{digest[:12]}")
    (path / "metadata.json").write_text(json.dumps(meta))
    assert_unhealthy(serve(model_sha256=digest), "model_invalid")


def test_t22_model_dir_outside_root(serve, model_root, tmp_path, load_spy):
    digest = write_bundle(tmp_path / "outside", {tenant_key(A): const(2.0)})
    assert_unhealthy(serve(model_dir="../outside", model_sha256=digest), "model_integrity_failed")
    assert_unhealthy(serve(model_dir=str(tmp_path / "outside"), model_sha256=digest), "model_integrity_failed")
    assert load_spy == []


def test_t22_escaping_directory_symlink(serve, model_root, tmp_path, load_spy):
    digest = write_bundle(tmp_path / "outside", {tenant_key(A): const(2.0)})
    os.symlink(tmp_path / "outside", model_root / "bundle")
    assert_unhealthy(serve(model_sha256=digest), "model_integrity_failed")
    assert load_spy == []


@pytest.mark.parametrize("name", ["model.joblib", "metadata.json"])
def test_t22_escaping_file_symlink(serve, model_root, tmp_path, load_spy, name):
    digest = bundle(model_root)
    outside = tmp_path / name
    (model_root / "bundle" / name).rename(outside)
    os.symlink(outside, model_root / "bundle" / name)
    assert_unhealthy(serve(model_sha256=digest), "model_integrity_failed")
    assert load_spy == []


@pytest.mark.parametrize("name", ["model.joblib", "metadata.json"])
def test_t22_non_regular_artifact_file(serve, model_root, load_spy, name):
    digest = bundle(model_root)
    (model_root / "bundle" / name).unlink()
    (model_root / "bundle" / name).mkdir()
    assert_unhealthy(serve(model_sha256=digest), "model_integrity_failed")
    assert load_spy == []


def test_t22_symlink_inside_root_is_allowed(serve, model_root):
    digest = bundle(model_root)
    os.symlink(model_root / "bundle", model_root / "current")
    assert serve(model_dir="current", model_sha256=digest).get("/health").status_code == 200
