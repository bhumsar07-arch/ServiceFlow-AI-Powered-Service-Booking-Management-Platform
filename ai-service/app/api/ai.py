"""AI feature endpoints. Internal only: every route requires the shared API key.

Each endpoint:
1. validates the request (Pydantic, with size limits),
2. builds a prompt from fixed instructions + the request data,
3. asks the LLM for a specific Pydantic class (structured output),
4. post-validates the answer against the inputs (ids must come from the lists we were given),
5. returns {success, data, meta} where meta has model, tokens and latency.
"""

import json
from datetime import date, timedelta
from typing import Annotated, Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.core.config import Settings, get_settings
from app.core.security import require_internal_api_key
from app.llm import prompts
from app.llm.provider import LLMError, LLMResult, StructuredLLM, build_llm
from app.schemas import (
    AnalyzeReviewIn,
    AssistantPlan,
    AssistantPlanIn,
    AssistantRecommendation,
    AssistantRecommendIn,
    Meta,
    ParsedServiceRequest,
    ParseRequestIn,
    ReviewAnalysis,
    ReviewsSummary,
    SummarizeReviewsIn,
    WorkOrderIn,
    WorkOrderSummary,
)

router = APIRouter(prefix="/internal/v1", tags=["ai"], dependencies=[Depends(require_internal_api_key)])


def get_llm(settings: Annotated[Settings, Depends(get_settings)]) -> StructuredLLM:
    """FastAPI dependency. Tests replace it with a fake via app.dependency_overrides."""
    try:
        return build_llm(settings)
    except LLMError as exc:
        raise _http_error(exc) from exc


LLM = Annotated[StructuredLLM, Depends(get_llm)]


def _http_error(exc: LLMError) -> HTTPException:
    return HTTPException(status_code=exc.status, detail={"code": exc.code, "message": str(exc)})


def _run(llm: StructuredLLM, schema: type[BaseModel], system: str, user: str) -> LLMResult:
    try:
        return llm.generate(schema, system, user)
    except LLMError as exc:
        raise _http_error(exc) from exc


def _envelope(data: dict[str, Any], result: LLMResult) -> dict[str, Any]:
    meta = Meta(model=result.model, inputTokens=result.input_tokens, outputTokens=result.output_tokens, latencyMs=result.latency_ms)
    return {"success": True, "data": data, "meta": meta.model_dump()}


def _local_today(now, tz_name: str) -> date:
    try:
        return now.astimezone(ZoneInfo(tz_name)).date()
    except ZoneInfoNotFoundError:
        return now.date()


def _to_local(value, tz_name: str):
    try:
        return value.astimezone(ZoneInfo(tz_name))
    except ZoneInfoNotFoundError:
        return value


def _now_line(now, tz_name: str) -> str:
    """Models are unreliable at timezone arithmetic, so we give them the LOCAL date and time directly."""
    local = _to_local(now, tz_name)
    tomorrow = local + timedelta(days=1)
    return (
        f"Current local date-time for the customer: {local.strftime('%A %d %B %Y, %H:%M')} ({tz_name}, UTC offset {local.strftime('%z')}). "
        f"Today is {local.date().isoformat()}; tomorrow is {tomorrow.date().isoformat()}. "
        f"Write any date-times you return with the offset {local.strftime('%z')[:3]}:{local.strftime('%z')[3:]}."
    )


def _services_block(services) -> str:
    return json.dumps([s.model_dump() for s in services], ensure_ascii=False)


def _chat_block(messages) -> str:
    return "\n".join(f"<customer_text role=\"{m.role}\">{m.content}</customer_text>" for m in messages)


# ---------- 1. Parse a free-text service request ----------


@router.post("/service-requests/parse")
def parse_service_request(body: ParseRequestIn, llm: LLM) -> dict[str, Any]:
    user = (
        f"{_now_line(body.now, body.timezone)}\n"
        f"Available services (JSON): {_services_block(body.services)}\n\n"
        f"<customer_text>{body.text}</customer_text>"
    )
    result = _run(llm, ParsedServiceRequest, prompts.PARSE_REQUEST, user)
    parsed: ParsedServiceRequest = result.value

    # Post-validation: never trust ids or dates blindly.
    by_id = {s.id: s for s in body.services}
    if parsed.serviceId not in by_id:
        parsed.serviceId = None
        parsed.confidence = min(parsed.confidence, 0.3)
    else:
        parsed.category = by_id[parsed.serviceId].category
    if parsed.preferredDate and parsed.preferredDate < _local_today(body.now, body.timezone):
        parsed.preferredDate = None

    return _envelope(parsed.model_dump(mode="json"), result)


# ---------- 2. Booking assistant ----------


@router.post("/assistant/plan")
def assistant_plan(body: AssistantPlanIn, llm: LLM) -> dict[str, Any]:
    user = (
        f"{_now_line(body.now, body.timezone)}\n"
        f"Available services (JSON): {_services_block(body.services)}\n\n"
        f"Conversation so far (latest last):\n{_chat_block(body.messages)}"
    )
    result = _run(llm, AssistantPlan, prompts.ASSISTANT_PLAN, user)
    plan: AssistantPlan = result.value

    valid_ids = {s.id for s in body.services}
    if plan.action == "search" and (plan.search is None or plan.search.serviceId not in valid_ids):
        # The model wanted to search but gave no usable service: ask instead of guessing.
        plan.action = "clarify"
        plan.search = None
        if not plan.reply.strip().endswith("?"):
            plan.reply = "Which service do you need? For example plumbing, electrical work or cleaning."
    if plan.action != "search":
        plan.search = None

    return _envelope(plan.model_dump(mode="json", by_alias=True), result)


@router.post("/assistant/recommend")
def assistant_recommend(body: AssistantRecommendIn, llm: LLM) -> dict[str, Any]:
    # Give the model ready-formatted local times so it never converts time zones itself.
    options = []
    for o in body.options:
        item = o.model_dump(mode="json")
        for slot, raw in zip(item["slots"], o.slots):
            slot["localTime"] = _to_local(raw.startTime, body.timezone).strftime("%a %d %b, %I:%M %p")
        options.append(item)
    user = (
        f"{_now_line(body.now, body.timezone)}\n"
        f"Provider options found by our system (JSON): {json.dumps(options, ensure_ascii=False)}\n\n"
        f"Conversation so far (latest last):\n{_chat_block(body.messages)}"
    )
    result = _run(llm, AssistantRecommendation, prompts.ASSISTANT_RECOMMEND, user)
    rec: AssistantRecommendation = result.value

    slots_by_provider = {o.providerId: {s.slotId for s in o.slots} for o in body.options}
    rec.recommendations = [
        r for r in rec.recommendations if r.providerId in slots_by_provider and r.slotId in slots_by_provider[r.providerId]
    ]
    return _envelope(rec.model_dump(mode="json"), result)


# ---------- 3. Reviews ----------


@router.post("/reviews/analyze")
def analyze_review(body: AnalyzeReviewIn, llm: LLM) -> dict[str, Any]:
    user = (
        f"Allowed categories: {json.dumps(body.allowedCategories)}\n"
        f"Star rating: {body.rating}/5\n"
        f"<review>{body.comment}</review>"
    )
    result = _run(llm, ReviewAnalysis, prompts.ANALYZE_REVIEW, user)
    analysis: ReviewAnalysis = result.value
    allowed = set(body.allowedCategories)
    analysis.categories = list(dict.fromkeys(c for c in analysis.categories if c in allowed))
    return _envelope(analysis.model_dump(mode="json"), result)


@router.post("/reviews/summarize")
def summarize_reviews(body: SummarizeReviewsIn, llm: LLM) -> dict[str, Any]:
    reviews = "\n".join(f"<review rating=\"{r.rating}\">{r.comment}</review>" for r in body.reviews)
    result = _run(llm, ReviewsSummary, prompts.SUMMARIZE_REVIEWS, f"{len(body.reviews)} recent reviews:\n{reviews}")
    return _envelope(result.value.model_dump(mode="json"), result)


# ---------- 4. Work-order summary ----------


@router.post("/work-orders/summarize")
def summarize_work_order(body: WorkOrderIn, llm: LLM) -> dict[str, Any]:
    user = (
        f"Service booked: {body.serviceName}\n"
        f"Scheduled: {body.scheduledStart.isoformat()} (timezone {body.timezone})\n"
        f"<customer_text>{body.description or '(no description given)'}</customer_text>"
    )
    result = _run(llm, WorkOrderSummary, prompts.WORK_ORDER, user)
    return _envelope(result.value.model_dump(mode="json"), result)
