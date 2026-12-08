"""Request and response models.

Two kinds of model live here:
- *In models: what the Express backend sends. Validated strictly, with size
  limits, so a huge or malformed request is refused before any LLM cost.
- *Out models: what the LLM must return (structured output). The Field
  descriptions are sent to the model as part of the schema, so they double
  as instructions.
"""

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field

# ---------- shared ----------


class ServiceRef(BaseModel):
    id: str = Field(max_length=64)
    name: str = Field(max_length=150)
    category: str = Field(max_length=150)


class ChatMessage(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=2000)


class Meta(BaseModel):
    model: str
    inputTokens: int | None = None
    outputTokens: int | None = None
    latencyMs: int


# ---------- 1. service request parsing ----------


class ParseRequestIn(BaseModel):
    text: str = Field(min_length=1, max_length=1000)
    services: list[ServiceRef] = Field(max_length=500)
    now: datetime
    timezone: str = Field(max_length=64)


class ParsedServiceRequest(BaseModel):
    serviceId: str | None = Field(None, description="id of the best matching service from the provided list, or null if none fits")
    category: str | None = Field(None, description="category of that service, copied from the list")
    problemSummary: str = Field(description="one short sentence describing the problem in plain words", max_length=300)
    urgency: Literal["LOW", "MEDIUM", "HIGH", "EMERGENCY"] = Field(
        description="EMERGENCY only for immediate danger (gas leak, fire, sparking wires, flooding)"
    )
    preferredDate: date | None = Field(None, description="ISO date (YYYY-MM-DD) the customer wants, resolved from words like 'tomorrow'")
    preferredTimeWindow: Literal["MORNING", "AFTERNOON", "EVENING", "ANY"] | None = None
    city: str | None = Field(None, max_length=100)
    budgetMax: float | None = Field(None, ge=0, description="maximum budget in rupees if stated")
    followUpQuestions: list[str] = Field(default_factory=list, max_length=3, description="questions to ask if key details are missing")
    safetyNotice: str | None = Field(None, description="short safety advice only when there is danger, otherwise null")
    confidence: float = Field(ge=0, le=1, description="how confident the service match is")


# ---------- 2. booking assistant ----------


class AssistantPlanIn(BaseModel):
    messages: list[ChatMessage] = Field(min_length=1, max_length=30)
    services: list[ServiceRef] = Field(max_length=500)
    now: datetime
    timezone: str = Field(max_length=64)


class SearchCriteria(BaseModel):
    serviceId: str = Field(description="id of a service from the provided list")
    city: str | None = Field(None, max_length=100)
    from_: datetime | None = Field(None, alias="from", description="start of the time window, ISO 8601 with offset")
    to: datetime | None = Field(None, description="end of the time window, ISO 8601 with offset")
    maxPrice: float | None = Field(None, ge=0)

    model_config = {"populate_by_name": True}


class AssistantPlan(BaseModel):
    action: Literal["search", "clarify", "answer"] = Field(
        description="search: enough details to look for providers; clarify: ask the customer a question; answer: a general reply"
    )
    reply: str = Field(max_length=800, description="what to say to the customer now")
    search: SearchCriteria | None = Field(None, description="required when action is search")


class SlotOption(BaseModel):
    slotId: str
    startTime: datetime
    endTime: datetime


class ProviderOption(BaseModel):
    providerId: str
    businessName: str
    city: str
    averageRating: float
    reviewCount: int
    experienceYears: int
    price: float
    serviceName: str
    slots: list[SlotOption] = Field(max_length=10)


class AssistantRecommendIn(BaseModel):
    messages: list[ChatMessage] = Field(min_length=1, max_length=30)
    options: list[ProviderOption] = Field(min_length=1, max_length=10)
    now: datetime
    timezone: str = Field(max_length=64)


class Recommendation(BaseModel):
    providerId: str = Field(description="must be one of the given providerId values")
    slotId: str = Field(description="must be one of that provider's slotId values")
    reason: str = Field(max_length=300)


class AssistantRecommendation(BaseModel):
    reply: str = Field(max_length=1000, description="friendly explanation of the options, ending by asking the customer to pick one and press Book")
    recommendations: list[Recommendation] = Field(default_factory=list, max_length=3)


# ---------- 3. reviews ----------


class AnalyzeReviewIn(BaseModel):
    rating: int = Field(ge=1, le=5)
    comment: str = Field(min_length=1, max_length=4000)
    allowedCategories: list[str] = Field(max_length=30)


class ReviewAnalysis(BaseModel):
    sentiment: Literal["POSITIVE", "NEUTRAL", "NEGATIVE"]
    categories: list[str] = Field(default_factory=list, description="zero or more values from the allowed category list")
    summary: str = Field(max_length=300, description="one short neutral sentence")


class ReviewItem(BaseModel):
    rating: int = Field(ge=1, le=5)
    comment: str = Field(min_length=1, max_length=1000)


class SummarizeReviewsIn(BaseModel):
    reviews: list[ReviewItem] = Field(min_length=1, max_length=50)


class ReviewsSummary(BaseModel):
    summary: str = Field(max_length=600)
    strengths: list[str] = Field(default_factory=list, max_length=5)
    improvements: list[str] = Field(default_factory=list, max_length=5)


# ---------- 4. work orders ----------


class WorkOrderIn(BaseModel):
    serviceName: str = Field(max_length=150)
    description: str = Field(default="", max_length=2000)
    scheduledStart: datetime
    timezone: str = Field(max_length=64)


class WorkOrderSummary(BaseModel):
    title: str = Field(max_length=120)
    summary: str = Field(max_length=600)
    likelyTasks: list[str] = Field(default_factory=list, max_length=8, description="possible tasks, phrased as possibilities, not diagnoses")
    toolsAndMaterials: list[str] = Field(default_factory=list, max_length=10)
    questionsForCustomer: list[str] = Field(default_factory=list, max_length=5)
    safetyNotes: list[str] = Field(default_factory=list, max_length=5)
    urgency: Literal["LOW", "MEDIUM", "HIGH", "EMERGENCY"]
