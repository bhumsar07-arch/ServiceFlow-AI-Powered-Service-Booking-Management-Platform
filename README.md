# ServiceFlow

An AI-powered service marketplace and booking platform. Customers find and book service professionals (AC repair, plumbing, electrical work and so on), providers manage their services and schedule, and administrators run the platform.

> **Project status:** Milestones 0 to 3 are complete. The backend API supports authentication with role-based access control, the service catalogue, provider profiles with administrator approval, provider search, availability slots, and the full booking lifecycle with concurrency-safe booking and idempotent retries, all covered by automated tests. Background jobs, reviews, AI features and the real user interface are not built yet. See the [roadmap](#roadmap).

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
postman/      Postman collection and environment (added from Milestone 1)
docs/         Architecture notes and decision records
```

## Prerequisites

- Node.js 20 or newer
- Python 3.11 or newer
- PostgreSQL 15 or newer, running locally
- Redis 6.2 or newer (needed from Milestone 4). On Windows without Docker or WSL, use [Memurai](https://www.memurai.com/) or a hosted Redis URL.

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

Set `INTERNAL_API_KEY` in `ai-service/.env` to the same value as `AI_SERVICE_API_KEY` in `backend/.env`.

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
| AI service | `cd ai-service` then `.venv\Scripts\python -m uvicorn app.main:app --reload --port 8000` | http://localhost:8000/health |
| Frontend | `cd frontend` then `npm run dev` | http://localhost:5173 |

The frontend page shows a live status panel for PostgreSQL, Redis and the AI service.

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

The full endpoint reference is in [docs/api-documentation.md](docs/api-documentation.md). The database design is in [docs/database-design.md](docs/database-design.md). How bookings work, including double-booking prevention and idempotency, is in [docs/booking-workflow.md](docs/booking-workflow.md).

## Testing

```bash
cd backend && npm test                              # Jest + Supertest
cd ai-service && .venv\Scripts\python -m pytest     # Pytest
```

Backend tests run against the `DATABASE_URL_TEST` database. The suite applies pending migrations before it starts and empties every table before each test.

### Postman

Import both files from [postman/](postman/), set `demoPassword` in the environment to your `SEED_DEMO_PASSWORD`, start the backend, and run the folders top to bottom. Sessions are held in Postman's cookie jar, and a collection-level script adds the `X-CSRF-Token` header.

### Windows note

If the project path contains `&`, dependency install scripts fail because they run through `cmd.exe`. `backend/.npmrc` disables install scripts for that reason. A path without special characters avoids the problem entirely.

## Roadmap

| Milestone | Scope | Status |
|---|---|---|
| 0 | Project foundation, health checks | Done |
| 1 | Database schema, authentication, RBAC | Done |
| 2 | Services, providers, availability | Done |
| 3 | Booking lifecycle and double-booking prevention | Done |
| 4 | Redis, BullMQ, notifications | Next |
| 5 | AI features | Planned |
| 6 | Frontend pages | Planned |
| 7 | Documentation, security review, deployment | Planned |
