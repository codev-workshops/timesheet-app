"""T31-T34: tenant and failed-auth rate limits, bounded inference with timeouts (AC-7)."""

import threading
import time

import pytest
import serving_stubs
from conftest import A, B, auth, body, const, tenant_key, wait_for

from timesheet_ml.training import TenantModel


def test_t31_tenant_limit_and_isolation(ab):
    for _ in range(60):
        assert ab.post("/predict", json=body(), headers=auth(A)).status_code == 200
    throttled = ab.post("/predict", json=body(), headers=auth(A))
    assert throttled.status_code == 429
    assert throttled.json() == {"error": "Rate limit exceeded"}
    assert int(throttled.headers["retry-after"]) >= 1
    assert ab.post("/predict", json=body(), headers=auth(B)).status_code == 200


def test_t32_window_reset(ab, clock):
    for _ in range(60):
        ab.post("/predict", json=body(), headers=auth(A))
    assert ab.post("/predict", json=body(), headers=auth(A)).status_code == 429
    clock.now += 59
    retry = ab.post("/predict", json=body(), headers=auth(A, now=clock.now))
    assert retry.status_code == 429 and retry.headers["retry-after"] == "1"
    clock.now += 1
    assert ab.post("/predict", json=body(), headers=auth(A, now=clock.now)).status_code == 200


def test_t33_failed_auth_limit_per_direct_peer(serve, clock):
    models = {tenant_key(A): const(2.0)}
    client = serve(models, peer="10.0.0.7")
    for i in range(5):
        assert client.post("/predict", json=body(), headers=auth(A)).status_code == 200
    for i in range(20):
        headers = {"X-Forwarded-For": f"192.0.2.{i}", "X-Real-IP": f"198.51.100.{i}"}
        if i % 2:
            response = client.post("/predict", json=body(), headers={**headers, "Authorization": "Bearer bad"})
            assert response.status_code == 401
        else:
            response = client.post("/predict", json=body(client_id=9), headers={**headers, **auth(A, cid=8)})
            assert response.status_code == 403
    for headers in ({"Authorization": "Bearer bad"}, {**auth(A, cid=8), "X-Forwarded-For": "203.0.113.9"}):
        payload = body(client_id=9) if "X-Forwarded-For" in headers else body()
        throttled = client.post("/predict", json=payload, headers=headers)
        assert throttled.status_code == 429 and int(throttled.headers["retry-after"]) >= 1
        assert throttled.json() == {"error": "Rate limit exceeded"}
    assert client.post("/predict", json=body(), headers=auth(A)).status_code == 200
    model_info = client.get("/model-info", headers={"Authorization": "Bearer bad"})
    assert model_info.status_code == 429 and model_info.json() == {"error": "Rate limit exceeded"}

    other_peer = client.app  # same app, different direct peer
    from starlette.testclient import TestClient

    with TestClient(other_peer, client=("10.0.0.8", 1)) as other:
        assert other.post("/predict", json=body(), headers={"Authorization": "Bearer bad"}).status_code == 401
    clock.now += 60
    assert client.post("/predict", json=body(), headers={"Authorization": "Bearer bad"}).status_code == 401


def test_t34_timeout_at_deadline_while_health_stays_responsive(serve):
    client = serve({tenant_key(A): TenantModel(serving_stubs.SleepPipeline(2.0, 1.2), 2.0, 0.5)})
    result = {}

    def call():
        started = time.monotonic()
        result["response"] = client.post("/predict", json=body(), headers=auth(A))
        result["elapsed"] = time.monotonic() - started
        result["finished_at"] = time.monotonic()

    worker = threading.Thread(target=call)
    worker.start()
    assert wait_for(lambda: any(c["pipeline"] == "sleep-start" for c in serving_stubs.CALLS))
    health_started = time.monotonic()
    assert client.get("/health").status_code == 200
    assert time.monotonic() - health_started < 0.2
    worker.join(5)
    response = result["response"]
    assert response.status_code == 503
    assert response.json() == {"error": "Prediction unavailable", "code": "timeout"}
    assert 1.0 - 0.05 <= result["elapsed"] <= 1.0 + 0.15
    assert wait_for(lambda: any(c["pipeline"] == "sleep-end" for c in serving_stubs.CALLS))
    end = next(c["at"] for c in serving_stubs.CALLS if c["pipeline"] == "sleep-end")
    assert result["finished_at"] < end


def test_t34_worker_cap_rejects_without_queueing(serve):
    serving_stubs.EVENTS["release"] = threading.Event()
    client = serve(
        {tenant_key(A): TenantModel(serving_stubs.GatedPipeline(2.0), 2.0, 0.5), tenant_key(B): const(4.0)},
        timeout_ms=200,
    )
    responses = []
    threads = [
        threading.Thread(target=lambda: responses.append(client.post("/predict", json=body(), headers=auth(A))))
        for _ in range(2)
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(5)
    assert [r.json()["code"] for r in responses] == ["timeout", "timeout"]
    starts = lambda: sum(c["pipeline"] == "gated-start" for c in serving_stubs.CALLS)  # noqa: E731
    assert starts() == 2
    for sub in (A, B):
        response = client.post("/predict", json=body(), headers=auth(sub))
        assert response.status_code == 503 and response.json()["code"] == "timeout"
    assert starts() == 2 and not any(c["pipeline"] == "const" for c in serving_stubs.CALLS)
    serving_stubs.EVENTS["release"].set()
    assert wait_for(lambda: client.app.state.service.slots._value == 2)
    assert client.post("/predict", json=body(), headers=auth(B)).json()["predicted_hours"] == 4.0


@pytest.mark.parametrize("limit", [1, 3])
def test_limiter_retry_after_counts_down(limit):
    from conftest import Clock
    from timesheet_serving.limits import FixedWindowLimiter

    clock = Clock(100.0)
    limiter = FixedWindowLimiter(limit, 60, clock)
    for _ in range(limit):
        assert limiter.acquire("k") is None
    assert limiter.acquire("k") == 60
    clock.now += 30.5
    assert limiter.acquire("k") == 30
    clock.now += 30
    assert limiter.acquire("k") is None
