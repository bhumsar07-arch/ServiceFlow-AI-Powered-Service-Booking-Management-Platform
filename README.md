# ServiceFlow

An AI-powered service marketplace and booking platform. Customers find and book service professionals (AC repair, plumbing, electrical work and so on), providers manage their services and schedule, and administrators run the platform.

> **Project status:** All milestones (0–7) are implemented. See [What is verified](#what-is-verified) for exactly what has and has not been tested, including two parts that need your own setup: a Redis server (for the BullMQ worker) and an LLM API key (for real AI answers).

## Features

- **Customers:** search approved providers by service, city, date and rating; book an open slot (double-booking-proof, idempotent); cancel within policy; review completed jobs; raise complaints; live notifications; describe a problem in plain words and let AI structure it; chat with a booking assistant that proposes real, available providers.
- **Providers:** business profile (admin-approved), services and prices, availability slots, accept / decline / start / complete jobs, AI job briefs, reviews with AI sentiment and themes, dashboard with charts.
- **Administrators:** approve providers, suspend users, manage the catalogue, override bookings (audited), handle complaints, review insights, platform dashboard, background job monitor, AI usage.

## Technology stack

| Layer | Technology |
|---|---|
| Frontend | React, Vite, Tailwind CSS, React Router, Axios, React Hook Form, Zod, Recharts |
| Backend | Node.js, Express 5, Drizzle ORM, Zod, Pino |
| Database | PostgreSQL |
| Jobs and caching | Redis, BullMQ |
| AI service | Python, FastAPI, Pydantic, LangChain with Groq or Gemini |
| Testing | Jest, Supertest, Pytest, Postman, Playwright |

## Architecture

```mermaid
flowchart TD
    Browser[React frontend] -->|REST + HTTP-only cookies| API[Express backend]
    API --> PG[(PostgreSQL)]
    API --> Redis[(Redis)]
    Redis --> Worker[BullMQ workers]
    Worker --> PG
    API -->|internal HTTP + shared secret| AI[FastAPI AI service]
    AI --> LLM[Groq / Gemini]
```

The browser only ever talks to the Express backend. The backend calls the AI service with a shared secret, and only the AI service holds the LLM API key. More detail is in [docs/architecture.md](docs/architecture.md), and the reasoning behind each major choice is in [docs/architecture-decisions/](docs/architecture-decisions/).

## Repository layout

```
backend/      Express API (src/modules/<feature> holds routes, services and repositories)
frontend/     React single-page application
ai-service/   FastAPI service for all LLM features
e2e/          Playwright browser tests (run against the local stack)
postman/      Postman collection and environment
docs/         Architecture, database, API, AI, jobs, security review, deployment, ADRs
render.yaml   Render blueprint (API, worker, AI service); frontend/vercel.json for Vercel
```

## Prerequisites

- Node.js 20 or newer
- Python 3.11 or newer
- PostgreSQL 15 or newer, running locally
- Redis 6.2 or newer, for background jobs with retries and reminders. Optional for local development (`QUEUE_MODE=inline`). On Windows without Docker or WSL, use [Memurai](https://www.memurai.com/) or a hosted Redis URL.
- Optional: a [Groq](https://console.groq.com/) or [Google AI Studio](https://aistudio.google.com/) API key for the AI features.

## Setup

Run these once, from the repository root.

**1. Backend and database**

```bash
cd backend
npm install
cp .env.example .env        # Windows PowerShell: Copy-Item .env.example .env
```

Edit `backend/.env`:

- Set your PostgreSQL user, password, host and port in `DATABASE_URL` and `DATABASE_URL_TEST`.
- Replace `AI_SERVICE_API_KEY` and `JWT_ACCESS_SECRET` with random values.
- Choose a `SEED_DEMO_PASSWORD` (at least 8 characters).

Then create the databases, apply the migrations and load the demo data:

```bash
npm run db:create     # creates the development and test databases if missing
npm run db:migrate    # applies the SQL migrations in backend/drizzle
npm run db:seed       # demo accounts and the service catalogue (development only)
```

The seed creates demo accounts, all using `SEED_DEMO_PASSWORD`:

| Role | Email |
|---|---|
| Administrator | `admin@serviceflow.demo` |
| Customer | `customer@serviceflow.demo` |
| Provider (Pune, AC services) | `provider@serviceflow.demo` |
| Provider (Pune, plumbing) | `provider2@serviceflow.demo` |
| Provider (Mumbai, electrical) | `provider3@serviceflow.demo` |

The three providers are pre-approved, with service listings and two open slots a day for the next five days. Everything created by the seed is demo data; the provider business names are marked "(demo)".

<details>
<summary>Optional: a project-local PostgreSQL cluster</summary>

If you cannot use an existing PostgreSQL server (for example, its password is unknown), you can run a private cluster from the installed binaries without administrator rights:

```powershell
& "C:\Program Files\PostgreSQL\17\bin\initdb.exe" -D "$env:LOCALAPPDATA\serviceflow\pgdata" -U serviceflow -W -A scram-sha-256 -E UTF8
Add-Content "$env:LOCALAPPDATA\serviceflow\pgdata\postgresql.conf" "port = 5434"
```

Point `DATABASE_URL` at `postgres://serviceflow:PASSWORD@localhost:5434/serviceflow`, then use:

```bash
npm run db:start      # start the local server (needed after each reboot)
npm run db:status
npm run db:stop
```

</details>

**2. AI service**

```bash
cd ai-service
python -m venv .venv
.venv\Scripts\activate       # macOS/Linux: source .venv/bin/activate
pip install -r requirements-dev.txt
cp .env.example .env
```

Set `INTERNAL_API_KEY` in `ai-service/.env` to the same value as `AI_SERVICE_API_KEY` in `backend/.env`. To enable real AI answers, set `GROQ_API_KEY` (with `LLM_PROVIDER=groq`) or `GEMINI_API_KEY` (with `LLM_PROVIDER=gemini`) and restart the AI service. Without a key, AI features show "not configured" and everything else works.

**3. Frontend**

```bash
cd frontend
npm install
```

## Running the applications

Each application runs in its own terminal.

| Application | Command | URL |
|---|---|---|
| Backend | `cd backend` then `npm run dev` | http://localhost:4000/api/v1/health |
| Worker (needs Redis) | `cd backend` then `npm run worker` | — |
| AI service | `cd ai-service` then `.venv\Scripts\python -m uvicorn app.main:app --reload --port 8100` | http://localhost:8100/health |
| Frontend | `cd frontend` then `npm run dev` | **http://localhost:5174** |
| API docs | (served by the backend) | http://localhost:4000/api/docs |

**Background jobs.** With Redis running, leave `QUEUE_MODE` unset (defaults to `bullmq`) and start the worker. Without Redis, set `QUEUE_MODE=inline` in `backend/.env`: notifications and AI review analysis run inside the API process, but there are no retries and no scheduled reminders. Details: [docs/background-jobs.md](docs/background-jobs.md).

## Environment variables

### backend/.env

| Variable | Purpose |
|---|---|
| `NODE_ENV` | `development`, `test` or `production` |
| `PORT` | Port for the API (default 4000) |
| `DATABASE_URL` | PostgreSQL connection string for development |
| `DATABASE_URL_TEST` | Separate database for `npm test`. Its name must end in `_test`, because tests delete all rows. |
| `REDIS_URL` | Redis connection string |
| `CORS_ORIGIN` | Comma-separated frontend origins allowed to call the API |
| `AI_SERVICE_URL` | Base URL of the AI service |
| `AI_SERVICE_API_KEY` | Shared secret sent to the AI service |
| `AI_REQUEST_TIMEOUT_MS` | How long the backend waits for one AI call (default 30000) |
| `QUEUE_MODE` | `bullmq` (default; Redis + worker) or `inline` (no Redis) |
| `DISPLAY_TIMEZONE` | Timezone used in notification text (default `Asia/Kolkata`) |
| `JWT_ACCESS_SECRET` | Signs access tokens (32+ characters) |
| `ACCESS_TOKEN_TTL_MINUTES` | Access token lifetime (default 15) |
| `REFRESH_TOKEN_TTL_DAYS` | Refresh token lifetime (default 7) |
| `CANCELLATION_CUTOFF_HOURS` | How long before the start a customer may still cancel a confirmed booking (default 2) |
| `SEED_DEMO_PASSWORD` | Password for the demo accounts (development only) |
| `LOCAL_PG_BIN_DIR`, `LOCAL_PG_DATA_DIR` | Optional. Only for a project-local PostgreSQL cluster. |

### ai-service/.env

| Variable | Purpose |
|---|---|
| `ENVIRONMENT` | `development`, `test` or `production` |
| `INTERNAL_API_KEY` | Shared secret expected from the backend |
| `LLM_PROVIDER` | `groq` or `gemini` |
| `LLM_MODEL` | Model name for the chosen provider |
| `GROQ_API_KEY`, `GEMINI_API_KEY` | Provider API keys |
| `LLM_TIMEOUT_SECONDS` | Timeout for a single LLM call |

### frontend/.env (optional)

| Variable | Purpose |
|---|---|
| `VITE_API_BASE_URL` | API base path seen by the browser (default `/api/v1`) |
| `VITE_DEV_BACKEND_URL` | Where the Vite dev server forwards `/api` requests |

## Health endpoints

| Endpoint | Purpose | Response |
|---|---|---|
| `GET /api/v1/health` | Liveness: is the backend process running? | Always 200 |
| `GET /api/v1/health/ready` | Readiness: are PostgreSQL, Redis and the AI service reachable? | 200 when `ok` or `degraded`, 503 when the database is down |
| `GET /health` (AI service) | Liveness of the AI service | 200 |
| `GET /internal/v1/status` (AI service) | Configuration status. Requires the `X-Internal-Api-Key` header. | 200, or 401 without a valid key |

## API

- Interactive reference: **Swagger UI at `/api/docs`**.
- [docs/api-documentation.md](docs/api-documentation.md): conventions, error codes, behaviour.
- [docs/database-design.md](docs/database-design.md): ER diagram and table notes.
- [docs/booking-workflow.md](docs/booking-workflow.md): state machine, double-booking prevention, idempotency.
- [docs/background-jobs.md](docs/background-jobs.md), [docs/ai-features.md](docs/ai-features.md), [docs/security-review.md](docs/security-review.md), [docs/deployment.md](docs/deployment.md).
- Decisions: [docs/architecture-decisions/](docs/architecture-decisions/) (ADRs 0001–0009).

## Testing

```bash
cd backend && npm test                              # Jest + Supertest (281 tests)
cd ai-service && .venv\Scripts\python -m pytest     # Pytest with a fake LLM (20 tests)
cd e2e && npm install && npm test                   # Playwright (4 browser tests; needs the stack running and seeded)
```

Backend tests run against the `DATABASE_URL_TEST` database. The suite applies pending migrations before it starts and empties every table before each test. Background jobs run inline in tests. AI calls use a fake transport, so no network or API key is needed.

For Playwright, install the browser once with `node node_modules/@playwright/test/cli.js install chromium` inside `e2e/`. It reads the demo password from `backend/.env`.

### Postman

Import both files from [postman/](postman/) (96 requests), set `demoPassword` in the environment to your `SEED_DEMO_PASSWORD`, start the backend, and run the folders top to bottom. Sessions are held in Postman's cookie jar, and a collection-level script adds the `X-CSRF-Token` header. AI requests accept `503 AI_NOT_CONFIGURED` when no LLM key is set.

## What is verified

| Area | How it was checked | Result |
|---|---|---|
| Backend API (auth, RBAC, catalogue, providers, bookings, concurrency, reviews, complaints, notifications, AI orchestration, dashboards, OpenAPI routes) | Jest + Supertest | 281 passing |
| AI service endpoints, validation, error mapping | Pytest with a fake LLM | 20 passing |
| Full stack in a browser (search, book, cancel, live SSE notification, admin access control) | Playwright, Chromium | 4 passing |
| Running stack through the Vite proxy (login, booking, idempotent replay, SSE, CSRF, AI path) | Scripted smoke test | 12/12 checks |
| Frontend build | `vite build` | succeeds |
| **BullMQ with a real Redis + worker** | **Not run** (no Redis on the development machine). Handlers are tested directly; queue code paths are not. | — |
| **Real LLM answers (Groq/Gemini)** | **Not run** (no API key). LangChain clients for both providers construct correctly; behaviour tested with a fake. | — |
| Postman collection | Written; not executed with Newman in this environment | — |
| Deployment (`render.yaml`, `vercel.json`) | Written; not deployed | — |

Test coverage percentages have not been measured.

### Windows note

If the project path contains `&`, dependency install scripts fail because they run through `cmd.exe`. `backend/.npmrc` disables install scripts for that reason. A path without special characters avoids the problem entirely.

## Roadmap

| Milestone | Scope | Status |
|---|---|---|
| 0 | Project foundation, health checks | Done |
| 1 | Database schema, authentication, RBAC | Done |
| 2 | Services, providers, availability | Done |
| 3 | Booking lifecycle and double-booking prevention | Done |
| 4 | Redis, BullMQ, notifications, reviews, complaints | Done (live Redis not verified) |
| 5 | AI features | Done (real LLM not verified) |
| 6 | Frontend pages | Done |
| 7 | Documentation, security review, deployment config | Done (not deployed) |

**Possible next steps:** transactional outbox for job enqueueing, email provider, password reset and email verification, Redis-backed rate limits, CI pipeline.
