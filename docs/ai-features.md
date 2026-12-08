# AI features

All four features follow ADR 0008: the LLM returns structured data, our code validates it against real data, and only our code acts. No RAG, embeddings or vector databases are used.

| Feature | Who | Endpoint (backend) | AI service endpoint | Output |
|---|---|---|---|---|
| Service request parsing | Customer | `POST /api/v1/ai/parse-request` | `/internal/v1/service-requests/parse` | service id (from our list), urgency, ISO date, time window, city, budget, follow-up questions, safety notice |
| Booking assistant | Customer | `POST /api/v1/ai/assistant/chat` | `/assistant/plan`, `/assistant/recommend` | reply + recommended real providers and slots |
| Review analysis | Background job | (automatic after `POST /reviews`) | `/reviews/analyze` | sentiment, categories from a fixed list, one-line summary |
| Review summary | Provider, admin | `POST /reviews/mine/summary`, `POST /admin/providers/:id/review-summary` | `/reviews/summarize` | summary, strengths, improvements |
| Work-order brief | Provider of the booking, admin | `POST /api/v1/ai/work-orders/:bookingId/summary` | `/work-orders/summarize` | possible tasks, materials, questions, safety notes |

## Booking assistant, step by step

1. The customer writes a message. The backend loads the conversation history (owner-checked) and the active service catalogue.
2. **Plan:** the LLM returns `{action: search|clarify|answer, reply, search?}`. The service id must come from the supplied list; otherwise the AI service turns the step into a clarifying question.
3. **Search:** the backend runs the normal provider search and slot listing with those criteria. This is real data from PostgreSQL.
4. **Recommend:** the LLM sees only those options and explains up to three. Ids not in the options are dropped twice (AI service and backend).
5. The UI shows option cards. **"Book this" → confirmation dialog → `POST /bookings`** with an idempotency key. The assistant itself cannot book.

## Safety rules in prompts

- Customer text is wrapped in tags and treated as data.
- Dates are resolved against the current date and timezone sent by the backend; past dates are discarded.
- Work-order briefs phrase tasks as possibilities and must not give step-by-step instructions for hazardous work (gas, mains electricity, structural); they list precautions instead.
- Request parsing flags danger (gas smell, sparking) with a safety notice.

## Configuration

```
# ai-service/.env
LLM_PROVIDER=groq            # or gemini
GROQ_API_KEY=...             # or GEMINI_API_KEY
LLM_MODEL=                   # optional; defaults: llama-3.3-70b-versatile / gemini-2.5-flash
LLM_TIMEOUT_SECONDS=30
```

Without a key every AI endpoint answers `503 AI_NOT_CONFIGURED` and the UI says so; everything else works.

## Observability and cost

Each call writes one row to `ai_interactions` (feature, model, input/output tokens, latency, success/error) — never the prompt or reply. The admin dashboard shows the last 30 days per feature. AI endpoints are rate-limited per user (40 per hour).

## Testing

- `ai-service/tests/test_ai_endpoints.py` (Pytest, fake LLM): validation, post-validation of ids/dates/categories, error mapping, prompt-injection wrapping.
- `backend/tests/ai.test.js`, `reviews.test.js` (Jest, fake transport): hallucinated ids are dropped, the assistant never creates bookings, conversation ownership, 503 handling.
- **Not tested here:** answer quality from real Groq/Gemini models, since no API key was available during development. The LangChain wiring for both providers was checked to construct correctly.
