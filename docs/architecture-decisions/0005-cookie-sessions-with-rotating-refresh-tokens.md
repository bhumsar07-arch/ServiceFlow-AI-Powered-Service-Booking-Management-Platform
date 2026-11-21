# ADR 0005: Cookie-based sessions with rotating refresh tokens

**Status:** Accepted

## Context

The frontend is a browser application. It needs to stay logged in for days, the server must be able to end a session immediately, and a stolen token should do as little damage as possible.

## Decision

1. **Access token:** a JWT signed with HS256, valid for 15 minutes, carrying only the user id and role.
2. **Refresh token:** 256 random bits, valid for 7 days. It is not a JWT. The database stores only its SHA-256 hash.
3. **Both are delivered in HttpOnly, SameSite=Lax cookies** (also `Secure` in production). They are never placed in a response body or in browser storage.
4. **Rotation:** each refresh token works once. Using it issues a new one in the same "family". Presenting an already-used token revokes the whole family.
5. **CSRF:** SameSite=Lax cookies, plus a double-submit token. A readable `sf_csrf` cookie must be repeated in the `X-CSRF-Token` header on every state-changing request that carries a session cookie.
6. **The user row is loaded on every authenticated request**, so suspension and role changes apply immediately.

## Why

| Choice | Reason |
|---|---|
| HttpOnly cookies, not `localStorage` | JavaScript cannot read an HttpOnly cookie, so a cross-site scripting bug cannot steal the token. Anything in `localStorage` can be read by any script on the page. |
| Short-lived access token | A stolen access token is useful for at most 15 minutes. |
| Opaque refresh token | It must be looked up in the database anyway to support rotation and logout, so signing it adds nothing. |
| Hash stored, not the token | A leaked database does not hand out usable sessions. |
| Rotation with reuse detection | If a refresh token is stolen, both the thief and the real user will try to use it. The second use reveals the theft and ends the session for both. |
| CSRF token as well as SameSite | Cookies are attached automatically by the browser, which is what makes CSRF possible. SameSite=Lax already blocks cross-site POSTs in modern browsers; the token is a second, independent layer. |
| Refresh cookie limited to `/api/v1/auth` | The long-lived credential is sent on a handful of requests instead of all of them. |

## Consequences

- One primary-key database read per authenticated request. This trades a little performance for immediate account suspension. If it ever matters, the user row can be cached in Redis for a few seconds.
- Two tabs refreshing at exactly the same moment look like token theft, and the user is logged out. The frontend must allow only one refresh request at a time.
- The frontend and API must share a site for SameSite=Lax cookies to be sent. In development the Vite proxy provides this. In production the frontend host will proxy `/api` to the backend.
- The double-submit token is not bound to the session. An attacker who can set cookies for the site (for example from a compromised subdomain) could defeat it. SameSite remains in place for that case.
- API clients without a cookie jar are not supported. Postman handles cookies automatically.
