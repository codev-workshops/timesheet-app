from fastapi.testclient import TestClient

from app import app

client = TestClient(app)


def test_health():
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "OK", "modelLoaded": True}


def test_predict_returns_hours_in_range():
    response = client.post(
        "/predict", json={"clientId": 1, "description": "Implement CSV export feature", "date": "2025-04-07"}
    )
    assert response.status_code == 200
    assert 0 < response.json()["predictedHours"] <= 24


def test_feature_work_predicts_longer_than_meetings():
    def hours(description):
        payload = {"clientId": 2, "description": description, "date": "2025-04-08"}
        return client.post("/predict", json=payload).json()["predictedHours"]

    assert hours("Implement SSO login feature for mobile app") > hours("Weekly sync meeting with QA team")


def test_unknown_client_is_accepted():
    response = client.post("/predict", json={"clientId": 999, "description": "Code review", "date": "2025-04-08"})
    assert response.status_code == 200


def test_rejects_invalid_payload():
    response = client.post("/predict", json={"clientId": 0, "description": "", "date": "not-a-date"})
    assert response.status_code == 422
