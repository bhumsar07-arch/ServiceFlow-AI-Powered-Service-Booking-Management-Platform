# ADR 0008: AI orchestration — the LLM suggests, the backend decides

**Status:** Accepted

## Context

The platform has four AI features: parsing a free-text service request, a booking assistant, review analysis and work-order summaries. LLMs can hallucinate ids, invent providers, follow instructions hidden in user text, and be slow or unavailable.

## Decision

1. **Separation.** All LLM calls live in the Python AI service (ADR 0002). It holds the provider API key, has no database access and is reachable only with a shared internal key.
2. **Provider abstraction.** Features call `StructuredLLM.generate(schema, system, user)`. `LangChainLLM` implements it for Groq and Gemini; tests use a fake. Switching provider is `LLM_PROVIDER=gemini`.
3. **Structured output only.** Every call returns a Pydantic model (`with_structured_output`). Output that does not fit the schema is a 502, never passed through.
4. **Grounding without RAG.** Everything the model needs (the service list, the real provider options, the current date and timezone) is put directly in the prompt. There are no embeddings, vector stores or similarity search.
5. **Validate twice.** The AI service drops ids not present in its inputs; the Express backend checks again against the database (`ai.service.js`). A hallucinated provider can never reach the user.
6. **The LLM never writes bookings.** The assistant runs in two steps: *plan* (the model returns search criteria as structured data, a "tool call"), then *recommend* (the model explains real options our code fetched). Booking happens only when the customer presses "Book" and confirms, through the normal `POST /bookings` endpoint with all its checks.
7. **Prompt-injection hygiene.** User text is wrapped in `<customer_text>` / `<review>` tags and the system prompt says it is data. This reduces risk; the real safety comes from points 5 and 6 (the model has nothing dangerous it can do).
8. **Failure handling.** Missing key → 503 `AI_NOT_CONFIGURED`; timeout → 504; anything else → 502. The rest of the platform keeps working. Review analysis runs in a background job so an LLM outage never blocks saving a review.
9. **Cost control.** Per-user rate limit on AI endpoints (40/hour), input size limits before any LLM call, and usage logging (model, tokens, latency — never prompt text) in `ai_interactions`.

## Consequences

- AI features are optional: without an API key the product is fully usable, and the UI shows a clear message.
- Two hops (browser → Express → AI service) add a little latency, in exchange for keeping secrets and validation in one place.
- Prompt quality with real models has not been evaluated in this repository (no API key was available during development); behaviour is verified with a fake LLM.
