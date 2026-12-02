from fastapi.testclient import TestClient

from app.main import app


client = TestClient(app)


def test_health_endpoint_returns_ok() -> None:
    response = client.get("/health")
    assert response.status_code == 200

    payload = response.json()
    assert payload["status"] == "ok"
    assert payload["service"] == "processor"
    assert payload["milestone"] == "mvp-0"
    assert isinstance(payload["timestamp"], str)
    assert isinstance(payload["uptime_seconds"], (int, float))
    assert payload["details"]["ai_models"] is False
    assert payload["details"]["geometry_engine"] is False
    assert payload["details"]["dwg_adapter"] is False
