"""ServiceFlow AI service entry point.

Run locally with:  uvicorn app.main:app --reload --port 8100
"""

from fastapi import FastAPI

from app.api import ai, health
from app.core.config import get_settings


def create_app() -> FastAPI:
    settings = get_settings()

    app = FastAPI(
        title="ServiceFlow AI Service",
        version="0.1.0",
        description="Internal LLM service. Called only by the ServiceFlow Express backend.",
        # Interactive docs are useful in development but should not be public in production.
        docs_url=None if settings.is_production else "/docs",
        redoc_url=None,
        openapi_url=None if settings.is_production else "/openapi.json",
    )

    app.include_router(health.router)
    app.include_router(ai.router)
    return app


app = create_app()
