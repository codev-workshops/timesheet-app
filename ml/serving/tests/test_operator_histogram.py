"""COD-18 QE02: privacy-preserving online counts through the real prediction route."""

from conftest import A, B, auth, body, const, make_token, tenant_key

ROUTE = "/operator/prediction-histogram"


def test_qe02_histogram_suppression_and_operator_access(serve, clock):
    operator = {"authorization": "Bearer synthetic-test-operator"}
    models = {tenant_key(A): const(0.5), tenant_key(B): const(1.0)}
    client = serve(models, operator_token="synthetic-test-operator")
    assert client.get(ROUTE).status_code == 401
    assert client.get(ROUTE, headers=auth()).status_code == 403
    assert client.get(ROUTE, headers={**operator, "x-user-email": A}).status_code == 403
    assert client.post("/predict", json={}, headers=auth()).status_code == 400
    for user, count in ((A, 9), (B, 10)):
        for _ in range(count):
            assert client.post("/predict", json=body(), headers=auth(user)).status_code == 200
    report = client.get(ROUTE, headers=operator).json()
    assert (report["status"], report["total"]) == ("insufficient_data", 19)
    assert "buckets" not in report
    assert client.post("/predict", json=body(), headers=auth(B)).status_code == 200
    report = client.get(ROUTE, headers=operator).json()
    assert (report["status"], report["total"]) == ("ok", 20)
    assert report["buckets"]["0-0.5h"] is None
    assert report["buckets"]["0.5-1h"] == 11
    assert "0-0.5h" in report["suppressed_buckets"]
    assert client.post("/predict", json=body(), headers=auth(A)).status_code == 200
    assert client.get(ROUTE, headers=operator).json()["buckets"]["0-0.5h"] == 10
    assert all(value not in str(report) for value in (A, B, tenant_key(A), "predicted_hours"))
    assert serve(models).get(ROUTE, headers=operator).status_code == 503
    assert serve(models, operator_token=make_token()).get(ROUTE, headers=auth()).status_code == 403
    restarted = serve(models, operator_token="synthetic-test-operator")
    assert restarted.get(ROUTE, headers=operator).json()["total"] == 0
    clock.now += 300
    assert client.get(ROUTE, headers=operator).json()["total"] == 0
