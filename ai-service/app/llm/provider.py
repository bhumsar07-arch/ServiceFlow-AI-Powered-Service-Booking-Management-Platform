"""LLM provider abstraction.

Every feature asks for ONE thing: "given these instructions, return an object
of this Pydantic class". How that happens (Groq, Gemini, a fake in tests) is
hidden behind the `StructuredLLM` protocol, so switching providers is a
configuration change (LLM_PROVIDER=gemini), not a code change.

Structured output: LangChain's `with_structured_output(Schema)` sends the
schema to the model as a tool/JSON schema and parses the reply into the
Pydantic class. If the model returns something that does not fit the schema,
parsing fails and we answer 502 instead of passing garbage on.
"""

from __future__ import annotations

import time
from dataclasses import dataclass
from typing import Protocol, TypeVar

from pydantic import BaseModel

from app.core.config import Settings

T = TypeVar("T", bound=BaseModel)

DEFAULT_MODELS = {
    "groq": "llama-3.3-70b-versatile",
    "gemini": "gemini-3.5-flash-lite",
}


class LLMError(Exception):
    """Base class. `code` and `status` become the HTTP error the backend sees."""

    status = 502
    code = "LLM_ERROR"


class LLMNotConfigured(LLMError):
    status = 503
    code = "LLM_NOT_CONFIGURED"


class LLMTimeout(LLMError):
    status = 504
    code = "LLM_TIMEOUT"


class LLMBadOutput(LLMError):
    status = 502
    code = "LLM_BAD_OUTPUT"


@dataclass
class LLMResult:
    value: BaseModel
    model: str
    input_tokens: int | None
    output_tokens: int | None
    latency_ms: int


class StructuredLLM(Protocol):
    def generate(self, schema: type[T], system: str, user: str) -> LLMResult: ...


class LangChainLLM:
    """Real implementation backed by LangChain chat models."""

    def __init__(self, settings: Settings):
        self.settings = settings
        self.model_name = settings.llm_model or DEFAULT_MODELS[settings.llm_provider]
        self._chat = None

    def _chat_model(self):
        if self._chat is not None:
            return self._chat
        s = self.settings
        # Imported lazily so the service starts (and tests run) without touching provider SDKs.
        if s.llm_provider == "groq":
            from langchain_groq import ChatGroq

            self._chat = ChatGroq(
                model=self.model_name,
                api_key=s.groq_api_key,
                temperature=0.1,  # low: we want consistent extraction, not creativity
                timeout=s.llm_timeout_seconds,
                max_retries=1,
            )
        else:
            from langchain_google_genai import ChatGoogleGenerativeAI

            self._chat = ChatGoogleGenerativeAI(
                model=self.model_name,
                google_api_key=s.gemini_api_key,
                temperature=0.1,
                timeout=s.llm_timeout_seconds,
                max_retries=1,
            )
        return self._chat

    def generate(self, schema: type[T], system: str, user: str) -> LLMResult:
        structured = self._chat_model().with_structured_output(schema, include_raw=True)
        started = time.perf_counter()
        try:
            out = structured.invoke([("system", system), ("human", user)])
        except Exception as exc:  # provider SDKs raise many different types
            name = type(exc).__name__.lower()
            if "timeout" in name or "timed out" in str(exc).lower():
                raise LLMTimeout("The language model did not answer in time.") from exc
            raise LLMError(f"Language model call failed ({type(exc).__name__}).") from exc
        latency_ms = int((time.perf_counter() - started) * 1000)

        parsed = out.get("parsed")
        if parsed is None or out.get("parsing_error") is not None:
            raise LLMBadOutput("The language model returned output that did not match the expected format.")

        usage = getattr(out.get("raw"), "usage_metadata", None) or {}
        return LLMResult(
            value=parsed,
            model=self.model_name,
            input_tokens=usage.get("input_tokens"),
            output_tokens=usage.get("output_tokens"),
            latency_ms=latency_ms,
        )


def build_llm(settings: Settings) -> StructuredLLM:
    if not settings.llm_configured:
        raise LLMNotConfigured(
            f"No API key configured for LLM provider '{settings.llm_provider}'. "
            "Set GROQ_API_KEY or GEMINI_API_KEY in ai-service/.env."
        )
    return LangChainLLM(settings)
