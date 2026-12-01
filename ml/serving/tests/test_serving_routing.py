"""T9, T11-T14: tenant routing and client binding (AC-3)."""

import json
import shutil

import numpy as np
import pandas as pd
import pytest
import serving_stubs
from conftest import A, B, auth, body, const, pin, tenant_key

from timesheet_ml import training
from timesheet_ml.data.build_dataset import BuildConfig, build_dataset
from timesheet_ml.data.pseudonymize import SYNTHETIC_DEV_KEY, Pseudonymizer
from timesheet_ml.features.auxiliary import UserHistoricalMeanEncoder
from timesheet_ml.training import TenantModel, prediction_bounds, round_hours

ALICE, BOB = "alice.smith@example.com", "bob.garcia@example.com"
CANONICAL = ("predicted_hours", "lower", "upper", "interval_level", "confidence")


def test_t9_stub_tenants_get_their_own_predictions(ab):
    for _ in range(3):
        assert ab.post("/predict", json=body(), headers=auth(A)).json()["predicted_hours"] == 2.0
        assert ab.post("/predict", json=body(), headers=auth(B)).json()["predicted_hours"] == 5.5
    assert [c["pipeline"] for c in serving_stubs.CALLS] == ["A", "B"] * 3


def _b_requests():
    return [
        body("Fix login bug on the reports page", date="2025-12-01"),
        body("Weekly planning meeting", date="2025-12-03"),
        body("Write onboarding documentation for the new API", date="2025-12-06"),
    ]


def _canonical(client, sub):
    out = []
    for request in _b_requests():
        response = client.post("/predict", json=request, headers=auth(sub))
        assert response.status_code == 200
        out.append(json.dumps({k: response.json()[k] for k in CANONICAL}, sort_keys=True))
    return out


def test_t9_cross_tenant_training_mutation_leaves_served_predictions_byte_identical(serve, tmp_path, monkeypatch):
    config = BuildConfig(
        use_synthetic=True, seed=42, val_start=training.VALIDATION_START, test_start=training.TEST_START
    )
    config.output_dir = tmp_path / "datasets"
    original = build_dataset(config)
    mutated = tmp_path / "mutated" / original.name
    shutil.copytree(original, mutated)
    train = pd.read_parquet(mutated / "train.parquet")
    key_a = tenant_key(ALICE)
    assert key_a in set(train["user_key"]) and tenant_key(BOB) in set(train["user_key"])
    train.loc[train["user_key"] == key_a, ["description", "hours", "client_key"]] = [
        "mutation spruce quokka",
        24.0,
        "mutated_a_client",
    ]
    train.to_parquet(mutated / "train.parquet", index=False)
    # Retrain both bundles on this machine: COD-10 training is deterministic per platform, not across CPUs.
    monkeypatch.setattr(training, "build_dataset", lambda _config: original)
    original_dir = training.run(42, tmp_path / "original_models", tmp_path / "ORIGINAL.md")
    monkeypatch.setattr(training, "build_dataset", lambda _config: mutated)
    version_dir = training.run(42, tmp_path / "models", tmp_path / "REPORT.md")
    assert version_dir.name != original_dir.name

    pinned = serve(model_root=str(original_dir.parent), model_dir=original_dir.name, model_sha256=pin(original_dir))
    remutated = serve(model_root=str(version_dir.parent), model_dir=version_dir.name, model_sha256=pin(version_dir))
    assert pinned.get("/health").json()["model_version"] == original_dir.name
    assert remutated.get("/health").json()["model_version"] == version_dir.name

    assert _canonical(pinned, BOB) == _canonical(remutated, BOB)
    assert _canonical(pinned, ALICE) != _canonical(remutated, ALICE)  # positive control


def test_t11_missing_tenant_is_503_without_other_models(serve):
    client = serve({tenant_key(A): const(1.0, name="A")})
    response = client.post("/predict", json=body(), headers=auth(B))
    assert response.status_code == 503
    assert response.json() == {"error": "Prediction unavailable", "code": "tenant_model_unavailable"}
    assert serving_stubs.CALLS == []


def test_t12_pipeline_none_uses_tenants_own_fallback(serve):
    client = serve({tenant_key(A): TenantModel(None, 3.1, 0.5), tenant_key(B): TenantModel(None, 7.0, 0.5)})
    data = client.post("/predict", json=body(), headers=auth(A)).json()
    assert data["predicted_hours"] == float(round_hours([3.1])[0]) == 3.0
    lower, upper = prediction_bounds(np.array([3.0]), 0.5)
    assert (data["lower"], data["upper"]) == (float(lower[0]), float(upper[0]))


def _history_encoder():
    key = tenant_key(A)
    history = pd.DataFrame({"user_key": [key, key, tenant_key(B)], "date": ["2025-01-02", "2025-01-03", "2025-01-02"]})
    return UserHistoricalMeanEncoder().fit(history, [3.0, 5.0, 20.0])


def test_t13_client_binding_uses_pseudonymized_client_and_tenant_key(serve):
    client = serve({tenant_key(A): TenantModel(serving_stubs.RecordingPipeline(2.0, _history_encoder()), 2.0, 0.5)})
    response = client.post("/predict", json=body(client_id=5, date="2025-02-01"), headers=auth(A, cid=5))
    assert response.status_code == 200
    call = serving_stubs.CALLS[-1]
    assert call["features"]["client_key"] == Pseudonymizer(SYNTHETIC_DEV_KEY).client(A, 5)
    assert call["features"]["user_key"] == tenant_key(A)
    assert call["encoded"] == [4.0, 1.0]  # frozen history mean, not the missing-user (0.0, 0.0) default
    assert 5 not in call["features"].values() and "5" not in call["features"].values()


@pytest.mark.parametrize("cid", [6, None])
def test_t13_client_id_not_bound_to_jwt_is_403(serve, cid):
    client = serve({tenant_key(A): const(2.0)})
    response = client.post("/predict", json=body(client_id=5), headers=auth(A, cid=cid))
    assert response.status_code == 403
    assert response.json() == {"error": "Forbidden"}
    assert serving_stubs.CALLS == []


def test_t14_cid_without_client_id_uses_no_client_feature(serve):
    client = serve({tenant_key(A): const(2.0)})
    assert client.post("/predict", json=body(), headers=auth(A, cid=5)).status_code == 200
    assert serving_stubs.CALLS[-1]["features"]["client_key"] is None
