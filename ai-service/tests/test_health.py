import pytest
from pydantic import ValidationError

from app.core.config import Settings


def test_health_is_public(client):
    response = client.get("/health")

    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["service"] == "serviceflow-ai"


def test_internal_status_rejects_missing_key(client):
    response = client.get("/internal/v1/status")

    assert response.status_code == 401


def test_internal_status_rejects_wrong_key(client):
    response = client.get("/internal/v1/status", headers={"X-Internal-Api-Key": "wrong-key"})

    assert response.status_code == 401


def test_internal_status_accepts_correct_key(client, auth_headers):
    response = client.get("/internal/v1/status", headers=auth_headers)

    assert response.status_code == 200
    assert response.json() == {
        "environment": "test",
        "llm_provider": "groq",
        "llm_configured": False,
    }


def test_internal_status_never_returns_secrets(client, auth_headers, settings):
    response = client.get("/internal/v1/status", headers=auth_headers)

    assert settings.internal_api_key not in response.text


def test_settings_reject_a_short_internal_key():
    with pytest.raises(ValidationError):
        Settings(_env_file=None, internal_api_key="short")


def test_settings_reject_an_unknown_llm_provider():
    with pytest.raises(ValidationError):
        Settings(_env_file=None, internal_api_key="x" * 32, llm_provider="openai")
