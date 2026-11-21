# ADR 0002: Separate Python service for AI features

**Status:** Accepted

## Context

The AI features (request parsing, booking assistance, review analysis, work-order summaries) call an external LLM. These calls are slow, can fail, and cost money per request.

## Decision

Run the AI features in a separate FastAPI service. The Express backend is its only caller and authenticates with a shared secret in the `X-Internal-Api-Key` header. The AI service has no database access.

## Why

- **Ecosystem.** LangChain and Pydantic are most mature in Python.
- **Fault isolation.** An LLM outage or a slow response cannot exhaust the main API's resources. Booking keeps working when AI is down.
- **Security.** The LLM API key exists in one place. The LLM cannot touch the database: it can only return data that the backend validates.
- **Independent deployment.** Prompts and models can change without redeploying the core API.

## Consequences

- One extra process to run and deploy.
- An extra network hop, so the backend must set timeouts and handle AI service failures.
- The shared secret must be kept in sync between the two services. It is a simple scheme that suits one trusted caller. Rotating it requires redeploying both.
