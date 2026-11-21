"""Shared pytest fixtures.

Tests never read the real .env file: settings are replaced with known test
values, so the suite behaves the same on every machine.
"""

import os

import pytest
from fastapi.testclient import TestClient

TEST_API_KEY = "test-internal-api-key-0123456789"

# app.main builds an app at import time. This lets that import succeed on a
# machine (such as CI) that has no .env file. It must run before app imports.
os.environ.setdefault("INTERNAL_API_KEY", TEST_API_KEY)

from app.core.config import Settings, get_settings  # noqa: E402


@pytest.fixture
def settings() -> Settings:
    return Settings(
        _env_file=None,
        environment="test",
        internal_api_key=TEST_API_KEY,
        llm_provider="groq",
        groq_api_key="",
        gemini_api_key="",
    )


@pytest.fixture
def client(settings: Settings, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    # create_app() calls get_settings() directly, and routes receive it through
    # Depends(), so both paths are pointed at the test settings.
    monkeypatch.setattr("app.main.get_settings", lambda: settings)
    from app.main import create_app

    app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    return TestClient(app)


@pytest.fixture
def auth_headers() -> dict[str, str]:
    return {"X-Internal-Api-Key": TEST_API_KEY}
