"""T37-T39: latency harness, Compose harness, and the published consumer contract (AC-10..AC-12)."""

import asyncio
import json
import os
import subprocess
import sys
from pathlib import Path

import jsonschema
import pytest
from timesheet_serving.contract import CONTRACT_DIR, openapi_document

SERVING_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVING_ROOT / "scripts"))

import latency  # noqa: E402

FIXTURES = {
    "predict_response.example.json": "200",
    "error_400.example.json": "400",
    "error_401.example.json": "401",
    "error_403.example.json": "403",
    "error_429.example.json": "429",
    "error_503.example.json": "503",
    "error_503_tenant_model_unavailable.example.json": "503",
    "error_503_timeout.example.json": "503",
}


@pytest.fixture(scope="module")
def openapi():
    return json.loads((CONTRACT_DIR / "openapi.json").read_text())


def _validate(instance, schema, document):
    jsonschema.Draft202012Validator({**schema, "components": document["components"]}).validate(instance)


def test_t37_in_process_latency_p95_under_100ms():
    result = asyncio.run(latency.run_benchmark(requests=1000, warmup=50))
    print(json.dumps(result))
    assert result["requests"] == 1000
    assert result["p95_ms"] < latency.P95_LIMIT_MS


@pytest.mark.skipif(os.environ.get("RUN_COMPOSE_SMOKE") != "1", reason="needs Docker; CI serving-compose job runs it")
def test_t38_compose_harness():
    subprocess.run(["bash", str(SERVING_ROOT / "scripts" / "compose_smoke.sh")], check=True)


def test_t39_committed_openapi_matches_live_app():
    assert (CONTRACT_DIR / "openapi.json").read_text() == openapi_document()


def test_t39_fixtures_validate_against_openapi(openapi):
    predict = openapi["paths"]["/predict"]["post"]
    request_schema = predict["requestBody"]["content"]["application/json"]["schema"]
    _validate(json.loads((CONTRACT_DIR / "predict_request.example.json").read_text()), request_schema, openapi)
    with pytest.raises(jsonschema.ValidationError):
        _validate({"description": "x", "user_email": "a@x.com"}, request_schema, openapi)
    codes = set()
    for name, status in FIXTURES.items():
        instance = json.loads((CONTRACT_DIR / name).read_text())
        response = predict["responses"][status]
        _validate(instance, response["content"]["application/json"]["schema"], openapi)
        assert "X-Request-ID" in response["headers"]
        if status == "503":
            codes.add(instance["code"])
    assert codes == {"model_unavailable", "tenant_model_unavailable", "timeout"}
    assert predict["responses"]["429"]["headers"]["Retry-After"]["schema"]["type"] == "integer"
    assert openapi["paths"]["/model-info"]["get"]["responses"]["429"]["headers"]["Retry-After"]


def test_t39_every_documented_response_has_request_id(openapi):
    for path, methods in openapi["paths"].items():
        for method, operation in methods.items():
            for status, response in operation["responses"].items():
                assert "X-Request-ID" in response.get("headers", {}), (path, method, status)
    assert set(openapi["paths"]) == {"/predict", "/health", "/model-info"}


def test_t39_live_responses_match_documented_schemas(ab, openapi):
    from conftest import A, auth, body

    for response, status in (
        (ab.post("/predict", json=body(), headers=auth(A)), "200"),
        (ab.post("/predict", json={}, headers=auth(A)), "400"),
        (ab.post("/predict", json=body()), "401"),
    ):
        schema = openapi["paths"]["/predict"]["post"]["responses"][status]["content"]["application/json"]["schema"]
        assert response.status_code == int(status)
        _validate(response.json(), schema, openapi)
