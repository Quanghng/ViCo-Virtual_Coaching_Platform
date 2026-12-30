# ViCo — Virtual Coach

Monorepo: members upload short movement clips, coaches review them with timestamped annotations.

- `backend/` — FastAPI control plane (SQLAlchemy 2.0 async, Alembic, aio-pika, Redis, S3 client)
- `worker/` — standalone FFmpeg media worker (RabbitMQ consumer, no HTTP, no DB, no JWT)
- `frontend/` — Next.js App Router + React Query + Axios + HLS.js
- `docs/ARCHITECTURE.md` — source of truth for boundaries, lifecycles and the **roadmap** (section 17; "Next Step" lists what to build next)

Read `docs/ARCHITECTURE.md` before cross-service changes. If a request conflicts with it, say so before implementing. When you finish a roadmap item, tick it and update "Current Status" / "Next Step".

## Hard rules

- **Media bytes never pass through FastAPI.** Uploads go browser → presigned PUT → storage; playback goes through signed GET URLs and 307 redirects. Never proxy, stream or read media in the API.
- FFmpeg and media processing live only in `worker/`. The worker never gets API endpoints, auth or DB access.
- Every schema change needs an Alembic migration in `backend/alembic/versions/`.
- Authorization is enforced in the backend. The frontend may hide UI but is never authoritative.
- Buckets stay private. Storage keys: `media/{owner_id}/{asset_id}/source.<ext>` (client uploads, the only prefix that triggers the webhook) `derived/{owner_id}/{asset_id}/...` (worker output) and `avatars/{user_id}/{avatar_id}.jpg` (browser uploads, no processing).
- Browsers get application events over SSE (e.g. `media_updated`), never raw RabbitMQ payloads.

## Commands

Production: `docker-compose.prod.yaml` + `Caddyfile` + `.env.production`; see `docs/deploy.md`.

Infra (Postgres, Redis, MinIO, RabbitMQ, worker): `docker compose up -d` from the repo root. Config comes from the root `.env` (copy `.env.example`). `JWT_SECRET_KEY` and `STORAGE_WEBHOOK_TOKEN` are required and must be ≥32 chars.

Backend (run from `backend/`; use the venv, the system Python has no deps):
```powershell
.venv\Scripts\python.exe -m alembic upgrade head
.venv\Scripts\python.exe -m uvicorn app.main:app --reload --timeout-graceful-shutdown 2
.venv\Scripts\python.exe -m pytest -q
.venv\Scripts\python.exe -m ruff check .
```
PostgreSQL integration tests (`tests/integration/`) are skipped unless `VICO_TEST_DATABASE` names a disposable `acp_test_*` database (local: `acp_test_db`). The fixture runs migrations up/down/up and wipes all tables. If it fails with `type ... already exists`, the test DB is half-migrated: drop and recreate it:
```powershell
docker exec acp_postgres psql -U acp_user -d acp_db -c "DROP DATABASE acp_test_db" -c "CREATE DATABASE acp_test_db"
$env:VICO_TEST_DATABASE='acp_test_db'; .venv\Scripts\python.exe -m pytest -q
```

Frontend (run from `frontend/`):
```powershell
npm run dev
npm test              # vitest
npm run lint
npx tsc --noEmit
npm run test:e2e      # playwright; needs the dev server running; API and storage are mocked
```
This Next.js version has breaking changes from older releases. Read the guides in `frontend/node_modules/next/dist/docs/` before writing Next code (see `frontend/AGENTS.md`).

Worker: `docker compose up -d --build worker`; tests are in `worker/tests/`. The image has no pytest, so run them from `worker/` with the backend venv (its deps are a superset): `..\backend\.venv\Scripts\python.exe -m pytest -q tests`.

## Backend conventions

- Layering: routers (`app/api/v1/routers/`) handle HTTP only. Logic lives in `app/services/`. Services raise domain exceptions (`SubmissionNotFound`, `QuotaExceeded`, `MediaNotReady`, …) and routers map them to status codes.
- Auth: `Depends(get_current_user)` or `Depends(RequireRole(UserRole.MEMBER, ...))` from `app/api/deps.py`.
- Inaccessible and unknown resources both return **404**, so existence never leaks.
- State transitions use conditional `UPDATE ... WHERE status IN (...) RETURNING` (`_guarded_transition` in `media_service.py`), so replayed or late events are no-ops. Media transitions sync the linked submission in the same transaction.
- Timestamp columns are `TIMESTAMP WITHOUT TIME ZONE` with DB defaults. Compare them with SQL (`func.now() - timedelta(...)`); binding a tz-aware Python `datetime` fails in asyncpg.
- Broker event contracts are in `backend/app/schemas/events.py` and duplicated in `worker/app/contracts/events.py`. Change both together.
- Settings live in `app/core/config.py` (pydantic-settings). Add new env vars to `.env.example` too.

## Frontend conventions

- The look follows `frontend/DESIGN.md`: colours come from the tokens in `app/globals.css`, shared components live in `components/`.
- Wording: members and coaches are equals. Between people use names ("Feedback from Tia"), not roles. Show "Member", "Coach" or "Admin" (`roleLabels`) only where a label is needed, never the raw value. Avoid "student", "lesson", "learn" and "correction". "Client" means a software client (API, storage, Redis, query), never a person.
- All API access goes through `lib/api/client.ts` plus React Query hooks in `lib/hooks/`. Components don't call Axios directly.
- Uploads use `useMediaUpload()` and playback uses `useMediaPlayback()`. Signed URLs stay in memory and are never persisted or logged.
- HTTP status → user message mapping lives in `submissionErrorMessage` (`lib/hooks/useSubmissions.ts`). Update it when the backend adds a status code.

## Testing expectations

- New backend logic gets a test. Use `tests/api/` (mocked DB, `TestClient`) for HTTP and authorization behaviour, and `tests/integration/` for anything that depends on real SQL (locks, aggregates, migrations, concurrency).
- Don't claim tests passed unless you ran them. Integration tests silently skip without `VICO_TEST_DATABASE`.
