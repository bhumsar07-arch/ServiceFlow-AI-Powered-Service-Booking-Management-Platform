# ADR 0009: Real-time notifications with Server-Sent Events and polling fallback

**Status:** Accepted

## Context

Users should see "your booking was confirmed" without refreshing. Options: polling, Server-Sent Events (SSE), WebSockets.

## Decision

- **SSE** at `GET /api/v1/notifications/stream`. Notifications only flow server → browser, which is exactly what SSE does. It is plain HTTP, sends the existing auth cookie, and the browser's `EventSource` reconnects automatically. WebSockets would add a second protocol and a library for a two-way channel we do not need.
- **Cross-process delivery.** Notifications may be created by the worker while the user's stream is held by an API process. Every notification is published to a Redis pub/sub channel; each API process subscribes and forwards to its local streams. In inline mode an in-memory `EventEmitter` is used.
- **Security.** The stream requires login, is closed when the access token expires (the client refreshes and reconnects), and is limited to 5 streams per user. Events contain only the user's own notification.
- **Fallback.** If the stream fails three times, the frontend polls `GET /notifications/unread-count` every 30 seconds.
- A heartbeat comment every 25 seconds keeps proxies from closing idle streams; `X-Accel-Buffering: no` disables proxy buffering.

## Consequences

- One long-lived connection per open tab. Fine at this scale; at large scale a dedicated real-time service would be considered.
- Some hosting proxies (including serverless rewrites) may buffer or time out streams. The polling fallback keeps notifications working there, just less instantly.
- Verified: Jest test reads the stream over HTTP; a Playwright test shows a toast in the provider's browser when a customer books.
