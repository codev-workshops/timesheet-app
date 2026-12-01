"""T23-T27: request validation and description scrubbing (AC-5)."""

import datetime as dt
import json
import time

import pytest
import serving_stubs
from conftest import A, auth, body, tenant_key
from timesheet_serving import app as app_module

from timesheet_ml.training import TenantModel

SECRET_INPUT = "canary-7f3a"


@pytest.fixture
def recording(serve):
    return serve({tenant_key(A): TenantModel(serving_stubs.RecordingPipeline(2.0), 2.0, 0.5)})


def post(client, payload, **headers):
    return client.post("/predict", json=payload, headers={**auth(A), **headers})


def fields(response):
    assert response.status_code == 400
    data = response.json()
    assert data["error"] == "Validation error"
    assert SECRET_INPUT not in response.text
    return {d["field"] for d in data["details"]}


@pytest.mark.parametrize(
    "payload",
    [{}, body(""), body("   "), body("x" * 1001), body(5), body(None), body(["a"]), body({"a": SECRET_INPUT})],
    ids=["missing", "empty", "blank", "1001", "int", "null", "list", "object"],
)
def test_t23_invalid_description(recording, payload):
    assert fields(post(recording, payload)) == {"description"}


def test_t23_description_of_1000_chars_is_accepted(recording):
    assert post(recording, body("x" * 1000)).status_code == 200


@pytest.mark.parametrize("value", [0, -1, 1.5, "5", True, 5.0], ids=["zero", "neg", "float", "str", "bool", "5.0"])
def test_t24_invalid_client_id(recording, value):
    assert fields(post(recording, body(client_id=value))) == {"client_id"}


@pytest.mark.parametrize("payload", [body(client_id=None), body()], ids=["null", "absent"])
def test_t24_null_or_absent_client_id_is_accepted(recording, payload):
    assert post(recording, payload).status_code == 200


@pytest.mark.parametrize(
    "value",
    [
        "2025-02-30",
        "2025-13-01",
        "2025-02-01T10:00:00Z",
        "2025-02-01 10:00",
        "01/02/2025",
        "20250201",
        "2025-2-1",
        20250201,
        "２０２５-02-01",
    ],
)
def test_t25_invalid_dates(recording, value):
    assert fields(post(recording, body(date=value))) == {"date"}


def test_t25_explicit_date_is_preserved_and_weekday_derived(recording):
    for date, weekday in (("2025-02-03", 0), ("2025-02-08", 5)):
        assert post(recording, body(date=date)).status_code == 200
        call = serving_stubs.CALLS[-1]
        assert call["features"]["date"] == date
        assert call["frame"]["weekday"] == weekday


@pytest.mark.parametrize("payload", [body(), body(date=None)], ids=["absent", "null"])
def test_t25_missing_date_uses_utc_today(serve, clock, monkeypatch, payload):
    monkeypatch.setenv("TZ", "Asia/Colombo")
    time.tzset()
    try:
        clock.now = dt.datetime(2026, 3, 1, 23, 0, tzinfo=dt.timezone.utc).timestamp()
        assert dt.date.fromtimestamp(clock.now).isoformat() == "2026-03-02"  # local date differs
        client = serve({tenant_key(A): TenantModel(serving_stubs.RecordingPipeline(2.0), 2.0, 0.5)})
        response = client.post("/predict", json=payload, headers=auth(A, now=clock.now))
        assert response.status_code == 200
        assert serving_stubs.CALLS[-1]["features"]["date"] == "2026-03-01"
    finally:
        monkeypatch.delenv("TZ")
        time.tzset()


def test_t26_unknown_fields(recording):
    response = post(recording, body(**{SECRET_INPUT: 1}))
    assert fields(response) == {"body"}


@pytest.mark.parametrize("raw", [b"{", b'{"description": "a",}', b"[]", b'["a"]', b"5", b'"text"', b"null", b"\xff"])
def test_t26_malformed_and_non_object_json(recording, raw):
    response = recording.post("/predict", content=raw, headers={**auth(A), "content-type": "application/json"})
    assert fields(response) == {"body"}


@pytest.mark.parametrize("content_type", ["text/plain", None, "application/x-www-form-urlencoded"])
def test_t26_non_json_content_type_is_415(recording, content_type):
    headers = {**auth(A), **({"content-type": content_type} if content_type else {})}
    response = recording.post("/predict", content=json.dumps(body()).encode(), headers=headers)
    assert response.status_code == 415
    assert response.json() == {"error": "Unsupported media type"}


def test_t26_charset_parameter_is_accepted(recording):
    raw = json.dumps(body()).encode()
    headers = {**auth(A), "content-type": "application/json; charset=utf-8"}
    assert recording.post("/predict", content=raw, headers=headers).status_code == 200


def test_t26_oversized_body_with_declared_length_is_413(recording):
    raw = json.dumps(body("x" * (16 * 1024))).encode()
    response = recording.post("/predict", content=raw, headers={**auth(A), "content-type": "application/json"})
    assert response.status_code == 413
    assert response.json() == {"error": "Payload too large"}


def test_t26_oversized_streamed_body_is_413(recording):
    def chunks():
        yield b'{"description": "'
        for _ in range(20):
            yield b"x" * 1024
        yield b'"}'

    headers = {**auth(A), "content-type": "application/json"}
    response = recording.post("/predict", content=chunks(), headers=headers)
    assert "content-length" not in {k.lower() for k in response.request.headers}
    assert response.status_code == 413
    assert serving_stubs.CALLS == []


def test_t26_body_exactly_16kib_is_parsed(recording):
    raw = json.dumps(body("x" * 900)).encode()
    raw = raw[:-1] + b" " * (16 * 1024 - len(raw)) + b"}"
    assert len(raw) == 16 * 1024
    assert (
        recording.post("/predict", content=raw, headers={**auth(A), "content-type": "application/json"}).status_code
        == 200
    )


def test_t27_validation_never_echoes_input(recording):
    for payload in (body(SECRET_INPUT * 100), body(SECRET_INPUT, client_id=SECRET_INPUT), body(date=SECRET_INPUT)):
        response = post(recording, payload)
        assert response.status_code == 400 and SECRET_INPUT not in response.text


def test_t27_description_is_scrubbed_before_the_pipeline(recording, monkeypatch):
    scrubber_calls = []
    real = app_module.build_scrubber

    def spy(client_names, user_emails=()):
        scrubber_calls.append((list(client_names), list(user_emails)))
        return real(client_names, user_emails=user_emails)

    monkeypatch.setattr(app_module, "build_scrubber", spy)
    text = "Call with carol.foreign@contoso.example and +1 415 555 0134 about the Nguyen migration"
    assert post(recording, body(text)).status_code == 200
    assert scrubber_calls == [([], [A])]
    sent = serving_stubs.CALLS[-1]["features"]["description"]
    assert "<EMAIL>" in sent and "<PHONE>" in sent and "<NAME>" in sent
    for original in ("carol.foreign", "contoso", "555", "0134", "Nguyen"):
        assert original not in sent
