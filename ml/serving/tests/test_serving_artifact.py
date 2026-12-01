"""T15-T22: trusted startup artifact loading (AC-4)."""

import hashlib
import json
import os
import sys
import types

import joblib
import pytest
import serving_stubs
from conftest import PINNED_BUNDLE_SHA256, PINNED_DIR, PINNED_META, A, auth, body, const, pin, tenant_key, write_bundle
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


@pytest.fixture
def parse_spy(monkeypatch):
    calls = []
    real = artifact.json.loads

    def spy(*args, **kwargs):
        calls.append(args)
        return real(*args, **kwargs)

    monkeypatch.setattr(artifact, "json", types.SimpleNamespace(loads=spy))
    return calls


def edit_metadata(model_root, change) -> str:
    """Edit metadata.json and return the pin a promotion of the edited bundle would carry."""
    path = model_root / "bundle" / "metadata.json"
    meta = json.loads(path.read_text())
    change(meta)
    path.write_text(json.dumps(meta))
    return pin(model_root / "bundle")


def bundle(model_root, models=None, **meta):
    return write_bundle(model_root / "bundle", models or {tenant_key(A): const(2.0)}, **meta)


def test_t15_valid_bundle_is_healthy_and_reports_the_bundle_pin(serve, pinned_root):
    assert pin(PINNED_DIR) == PINNED_BUNDLE_SHA256 != PINNED_META["artifact_sha256"]
    assert "dataset_sha256" not in PINNED_META  # approved legacy bundle still serves
    client = serve(model_sha256=PINNED_BUNDLE_SHA256)
    assert client.get("/health").json() == {"status": "ok", "model_version": PINNED_META["version"]}
    assert client.get("/model-info", headers=auth(A)).json()["checksum"] == PINNED_BUNDLE_SHA256


def test_t15_bundle_pin_definition():
    model, meta = b"model-bytes", b"{}"
    inner = hashlib.sha256(model).digest() + hashlib.sha256(meta).digest()
    expected = hashlib.sha256(b"timesheet-ml-bundle-v1\x00" + inner).hexdigest()
    assert artifact.bundle_sha256(model, meta) == expected
    assert artifact.bundle_sha256(meta, model) != expected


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
    client = serve(model_sha256=PINNED_BUNDLE_SHA256, pseudonym_key=key)
    assert_unhealthy(client, "pseudonym_misconfigured")


def _flip_model_byte(directory):
    path = directory / "model.joblib"
    data = bytearray(path.read_bytes())
    data[len(data) // 2] ^= 0xFF
    path.write_bytes(bytes(data))


def _edit_dataset_sha256(directory):
    path = directory / "metadata.json"
    meta = json.loads(path.read_text())
    meta["dataset_sha256"] = {"train.csv": "2" * 64}
    path.write_text(json.dumps(meta))


def _metadata_whitespace(directory):
    path = directory / "metadata.json"
    path.write_text(path.read_text() + "\n")


@pytest.mark.parametrize(
    "tamper", [_flip_model_byte, _edit_dataset_sha256, _metadata_whitespace], ids=["model-byte", "dataset-sha", "ws"]
)
def test_t17_tampering_either_file_fails_closed_before_parse_or_load(serve, model_root, load_spy, parse_spy, tamper):
    trusted = bundle(model_root, dataset_sha256={"train.csv": "1" * 64})
    tamper(model_root / "bundle")
    assert_unhealthy(serve(model_sha256=trusted), "model_integrity_failed")
    assert load_spy == [] and parse_spy == []


@pytest.mark.parametrize(
    "configured",
    [None, "", "0" * 64, "not-hex", "model-file-only"],
    ids=["missing", "empty", "mismatch", "bad", "model-file-only"],
)
def test_t18_missing_malformed_or_model_file_digest_pin(serve, model_root, load_spy, configured):
    bundle(model_root)
    if configured == "model-file-only":
        configured = json.loads((model_root / "bundle" / "metadata.json").read_text())["artifact_sha256"]
    assert_unhealthy(serve(model_sha256=configured), "model_integrity_failed")
    assert load_spy == []


def test_t18_pinned_release_model_file_digest_is_rejected(serve, pinned_root, load_spy):
    assert_unhealthy(serve(model_sha256=PINNED_META["artifact_sha256"]), "model_integrity_failed")
    assert load_spy == []


@pytest.mark.parametrize(
    "source",
    [artifact.METADATA_FILE, None, 42, "synthetic", "db (users=8)", "synthetic (seed=42, users=0, days=365)"],
    ids=["filename", "missing", "int", "bare", "non-synthetic", "zero-users"],
)
def test_t18_dataset_source_must_be_synthetic_with_matching_pin(serve, model_root, load_spy, source):
    bundle(model_root)

    def change(meta):
        if source is None:
            del meta["dataset_source"]
        else:
            meta["dataset_source"] = source

    assert_unhealthy(serve(model_sha256=edit_metadata(model_root, change)), "model_integrity_failed")
    assert load_spy == []


@pytest.mark.parametrize("mutation", ["not-json", "not-utf8", "not-object", "no-interval"])
def test_t18_metadata_must_be_well_formed_with_matching_pin(serve, model_root, load_spy, mutation):
    bundle(model_root)
    path = model_root / "bundle" / "metadata.json"
    if mutation == "no-interval":
        trusted = edit_metadata(model_root, lambda meta: meta.pop("interval"))
    else:
        path.write_bytes({"not-json": b"{", "not-utf8": b"\xff\xfe", "not-object": b"[]"}[mutation])
        trusted = pin(model_root / "bundle")
    assert_unhealthy(serve(model_sha256=trusted), "model_integrity_failed")
    assert load_spy == []


@pytest.mark.parametrize(
    "field,value",
    [("artifact_sha256", "1" * 64), ("version", "cod10-000000000000"), ("version", "cod10-" + "4" * 12)],
    ids=["artifact-sha", "version", "version-from-pin"],
)
def test_t19_metadata_must_derive_from_model_file_digest(serve, model_root, load_spy, field, value):
    bundle(model_root)
    if value == "cod10-" + "4" * 12:
        value = None

    def change(meta):
        meta[field] = value if value is not None else f"cod10-{pin(model_root / 'bundle')[:12]}"

    assert_unhealthy(serve(model_sha256=edit_metadata(model_root, change)), "model_integrity_failed")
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
    bundle(model_root)
    (model_root / "bundle" / "model.joblib").write_bytes(b"not a pickle")
    digest = hashlib.sha256(b"not a pickle").hexdigest()
    trusted = edit_metadata(
        model_root, lambda meta: meta.update(artifact_sha256=digest, version=f"cod10-{digest[:12]}")
    )
    assert_unhealthy(serve(model_sha256=trusted), "model_invalid")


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
