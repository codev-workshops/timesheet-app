"""T1-T8, T10: service JWT authentication and identity (AC-1, AC-2)."""

import jwt
import pytest
import serving_stubs
from conftest import NOW, SECRET, A, auth, body, const, make_token, tenant_key

PROTECTED = [("post", "/predict"), ("get", "/model-info")]
RESPONSE_KEYS = {"predicted_hours", "lower", "upper", "interval_level", "confidence", "model_version"}


def call(client, method, path, headers=None):
    if method == "post":
        return client.post(path, json=body(), headers=headers or {})
    return client.get(path, headers=headers or {})


def test_t1_valid_jwt_and_body_returns_prediction_shape(ab):
    response = ab.post("/predict", json=body(), headers=auth(A))
    assert response.status_code == 200
    data = response.json()
    assert set(data) == RESPONSE_KEYS
    assert data["predicted_hours"] == 2.0 and data["confidence"] is None and data["interval_level"] == 0.9


@pytest.mark.parametrize("method,path", PROTECTED)
@pytest.mark.parametrize("header", [None, "Basic abc", f"Token {make_token()}", "Bearer", "Bearer a b"])
def test_t2_missing_or_non_bearer_authorization_is_401(ab, method, path, header):
    response = call(ab, method, path, {"Authorization": header} if header else None)
    assert response.status_code == 401
    assert response.json() == {"error": "Unauthorized"}


@pytest.mark.parametrize(
    "token",
    [
        make_token(secret="w" * 40),
        jwt.encode(
            {"sub": A, "aud": "timesheet-ml", "iss": "timesheet-backend", "iat": int(NOW), "exp": int(NOW) + 30},
            None,
            algorithm="none",
        ),
        "eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9." + make_token().split(".", 1)[1],
    ],
    ids=["bad-signature", "alg-none", "alg-rs256"],
)
def test_t3_bad_signature_and_wrong_algorithms_are_401(ab, token):
    assert ab.post("/predict", json=body(), headers={"Authorization": f"Bearer {token}"}).status_code == 401


@pytest.mark.parametrize(
    "claims",
    [
        {"iat": int(NOW) - 40, "exp": int(NOW) - 6},
        {"iat": int(NOW) - 1, "exp": int(NOW) + 60},
        {"iat": None},
        {"exp": None},
        {"iat": int(NOW) + 6, "exp": int(NOW) + 30},
        {"iat": "now"},
        {"iat": int(NOW), "exp": int(NOW)},
    ],
    ids=["expired-beyond-skew", "lifetime-61s", "no-iat", "no-exp", "iat-6s-future", "iat-not-number", "exp-eq-iat"],
)
def test_t4_time_claims_rejected(ab, claims):
    assert ab.post("/predict", json=body(), headers=auth(A, **claims)).status_code == 401


def test_t4_token_issued_4s_ahead_within_lifetime_is_accepted(ab):
    headers = auth(A, iat=int(NOW) + 4, exp=int(NOW) + 34)
    assert ab.post("/predict", json=body(), headers=headers).status_code == 200


def test_t4_expired_within_skew_is_accepted(ab):
    assert ab.post("/predict", json=body(), headers=auth(A, iat=int(NOW) - 30, exp=int(NOW) - 4)).status_code == 200


@pytest.mark.parametrize(
    "claims",
    [
        {"aud": "other"},
        {"iss": "other"},
        {"sub": ""},
        {"sub": "   "},
        {"sub": "not-an-email"},
        {"sub": None},
        {"sub": 42},
        {"cid": "5"},
        {"cid": True},
        {"cid": 0},
        {"cid": 1.5},
    ],
    ids=[
        "aud",
        "iss",
        "empty-sub",
        "blank-sub",
        "sub-not-email",
        "no-sub",
        "sub-int",
        "cid-str",
        "cid-bool",
        "cid-zero",
        "cid-float",
    ],
)
def test_t5_wrong_audience_issuer_subject_or_cid_is_401(ab, claims):
    sub = claims.pop("sub", A)
    token = make_token(sub, **claims)
    assert ab.post("/predict", json=body(), headers={"Authorization": f"Bearer {token}"}).status_code == 401


def test_t6_two_authorization_headers_are_401(ab):
    token = make_token(A)
    headers = [("Authorization", f"Bearer {token}"), ("Authorization", f"Bearer {token}")]
    assert ab.post("/predict", json=body(), headers=headers).status_code == 401


@pytest.mark.parametrize("field", ["user_email", "tenant", "user_key", "client_key"])
def test_t7_identity_fields_in_body_are_400(ab, field):
    response = ab.post("/predict", json=body(**{field: "b@x.com"}), headers=auth(A))
    assert response.status_code == 400
    assert response.json()["error"] == "Validation error"


def test_t7_identity_headers_are_ignored(ab):
    headers = {**auth(A), "x-user-email": "b@x.com", "x-tenant": tenant_key("b@x.com")}
    response = ab.post("/predict", json=body(), headers=headers)
    assert response.json()["predicted_hours"] == 2.0
    assert serving_stubs.CALLS[-1]["pipeline"] == "A"


def test_t8_health_is_unauthenticated_and_has_no_tenant_data(ab):
    response = ab.get("/health")
    assert response.status_code == 200
    assert set(response.json()) == {"status", "model_version"}


@pytest.mark.parametrize("secret", [None, "short-secret-31-bytes-xxxxxxxxx"], ids=["missing", "short"])
def test_t8_missing_or_short_jwt_secret_is_unhealthy_without_inference(serve, secret):
    assert len(SECRET) >= 32 and (secret is None or len(secret) == 31)
    client = serve({tenant_key(A): const(2.0)}, jwt_secret=secret)
    assert client.get("/health").status_code == 503
    assert client.get("/health").json() == {"status": "unhealthy", "reason": "auth_misconfigured"}
    for method, path in PROTECTED:
        for token_secret in (SECRET, secret or SECRET):
            response = call(client, method, path, {"Authorization": f"Bearer {make_token(A, secret=token_secret)}"})
            assert response.status_code == 503
            assert response.json() == {"error": "Prediction unavailable", "code": "model_unavailable"}
    assert serving_stubs.CALLS == []


@pytest.mark.parametrize("sub", [" A@X.com ", "A@x.COM", "a@x.com"])
def test_t10_subject_is_trimmed_and_lowercased(ab, sub):
    response = ab.post("/predict", json=body(), headers=auth(sub))
    assert response.status_code == 200 and response.json()["predicted_hours"] == 2.0
    assert serving_stubs.CALLS[-1]["features"]["user_key"] == tenant_key(A)
