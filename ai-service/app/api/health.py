"""Health and status endpoints."""

from datetime import datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends
from pydantic import BaseModel

from app.core.config import Settings, get_settings
from app.core.security import require_internal_api_key

router = APIRouter()


class HealthResponse(BaseModel):
    status: str
    service: str
    timestamp: datetime


class StatusResponse(BaseModel):
    environment: str
    llm_provider: str
    llm_configured: bool


@router.get("/health", response_model=HealthResponse, tags=["health"])
def health() -> HealthResponse:
    """Public liveness check. Reveals nothing about configuration."""
    return HealthResponse(
        status="ok",
        service="serviceflow-ai",
        timestamp=datetime.now(timezone.utc),
    )


@router.get(
    "/internal/v1/status",
    response_model=StatusResponse,
    tags=["internal"],
    dependencies=[Depends(require_internal_api_key)],
)
def internal_status(settings: Annotated[Settings, Depends(get_settings)]) -> StatusResponse:
    """Authenticated status. Says whether an LLM key is configured, never the key itself."""
    return StatusResponse(
        environment=settings.environment,
        llm_provider=settings.llm_provider,
        llm_configured=settings.llm_configured,
    )
