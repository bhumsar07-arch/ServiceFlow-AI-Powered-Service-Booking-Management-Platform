# ServiceFlow architecture

This document describes how the system is put together and how a request moves through it. It is updated at the end of each milestone. Sections marked *planned* describe a design that is not implemented yet.

## Components

| Component | Responsibility | Port (local) |
|---|---|---|
| React frontend | User interface. Talks only to the Express backend. | 5173 |
| Express backend | Authentication, authorization and all business rules. The only component that writes to PostgreSQL. | 4000 |
| PostgreSQL | Source of truth for all data. | 5432 |
| Redis + BullMQ workers (*planned*) | Background jobs such as notifications and reminders. | 6379 |
| FastAPI AI service | Turns natural language into structured data using an LLM. Holds the LLM API key. Has no database access. | 8000 |

## Trust boundaries

1. **Browser to backend.** Untrusted. Every request is validated and, for protected routes, authenticated and authorized on the server.
2. **Backend to AI service.** Internal. The backend sends a shared secret in the `X-Internal-Api-Key` header. The AI service rejects any request without it.
3. **AI service to LLM provider.** The API key lives only in the AI service's environment.

The LLM never writes to the database. It returns suggestions; a booking is only created when the customer confirms and the normal booking API runs its normal validation.

## Request lifecycle in the backend

A request passes through these steps in order (`backend/src/app.js`):

1. **Request ID and logging.** Each request gets a UUID, returned in the `X-Request-Id` header and included in error responses, so a reported problem can be traced in the logs.
2. **Helmet.** Adds security headers.
3. **CORS.** Allows only the configured frontend origins, with credentials.
4. **Body and cookie parsing.** JSON bodies are limited to 100 kB.
5. **Rate limiting.** A baseline limit for the whole API. Stricter limits for login and AI routes are *planned*.
6. **Router.** `/api/v1/<module>`.
7. **Error handler.** One function converts every error into the standard error body.

Within a feature module the flow is: route, then controller (reads the request, sends the response), then service (business rules), then repository (database queries).

## Response format

Success:

```json
{ "success": true, "data": { }, "meta": { "page": 1, "limit": 20, "total": 57 } }
```

Failure:

```json
{ "success": false, "error": { "code": "VALIDATION_ERROR", "message": "…", "details": [] }, "requestId": "…" }
```

Unexpected errors always return a generic message with status 500. The real error is written to the server log only.

## Health checks

- **Liveness** (`GET /api/v1/health`) checks nothing external. A hosting platform uses it to decide whether to restart the process.
- **Readiness** (`GET /api/v1/health/ready`) checks PostgreSQL, Redis and the AI service in parallel, each with a 2.5 second timeout.

| Overall status | Meaning | HTTP |
|---|---|---|
| `ok` | Everything is reachable | 200 |
| `degraded` | Redis or the AI service is down. Core booking still works. | 200 |
| `down` | PostgreSQL is down | 503 |

The response states only `up` or `down` for each dependency. The reason for a failure is logged on the server, because the endpoint is public.

## Failure behaviour

| Failure | Behaviour |
|---|---|
| Missing or invalid environment variable | The process refuses to start and lists what is wrong |
| Redis unreachable | The API keeps running. Redis commands fail fast and the connection retries in the background. |
| AI service unreachable | Readiness reports `degraded`. AI endpoints will return a clear error (*planned*). |
| PostgreSQL unreachable | Readiness returns 503 |
| Process receives SIGTERM | Stops accepting requests, finishes in-flight ones, closes connections, exits |

## Background work, real time and AI

- **Jobs:** the API enqueues jobs in Redis (BullMQ) after a transaction commits; `npm run worker` executes them with retries and exponential backoff. See [background-jobs.md](background-jobs.md) and ADR 0007.
- **Real time:** notifications are pushed over Server-Sent Events; Redis pub/sub carries them from the worker to whichever API process holds the user's stream. Polling is the fallback. ADR 0009.
- **AI:** Express → FastAPI AI service → Groq/Gemini via LangChain structured output. The LLM only suggests; Express validates every id against the database and only the customer's confirmed `POST /bookings` creates a booking. See [ai-features.md](ai-features.md) and ADR 0008.

```mermaid
flowchart LR
    B[Browser] -- REST + cookies --> API[Express API]
    B -- SSE --> API
    API -- enqueue --> R[(Redis)]
    W[Worker] -- jobs --> R
    W -- publish --> R
    R -- pub/sub --> API
    API --> PG[(PostgreSQL)]
    W --> PG
    API -- X-Internal-Api-Key --> AI[AI service]
    W -- review analysis --> AI
    AI --> LLM[Groq / Gemini]
```
