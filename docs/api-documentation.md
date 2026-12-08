# API documentation

Base URL: `http://localhost:4000/api/v1`

**Interactive reference:** Swagger UI at `http://localhost:4000/api/docs` (raw spec at `/api/docs.json`). It lists every endpoint with its access rule and body fields; `tests/openapi.test.js` fails if a documented route does not exist.

This document explains behaviour in more depth. Reviews, complaints, notifications, AI and dashboard endpoints are summarised at the end.

## Conventions

### Response format

Success:

```json
{ "success": true, "data": { }, "meta": { "page": 1, "limit": 20, "total": 57, "totalPages": 3 } }
```

`meta` appears only on paginated lists.

Failure:

```json
{
  "success": false,
  "error": { "code": "VALIDATION_ERROR", "message": "Request validation failed", "details": [{ "field": "email", "message": "Enter a valid email address" }] },
  "requestId": "276bd92c-98b1-43fb-bec9-7fb85dcabd77"
}
```

### Error codes

| HTTP | Code | Meaning |
|---|---|---|
| 400 | `VALIDATION_ERROR` | A field is missing or invalid. `details` lists each one. |
| 400 | `INVALID_JSON` | The body is not valid JSON |
| 401 | `UNAUTHORIZED` | Not logged in, or the session expired |
| 403 | `FORBIDDEN` | Logged in, but this role may not do this, or the account is suspended |
| 403 | `CSRF_TOKEN_INVALID` | The `X-CSRF-Token` header is missing or does not match |
| 404 | `NOT_FOUND` | No such route or record |
| 409 | `CONFLICT` | The request conflicts with existing data |
| 409 | `SLOT_UNAVAILABLE` | The slot was booked by someone else |
| 409 | `INVALID_TRANSITION` | The booking cannot move to that status from its current one |
| 409 | `CANCELLATION_WINDOW_PASSED` | Too close to the start time for a customer to cancel |
| 422 | `IDEMPOTENCY_KEY_REUSED` | The idempotency key belongs to a different booking |
| 429 | `RATE_LIMITED` | Too many requests |
| 500 | `INTERNAL_ERROR` | Unexpected server error. Details are in the server log only. |

### Authentication

Sessions use three cookies, set by the server on register, login and refresh:

| Cookie | Readable by JavaScript | Sent to | Lifetime | Purpose |
|---|---|---|---|---|
| `sf_access` | No (HttpOnly) | All API routes | 15 minutes | Signed JWT that identifies the user |
| `sf_refresh` | No (HttpOnly) | `/api/v1/auth/*` only | 7 days | Single-use token for getting a new access token |
| `sf_csrf` | Yes | All API routes | 7 days | Value to repeat in the `X-CSRF-Token` header |

Tokens are never returned in a response body.

**CSRF rule:** any `POST`, `PATCH`, `PUT` or `DELETE` request that carries a session cookie must also send the header `X-CSRF-Token` with the value of the `sf_csrf` cookie. Otherwise the API answers 403 `CSRF_TOKEN_INVALID`.

### Pagination

List endpoints accept `page` (default 1) and `limit` (default 20, maximum 100).

### Rate limits

| Scope | Limit |
|---|---|
| All API routes | 600 requests per 15 minutes per IP address |
| Register and login | 10 failed attempts per 15 minutes per IP address |

## Health

### GET /health

Liveness check. No authentication.

**200**

```json
{ "success": true, "data": { "status": "ok", "service": "serviceflow-backend", "uptimeSeconds": 15, "timestamp": "2026-11-21T15:29:46.408Z" } }
```

### GET /health/ready

Readiness check for PostgreSQL, Redis and the AI service. No authentication.

**200** when the status is `ok` or `degraded`. **503** when it is `down` (PostgreSQL unreachable).

```json
{ "success": true, "data": { "status": "degraded", "checks": { "database": { "status": "up", "latencyMs": 12 }, "redis": { "status": "down", "latencyMs": 1 }, "aiService": { "status": "up", "latencyMs": 4 } }, "timestamp": "…" } }
```

## Authentication endpoints

### POST /auth/register

Creates an account and starts a session. No authentication.

| Field | Type | Rules |
|---|---|---|
| `name` | string | Required, 2 to 100 characters |
| `email` | string | Required, valid email. Stored in lower case. |
| `password` | string | Required, 8 to 72 characters, at least one letter and one number |
| `phone` | string | Optional, 7 to 15 digits, may start with `+` |
| `role` | string | Optional. `CUSTOMER` (default) or `PROVIDER`. `ADMIN` is rejected. |

**201** with the session cookies set:

```json
{ "success": true, "data": { "user": { "id": "…", "name": "Asha Rao", "email": "asha@example.com", "role": "CUSTOMER", "phone": "+919876543210", "status": "ACTIVE", "createdAt": "…" } } }
```

**Errors:** 400 `VALIDATION_ERROR`, 409 `CONFLICT` (email already registered), 429 `RATE_LIMITED`.

### POST /auth/login

No authentication.

| Field | Type | Rules |
|---|---|---|
| `email` | string | Required |
| `password` | string | Required |

**200** with the session cookies set and the same body shape as register.

**Errors:** 400 `VALIDATION_ERROR`, 401 `UNAUTHORIZED` (the same message for an unknown email and a wrong password), 403 `FORBIDDEN` (account suspended), 429 `RATE_LIMITED`.

### POST /auth/refresh

Exchanges the refresh cookie for a new set of cookies. The old refresh token stops working. Requires the `sf_refresh` cookie and the `X-CSRF-Token` header. No body.

**200** with new cookies and `{ "user": … }`.

**Errors:** 401 `UNAUTHORIZED` (token missing, expired, unknown or already used), 403 `CSRF_TOKEN_INVALID`.

If a refresh token that was already used is presented again, every session descended from the same login is revoked.

### POST /auth/logout

Revokes the refresh token on the server and clears the cookies. Requires the `X-CSRF-Token` header when a session cookie is present. No body.

**200**

```json
{ "success": true, "data": { "message": "Logged out" } }
```

Succeeds even when nobody is logged in.

**Errors:** 403 `CSRF_TOKEN_INVALID`.

### GET /auth/me

Returns the logged-in user. Requires a session; any role.

**200** `{ "user": … }`

**Errors:** 401 `UNAUTHORIZED`, 403 `FORBIDDEN` (account suspended).

## Catalogue endpoints

Public. No authentication. Only active services in active categories are returned.

| Method and path | Purpose | Query parameters | Errors |
|---|---|---|---|
| `GET /categories` | All active categories, by name | None | None |
| `GET /categories/:id/services` | Services in one category | `page`, `limit`, `search` | 400, 404 |
| `GET /services` | Search services | `page`, `limit`, `categoryId`, `search` | 400 |
| `GET /services/:id` | One service | None | 400 (malformed id), 404 |

A service looks like this:

```json
{ "id": "…", "name": "AC gas refill", "description": null, "isActive": true, "category": { "id": "…", "name": "AC Repair & Maintenance" } }
```

## Provider discovery endpoints

Public. No authentication. Only providers that are approved and whose account is active are visible; all others answer 404.

### GET /providers

| Query parameter | Rules |
|---|---|
| `page`, `limit` | See pagination |
| `serviceId` | Only providers offering this service. Adds `price` and `estimatedDurationMinutes` to each result. |
| `categoryId` | Only providers offering at least one service in this category |
| `city` | Exact match, ignoring case |
| `minRating` | 0 to 5 |
| `availableFrom`, `availableTo` | ISO 8601 date-times with a timezone. Only providers with a free slot starting in this window. |
| `search` | Part of the business name |
| `sort` | `rating` (default), `experience`, or `price`. `price` requires `serviceId`. |

**200**

```json
{
  "success": true,
  "data": [{ "id": "…", "businessName": "QuickFix Plumbing", "description": "…", "experienceYears": 4, "city": "Pune", "serviceArea": "Hadapsar, Kharadi", "averageRating": 4.5, "reviewCount": 12, "price": 549, "estimatedDurationMinutes": 60 }],
  "meta": { "page": 1, "limit": 20, "total": 2, "totalPages": 1 }
}
```

The owner's email, phone and user id are never included.

**Errors:** 400 `VALIDATION_ERROR`.

### Other discovery routes

| Method and path | Purpose | Errors |
|---|---|---|
| `GET /providers/:id` | Public profile | 400, 404 |
| `GET /providers/:id/services` | The provider's listings with price and duration | 400, 404 |
| `GET /providers/:id/slots` | Free, future slots. Optional `from` and `to`; defaults to the next 14 days. At most 200 slots. | 400, 404 |

## Provider self-service endpoints

All require a session with the `PROVIDER` role. The provider is always taken from the session, never from the request, so one provider cannot act on another's data. Errors common to all: 401, 403, and 409 `CONFLICT` when no profile has been created yet.

### Profile

| Method and path | Purpose | Body | Extra errors |
|---|---|---|---|
| `POST /providers/profile` | Create the profile. It starts as `PENDING`. | `businessName` (required), `city` (required), `experienceYears`, `description`, `serviceArea` | 400, 409 (profile exists) |
| `GET /providers/profile` | Own profile, including `approvalStatus` and `rejectionReason` | None | 404 (none yet) |
| `PATCH /providers/profile` | Update any of the fields above | At least one field | 400 |

`approvalStatus`, `averageRating` and `reviewCount` cannot be set through these routes.

### Service listings

| Method and path | Purpose | Body | Extra errors |
|---|---|---|---|
| `GET /provider-services` | Own listings | None | None |
| `POST /provider-services` | List a service | `serviceId`, `price` (positive number, up to 2 decimals), `estimatedDurationMinutes` (15 to 480) | 400, 409 (already listed) |
| `PATCH /provider-services/:id` | Change price or duration | `price` and/or `estimatedDurationMinutes` | 400, 404 |
| `DELETE /provider-services/:id` | Remove a listing. Answers 204. | None | 404 |

Another provider's listing answers 404.

### Availability

| Method and path | Purpose | Body or query | Extra errors |
|---|---|---|---|
| `GET /availability` | Own slots from now on. At most 200. | Query: `from`, `to`, `status` | 400 |
| `POST /availability` | Open a slot. Requires an approved profile. | `startTime`, `endTime` (ISO 8601 with a timezone) | 400, 403 (not approved), 409 (overlaps an existing slot) |
| `DELETE /availability/:id` | Delete a free slot. Answers 204. | None | 404, 409 (slot is booked) |

Slot rules: it must start in the future, at most 90 days ahead, and last between 15 minutes and 8 hours. Back-to-back slots are allowed.

## Booking endpoints

All require a session. A customer sees only their own bookings, a provider only bookings made with them, and an administrator all bookings. A booking that belongs to someone else answers 404. The full rules are in [booking-workflow.md](booking-workflow.md).

A booking looks like this:

```json
{
  "id": "…", "status": "PENDING", "description": "AC is not cooling",
  "scheduledStart": "2026-11-23T04:30:00.000Z", "scheduledEnd": "2026-11-23T05:30:00.000Z",
  "price": 599, "slotId": "…", "createdAt": "…", "updatedAt": "…",
  "service": { "id": "…", "name": "AC general service" },
  "provider": { "id": "…", "businessName": "CoolAir Services", "city": "Pune" },
  "customer": { "id": "…", "name": "Asha Rao", "phone": "+919876543210" }
}
```

### POST /bookings

Books a slot. Role: `CUSTOMER`.

| Field | Rules |
|---|---|
| `slotId` | Required. An available, future slot. |
| `serviceId` | Required. A service this provider offers. |
| `description` | Optional, up to 2000 characters |

Optional header `Idempotency-Key`: 8 to 100 letters, digits, hyphens or underscores. Reuse the same key when retrying the same attempt.

The provider, times, price and status are set by the server. Any such fields in the body are ignored.

**201** with the new booking. **200** with header `Idempotent-Replayed: true` when the key was already used for this same booking.

| Error | Meaning |
|---|---|
| 400 `VALIDATION_ERROR` | Malformed body or key |
| 400 `BAD_REQUEST` | The provider does not offer that service, or the slot has already started |
| 403 `FORBIDDEN` | Not a customer |
| 404 `NOT_FOUND` | Unknown slot, or the provider is not available |
| 409 `SLOT_UNAVAILABLE` | The slot is already booked |
| 422 `IDEMPOTENCY_KEY_REUSED` | The key was used for a different booking |

### GET /bookings

Lists bookings visible to the caller.

| Query parameter | Rules |
|---|---|
| `page`, `limit` | See pagination |
| `status` | One status or several separated by commas, for example `PENDING,CONFIRMED` |
| `when` | `upcoming` (soonest first), `past` or `all` (default; latest first) |
| `from`, `to` | ISO 8601 date-times that limit the scheduled start |

**200** with a list of bookings and `meta`. **Errors:** 400, 401.

### GET /bookings/:id

One booking, plus its history:

```json
"events": [
  { "id": "…", "oldStatus": null, "newStatus": "PENDING", "note": "Booking requested", "createdAt": "…", "changedBy": { "name": "Asha Rao", "role": "CUSTOMER" } },
  { "id": "…", "oldStatus": "PENDING", "newStatus": "CONFIRMED", "note": null, "createdAt": "…", "changedBy": { "name": "Demo Provider", "role": "PROVIDER" } }
]
```

**Errors:** 400, 401, 404.

### PATCH /bookings/:id/status

Confirms, rejects, starts or completes a booking. Roles: `PROVIDER` (own bookings) or `ADMIN`.

| Field | Rules |
|---|---|
| `status` | `CONFIRMED`, `REJECTED`, `IN_PROGRESS` or `COMPLETED` |
| `note` | Optional, up to 500 characters. Required when rejecting. |

**200** with the booking and its events.

**Errors:** 400, 401, 403, 404, 409 `INVALID_TRANSITION`.

### POST /bookings/:id/cancel

Cancels a booking. Roles: the booking's customer or provider, or `ADMIN`. Optional body field `reason` (up to 500 characters).

**200** with the booking and its events. The slot becomes available again.

**Errors:** 401, 403, 404, 409 `INVALID_TRANSITION`, 409 `CANCELLATION_WINDOW_PASSED` (a customer cancelling a confirmed booking too close to its start).

## Admin endpoints

Every route under `/admin` requires a session with the `ADMIN` role. Others receive 401 (not logged in) or 403 (wrong role).

| Method and path | Purpose | Body or query | Errors |
|---|---|---|---|
| `PATCH /admin/users/:id/status` | Suspend or reactivate an account. Suspension ends the user's sessions. Audited. | `status` (`ACTIVE` or `SUSPENDED`), optional `reason` | 400 (including your own account), 404 |
| `GET /admin/providers` | Provider applications with owner details | Query: `page`, `limit`, `approvalStatus` | 400 |
| `PATCH /admin/providers/:id/approval` | Approve or reject. Audited. | `status` (`APPROVED` or `REJECTED`), `reason` (required when rejecting) | 400, 404 |
| `GET /admin/categories` | All categories, including inactive | None | None |
| `POST /admin/categories` | Create a category | `name`, optional `description`, `isActive` | 400, 409 (name exists) |
| `PATCH /admin/categories/:id` | Update or deactivate | At least one field | 400, 404, 409 |
| `DELETE /admin/categories/:id` | Delete. Answers 204. | None | 404, 409 (still has services) |
| `GET /admin/services` | All services, including inactive | Query: `page`, `limit`, `categoryId`, `search` | 400 |
| `POST /admin/services` | Create a service | `categoryId`, `name`, optional `description`, `isActive` | 400, 409 |
| `PATCH /admin/services/:id` | Update or deactivate | At least one field | 400, 404, 409 |
| `DELETE /admin/services/:id` | Delete. Answers 204. | None | 404, 409 (in use by providers or bookings) |

### GET /admin/users

Lists users, newest first.

| Query parameter | Rules |
|---|---|
| `page`, `limit` | See pagination |
| `role` | Optional: `CUSTOMER`, `PROVIDER` or `ADMIN` |
| `status` | Optional: `ACTIVE` or `SUSPENDED` |
| `search` | Optional, up to 100 characters. Matches part of the name or email, ignoring case. |

**200**

```json
{
  "success": true,
  "data": [{ "id": "…", "name": "Demo Admin", "email": "admin@serviceflow.demo", "role": "ADMIN", "phone": null, "status": "ACTIVE", "createdAt": "…" }],
  "meta": { "page": 1, "limit": 20, "total": 3, "totalPages": 1 }
}
```

**Errors:** 400 `VALIDATION_ERROR`, 401 `UNAUTHORIZED`, 403 `FORBIDDEN`.

## Reviews

| Method and path | Access | Notes |
|---|---|---|
| `POST /reviews` | Customer | `{bookingId, rating 1-5, comment?}`. Own booking, status COMPLETED, once (409 `ALREADY_REVIEWED`). Updates the provider rating in the same transaction and queues AI analysis. |
| `GET /providers/:id/reviews` | Public | Paginated; `meta.distribution` = count per star. No emails. |
| `GET /reviews/mine`, `GET /reviews/mine/insights` | Provider | Own reviews with AI analysis; sentiment and category totals. |
| `POST /reviews/mine/summary` | Provider | AI summary of recent written reviews. |
| `GET /admin/reviews?sentiment=&minRating=&maxRating=&providerId=` | Admin | |
| `GET /admin/reviews/insights?providerId=` | Admin | |
| `POST /admin/reviews/:id/reanalyze` | Admin | 202; queues analysis again. |

## Complaints

| Method and path | Access | Notes |
|---|---|---|
| `POST /complaints` | Customer or provider of the booking | `{bookingId, subject 5-150, description ≥20}`. One open complaint per booking and person (409 `COMPLAINT_ALREADY_OPEN`). |
| `GET /complaints`, `GET /complaints/:id` | Owner (admin sees all) | Others' complaints are 404. |
| `PATCH /admin/complaints/:id` | Admin | `{status, resolution}` with status `IN_REVIEW`, `RESOLVED` or `DISMISSED`; resolution required to close; closed complaints are final (409). Audited; the raiser is notified. |

## Notifications

| Method and path | Notes |
|---|---|
| `GET /notifications?unread=true&page=&limit=` | Own only; `meta.unreadCount`. |
| `GET /notifications/unread-count` | |
| `PATCH /notifications/:id/read`, `PATCH /notifications/read-all` | |
| `GET /notifications/stream` | Server-Sent Events. Events: `ready`, `notification` (`{type, notification}`), `session-expired`. Heartbeat comment every 25 s. Max 5 streams per user. |

## AI (customer unless stated)

| Method and path | Notes |
|---|---|
| `POST /ai/parse-request` | `{text}` → structured request (service id from our catalogue, urgency, ISO date, follow-up questions). |
| `POST /ai/assistant/chat` | `{conversationId?, message}` → `{conversationId, reply, action, search, recommendations[]}`. Recommendations are real providers and slots; nothing is booked. |
| `GET /ai/conversations`, `GET /ai/conversations/:id` | Own conversations only. |
| `POST /ai/work-orders/:bookingId/summary` | Provider of the booking or admin. |

AI errors: `503 AI_NOT_CONFIGURED` (no LLM key), `503 AI_UNAVAILABLE`, `504 AI_TIMEOUT`, `502 AI_FAILED`, `429` (40 calls per hour per user).

## Users and dashboards

| Method and path | Access | Notes |
|---|---|---|
| `GET /users/me`, `PATCH /users/me` | Logged in | Only `name` and `phone` can change. |
| `GET /providers/profile/analytics` | Provider | Status counts, revenue, monthly series, top services. |
| `GET /admin/stats` | Admin | Users, approvals, bookings, 30-day series, categories, complaints, AI usage. |
| `GET /admin/jobs` | Admin | Queue counts and recent failures (`mode: inline` without Redis). |
