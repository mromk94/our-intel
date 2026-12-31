from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health_returns_service_contract():
    response = client.get("/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["service"] == "our-intel-ai-engine"


def test_readiness():
    response = client.get("/ready")
    assert response.status_code == 200
    assert response.json()["status"] == "ready"


def test_capabilities_contract():
    response = client.get("/v1/capabilities")
    assert response.status_code == 200
    assert "capabilities" in response.json()
