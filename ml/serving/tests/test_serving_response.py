"""T28-T30, T35, T36, T40: response contract, request IDs, model info, logging, routes (AC-6, AC-8, AC-9)."""

import json
import logging
import random
import uuid

import numpy as np
import pytest
import serving_stubs
from conftest import PINNED_BUNDLE_SHA256, PINNED_META, SECRET, A, B, auth, body, const, make_token, tenant_key
from timesheet_serving.app import create_app
from timesheet_serving.config import Settings

from timesheet_ml.training import TenantModel, prediction_bounds

SUBJECTS = ["alice.smith@example.com", "bob.garcia@example.com", "carol.brown@example.com"]
KEYS = {"predicted_hours", "lower", "upper", "interval_level", "confidence", "model_version"}
LOG_FIELDS = {"timestamp", "request_id", "route", "status", "latency_ms", "model_version"}


def quarter(value):
    return 0.25 <= value <= 24 and (value * 4) == int(value * 4)


def test_t28_random_valid_requests_respect_units(serve, pinned_root):
    client = serve(model_sha256=PINNED_BUNDLE_SHA256, rate_limit_per_tenant=1000)
    rng = random.Random(28)
    words = ["fix", "login", "meeting", "review", "deploy", "api", "report", "design", "bug", "docs", "client"]
    for _ in range(200):
        payload = body(" ".join(rng.choice(words) for _ in range(rng.randint(1, 60)))[:1000])
        if rng.random() < 0.5:
            payload["date"] = f"2025-{rng.randint(1, 12):02d}-{rng.randint(1, 28):02d}"
        response = client.post("/predict", json=payload, headers=auth(rng.choice(SUBJECTS)))
        assert response.status_code == 200
        data = response.json()
        assert set(data) == KEYS
        assert all(quarter(data[k]) for k in ("predicted_hours", "lower", "upper"))
        assert data["lower"] <= data["predicted_hours"] <= data["upper"]
        assert data["interval_level"] == 0.9 and data["confidence"] is None
        assert data["model_version"] == PINNED_META["version"]


@pytest.mark.parametrize("radius", [0.0, float("inf")], ids=["radius-0", "no-validation-rows"])
def test_t29_bounds_match_prediction_bounds(serve, radius):
    client = serve({tenant_key(A): TenantModel(serving_stubs.ConstPipeline(3.3), 3.3, radius)})
    data = client.post("/predict", json=body(), headers=auth(A)).json()
    lower, upper = prediction_bounds(np.array([3.25]), radius)
    assert (data["predicted_hours"], data["lower"], data["upper"]) == (3.25, float(lower[0]), float(upper[0]))
    if radius == float("inf"):
        assert (data["lower"], data["upper"]) == (0.25, 24.0)


def assert_request_id(response):
    value = response.headers["x-request-id"]
    assert uuid.UUID(value).version == 4 and str(uuid.UUID(value)) == value


def test_t30_request_id_and_safe_errors_on_every_status(serve, monkeypatch):
    canary = "canary-desc-9d1e"
    token = make_token(A)
    client = serve(
        {
            tenant_key(A): const(2.0),
            tenant_key("raise@x.com"): TenantModel(serving_stubs.RaisingPipeline(f"{canary} {token}"), 1.0, 0.5),
        },
        rate_limit_per_tenant=1,
    )
    json_headers = {"content-type": "application/json"}
    cases = {
        200: client.post("/predict", json=body(canary), headers=auth(A)),
        429: client.post("/predict", json=body(canary), headers=auth(A)),
        400: client.post("/predict", json=body(canary, extra=canary), headers=auth(B)),
        401: client.post("/predict", json=body(canary), headers={"Authorization": f"Bearer {canary}"}),
        403: client.post("/predict", json=body(canary, client_id=3), headers=auth(B, cid=4)),
        404: client.get(f"/{canary}"),
        413: client.post("/predict", content=b"{" + b" " * 17000 + b"}", headers={**auth(B), **json_headers}),
        415: client.post("/predict", content=canary.encode(), headers={**auth(B), "content-type": "text/plain"}),
        500: client.post("/predict", json=body(canary), headers=auth("raise@x.com")),
        503: client.post("/predict", json=body(canary), headers=auth(B)),
    }
    for status, response in cases.items():
        assert response.status_code == status, status
        assert_request_id(response)
        if status != 200:
            assert isinstance(response.json()["error"], str)
        assert canary not in response.text and token not in response.text and "Traceback" not in response.text
    assert cases[500].json() == {"error": "Internal server error"}
    assert cases[429].headers["retry-after"].isdigit()
    assert cases[429].json() == {"error": "Rate limit exceeded"}
    health = serve(model_dir="absent", model_sha256="0" * 64).get("/health")
    assert health.status_code == 503
    assert_request_id(health)
    assert_request_id(client.get("/health"))


def test_t30_request_ids_are_unique(ab):
    ids = {ab.get("/health").headers["x-request-id"] for _ in range(20)}
    assert len(ids) == 20


def _strings(value):
    if isinstance(value, dict):
        for k, v in value.items():
            yield str(k)
            yield from _strings(v)
    elif isinstance(value, list):
        for v in value:
            yield from _strings(v)
    else:
        yield str(value)


def test_t35_model_info_requires_auth(serve, pinned_root):
    client = serve(model_sha256=PINNED_BUNDLE_SHA256)
    assert client.get("/model-info").status_code == 401


def test_t35_model_info_exposes_only_mapped_metadata(serve, pinned_root):
    client = serve(model_sha256=PINNED_BUNDLE_SHA256)
    response = client.get("/model-info", headers=auth(SUBJECTS[0]))
    assert response.status_code == 200
    data = response.json()
    assert data == {
        "model_version": PINNED_META["version"],
        "checksum": PINNED_BUNDLE_SHA256,
        "input_schema": PINNED_META["feature_schema"]["inputs"],
        "interval_level": PINNED_META["interval"]["nominal_coverage"],
        "library_versions": {"python": PINNED_META["python"], "sklearn": PINNED_META["sklearn"]},
    }
    text = " ".join(_strings(data))
    assert "created_at" not in text
    tenant_values = set(PINNED_META.get("tenants", {})) | {tenant_key(s) for s in SUBJECTS}
    assert tenant_values and not any(value in text for value in tenant_values)
    for forbidden in ("test_metrics", "cv", "mae", "estimator", "radius"):
        assert forbidden not in data


def test_t35_model_info_unavailable_without_model(serve):
    response = serve(model_dir="absent", model_sha256="0" * 64).get("/model-info", headers=auth(A))
    assert response.status_code == 503 and response.json()["code"] == "model_unavailable"


def test_t36_logs_are_sanitized_with_exact_request_fields(serve, caplog, model_root):
    canary = "canary-log-41b7"
    caplog.set_level(logging.DEBUG)
    token = make_token(A)
    client = serve(
        {
            tenant_key(A): const(2.75),
            tenant_key("raise@x.com"): TenantModel(serving_stubs.RaisingPipeline(f"{canary} {token}"), 1.0, 0.5),
        },
        rate_limit_per_tenant=2,
    )
    client.post("/predict", json=body(canary, client_id=777), headers=auth(A, cid=777))
    client.post("/predict", json=body(canary), headers=auth(A))
    client.post("/predict", json=body(canary), headers=auth(A))  # throttled
    client.post("/predict", json=body(canary), headers=auth(B))  # tenant missing
    client.post("/predict", json=body(canary, extra=canary), headers=auth(A))  # validation
    client.post("/predict", json=body(canary), headers={"Authorization": f"Bearer {token}x"})
    client.post("/predict", json=body(canary), headers=auth("raise@x.com"))  # 500
    broken = serve(model_dir="absent", model_sha256="0" * 64)
    broken.post("/predict", json=body(canary), headers=auth(A))
    broken.get("/health")

    request_lines, statuses = [], []
    forbidden = [canary, token, A, B, "raise@x.com", tenant_key(A), tenant_key(B), "Traceback"]
    for record in caplog.records:
        message = record.getMessage()
        assert not record.exc_info
        for value in forbidden:
            assert value not in message, (value, message)
        if record.name == "timesheet_serving":
            line = json.loads(message)
            if "event" not in line:
                request_lines.append(line)
                statuses.append(line["status"])
            else:
                assert line == {
                    "event": "unhandled_exception",
                    "request_id": line["request_id"],
                    "exception_type": "RuntimeError",
                    "message": "Unhandled exception",
                }
    assert all(set(line) == LOG_FIELDS for line in request_lines)
    for line in request_lines:
        stable_fields = {
            key: value for key, value in line.items() if key not in {"latency_ms", "request_id", "timestamp"}
        }
        serialized = json.dumps(stable_fields)
        assert "777" not in serialized and "2.75" not in serialized
    assert statuses == [200, 200, 429, 503, 400, 401, 500, 503, 503]
    assert len({line["request_id"] for line in request_lines}) == len(request_lines)


@pytest.mark.parametrize("path", ["/docs", "/redoc", "/openapi.json", "/predict/duration", "/docs/oauth2-redirect"])
def test_t40_docs_and_legacy_routes_are_404_by_default(ab, path):
    assert ab.get(path).status_code == 404
    assert ab.post(path, json=body(), headers=auth(A)).status_code in (404, 405)


def test_t40_docs_only_when_explicitly_enabled(serve):
    client = serve({tenant_key(A): const(2.0)}, enable_docs=True)
    assert client.get("/openapi.json").status_code == 200 and client.get("/docs").status_code == 200
    assert Settings.from_env({}).enable_docs is False
    assert Settings.from_env({"ML_SERVING_ENABLE_DOCS": "true"}).enable_docs is True


def test_settings_from_env_reads_all_fields():
    settings = Settings.from_env(
        {
            "ML_SERVICE_JWT_SECRET": SECRET,
            "TIMESHEET_ML_PSEUDONYM_KEY": "k",
            "ML_MODEL_ROOT": "/m",
            "ML_MODEL_DIR": "d",
            "ML_MODEL_SHA256": "0" * 64,
            "ML_RATE_LIMIT_PER_TENANT": "5",
            "ML_INFERENCE_TIMEOUT_MS": "250",
        }
    )
    assert (settings.model_root, settings.model_dir, settings.rate_limit_per_tenant, settings.timeout_ms) == (
        "/m",
        "d",
        5,
        250,
    )
    assert settings.auth_configured and settings.pseudonym_configured
    with pytest.raises(ValueError):
        Settings.from_env({"ML_INFERENCE_MAX_WORKERS": "0"})
    assert create_app(Settings()) is not None


def test_t36_uvicorn_runs_without_access_log_or_proxy_headers(monkeypatch):
    import timesheet_serving.__main__ as entry

    captured = {}
    monkeypatch.setattr(entry.uvicorn, "run", lambda app, **kwargs: captured.update(kwargs))
    monkeypatch.setattr(entry, "create_app", lambda: "app")
    entry.main()
    assert captured["access_log"] is False and captured["proxy_headers"] is False
    service = logging.getLogger("timesheet_serving")
    assert service.propagate is False and len(service.handlers) == 1
    service.propagate, service.handlers[:] = True, []
