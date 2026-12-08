# Security review

A self-review against the OWASP API Security Top 10 (2023). Each item states the control and where it is tested. "Gap" marks known limitations.

| # | Risk | Controls | Evidence |
|---|---|---|---|
| API1 | Broken object level authorization | Every query for user-owned data includes the owner in the `WHERE` clause or checks the actor's relation (`resolveActorRole` for bookings). Other users' records return **404**, not 403, so ids cannot be probed. Applies to bookings, notifications, complaints, conversations, reviews, provider listings and slots. | `bookings.test.js`, `notifications.test.js` ("cannot read or mark another user's notification"), `complaints.test.js`, `ai.test.js` (conversation ownership) |
| API2 | Broken authentication | bcrypt (cost 12); 15-minute access JWT in an HTTP-only cookie; opaque refresh token stored as a SHA-256 hash, rotated on every use, with family revocation on reuse; login rate limit (10 failures / 15 min); constant-time path for unknown emails; suspension revokes sessions and is checked on every request. | `auth.test.js` |
| API3 | Broken object property level authorization | Zod schemas strip unknown fields (no mass assignment: `role`, `price`, `status` in bodies are ignored). Public responses use explicit column lists (no emails, phones or hashes). | `auth.test.js` (cannot self-assign ADMIN), `bookings.test.js` (client price ignored), `complaints.test.js` (`PATCH /users/me` ignores role) |
| API4 | Unrestricted resource consumption | Global rate limit (600 / 15 min), AI limit (40 / hour / user), 100 KB body limit, `limit` capped at 100, AI input length limits, 5 SSE streams per user, AI request timeout. | `rbac.test.js` (limit too large), validators |
| API5 | Broken function level authorization | `authorize(...roles)` on every non-public route; admin router applies it once to all admin routes. | `rbac.test.js`, role checks in each test file |
| API6 | Unrestricted access to sensitive business flows | Idempotency keys on booking; state machine; customer cancellation cut-off; one review per booking (unique index); one open complaint per booking and user (partial unique index). | `bookings.test.js`, `bookings.concurrency.test.js`, `reviews.test.js`, `complaints.test.js` |
| API7 | SSRF | The backend only calls the AI service at the configured `AI_SERVICE_URL`; no user-supplied URLs are fetched. | code review |
| API8 | Security misconfiguration | Helmet headers; CORS allow-list with credentials; generic 500 messages (details only in logs); env validated at startup; Swagger UI exposes no secrets; AI service docs disabled in production. | `health.test.js`, error handler |
| API9 | Improper inventory management | Versioned `/api/v1`; OpenAPI spec with a test that every documented route exists. | `openapi.test.js` |
| API10 | Unsafe consumption of APIs | LLM output validated by Pydantic, then re-validated against our data (ids, categories, dates); the LLM cannot write to the database. | `test_ai_endpoints.py`, `ai.test.js`, `reviews.test.js` |

## Other controls

- **CSRF:** double-submit token (`sf_csrf` cookie must equal `X-CSRF-Token` header) on state-changing requests with a session; `SameSite=Lax` cookies. Tested in `auth.test.js` and the end-to-end smoke test.
- **SQL injection:** all queries are parameterised through Drizzle / `sql` templates; `LIKE` patterns are escaped (`utils/sql.js`).
- **XSS:** React escapes output; no `dangerouslySetInnerHTML`. Tokens are not readable by JavaScript.
- **Secrets:** only `.env.example` files are committed; `.env` is git-ignored. The LLM key exists only in the AI service.
- **Audit log:** admin overrides, suspensions, approvals and complaint decisions are written to `audit_logs`.
- **Prompt injection:** see ADR 0008. The model has no tools that change data.

## Known gaps

- No email verification or password reset flow.
- No account lockout beyond rate limiting; no 2FA.
- Notification enqueue is not transactional (outbox pattern not implemented).
- `npm audit --omit=dev` (runtime dependencies) reports 0 vulnerabilities. The full `npm audit` reports advisories in development tooling only: a critical one in `cross-spawn` and a moderate one in the `esbuild` bundled by drizzle-kit. They do not ship to production but should be upgraded.
- No automated dependency or container scanning in CI (no CI pipeline yet).
- Rate limits use in-memory counters; with several API instances they should move to Redis.
