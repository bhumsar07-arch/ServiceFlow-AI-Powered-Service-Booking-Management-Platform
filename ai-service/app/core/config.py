"""Typed application settings, loaded from environment variables / ai-service/.env."""

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

# ai-service/.env, found relative to this file so the working directory does not matter.
ENV_FILE = Path(__file__).resolve().parents[2] / ".env"


class Settings(BaseSettings):
    """Pydantic validates these at startup, so a missing secret fails fast with a clear message."""

    model_config = SettingsConfigDict(env_file=ENV_FILE, env_file_encoding="utf-8", extra="ignore")

    environment: Literal["development", "test", "production"] = "development"

    # Shared secret that the Express backend must send on every internal call.
    internal_api_key: str = Field(min_length=16)

    # LLM configuration (used from Milestone 5).
    llm_provider: Literal["groq", "gemini"] = "groq"
    llm_model: str = ""
    groq_api_key: str = ""
    gemini_api_key: str = ""
    llm_timeout_seconds: float = Field(default=30, gt=0, le=120)

    @property
    def is_production(self) -> bool:
        return self.environment == "production"

    @property
    def llm_configured(self) -> bool:
        """True when an API key exists for the selected provider."""
        key = self.groq_api_key if self.llm_provider == "groq" else self.gemini_api_key
        return bool(key.strip())


@lru_cache
def get_settings() -> Settings:
    """Cached so the .env file is read once. Tests override this dependency."""
    return Settings()
