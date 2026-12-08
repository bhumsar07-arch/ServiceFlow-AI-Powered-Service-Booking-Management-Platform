# Deployment

No Docker. Three managed services plus a static frontend.

| Part | Host (suggested) | Config |
|---|---|---|
| Frontend | Vercel | `frontend/vercel.json` |
| Backend API + worker | Render (web service + background worker) | `render.yaml` |
| AI service | Render (Python web service) | `render.yaml` |
| PostgreSQL | Neon, Supabase or Render Postgres | `DATABASE_URL` |
| Redis | Upstash or Render Key Value | `REDIS_URL` (`rediss://` for TLS) |

## Steps

1. Create PostgreSQL and Redis; note their URLs.
2. On Render, create a Blueprint from `render.yaml`. Fill the `sync: false` secrets:
   - `JWT_ACCESS_SECRET`, `AI_SERVICE_API_KEY` / `INTERNAL_API_KEY` (same value): long random strings.
   - `AI_SERVICE_URL`: the AI service's internal URL.
   - `CORS_ORIGIN`: the Vercel URL.
   - `GROQ_API_KEY` or `GEMINI_API_KEY`.
   The API build runs `npm run db:migrate`.
3. On Vercel, import the repository with root directory `frontend`. Replace `REPLACE-WITH-YOUR-BACKEND-HOST` in `vercel.json` with the Render API host.
4. Optionally seed demo data once: `SEED_DEMO_PASSWORD=... npm run db:seed` against the production database (demo only).

## Why the `/api` rewrite

The browser calls `https://<app>.vercel.app/api/...`, and Vercel forwards to the API. The auth cookies are therefore first-party to the frontend's domain, so they work in browsers that block third-party cookies, and no CORS preflight is needed.

Server-Sent Events through a rewrite may be buffered or cut by the proxy. The frontend falls back to polling every 30 seconds when the stream fails, so notifications keep working.

## Checks after deploy

- `GET /api/v1/health` → 200; `GET /api/v1/health/ready` → `ok` (database, Redis, AI service).
- `GET /api/docs` shows Swagger UI.
- Admin dashboard → Background jobs shows queue counts (mode `bullmq`).

## Not verified

These configuration files were written but not deployed during development; treat them as a starting point.
