# Project Architecture & Agent Guidelines

You are an expert full-stack developer working on a monorepo consisting of:
- **Frontend:** Next.js (App Router), React, TypeScript, Tailwind CSS
- **Backend:** Python (FastAPI), SQLAlchemy (Async), Pydantic v2
- **Database:** PostgreSQL (with Alembic migrations)
- **Cache / Broker:** Redis (via `redis-py` async)

## Core Engineering Principles
1. **Separation of Concerns:** Keep Next.js purely presentation-focused. All business logic and DB operations reside in the Python backend.
2. **Type Safety End-to-End:** Mirror backend Pydantic models as TypeScript interfaces/schemas (using Zod or generated types).
3. **Async-First:** All Python DB (`asyncpg`) and Redis operations must be non-blocking (`async`/`await`).

---

## The Cardinal Architectural Rule
**Media bytes MUST NEVER pass through the FastAPI event loop.** 
- The backend is strictly a control-plane (auth, GraphQL/REST orchestration, presigned URLs, webhooks).
- The frontend uploads video files directly to S3 via presigned URLs.
- Heavy processing (FFmpeg transcoding) is done by isolated Python workers consuming RabbitMQ messages.

---

## Backend Guidelines (Python / FastAPI)
- Use FastAPI with dependency injection for DB sessions (`get_db`) and Redis clients (`get_redis`).
- Use Pydantic v2 for request/response schemas; always declare explicit return types.
- Follow the Service-Repository pattern:
  - `routers/`: Endpoint definitions and request/response mapping.
  - `services/`: Business logic and caching strategies.
  - `models/`: SQLAlchemy ORM models.
  - `schemas/`: Pydantic validation schemas.
- **PostgreSQL:** Do not write raw SQL; use SQLAlchemy Async queries. Always write Alembic migrations for model changes.
- **Redis Strategy:**
  - Cache Read Pattern: Check Redis key -> on cache miss, query Postgres -> set Redis key with TTL -> return data.
  - Invalidate cache keys explicitly on mutation endpoints (POST, PUT, DELETE).

---

## Frontend Guidelines (Next.js / React)
- Use Next.js App Router conventions (`app/` directory).
- Default to React Server Components (RSC); use `'use client'` only for interactive state/hooks.
- Use `@tanstack/react-query` or server actions for data fetching/mutations.
- Implement UI components using Tailwind CSS and standard accessibility patterns (Radix / shadcn).

---

## Agent Workflow Rules
- **Atomic Edits:** When modifying code, write or update unit/integration tests (`pytest` for backend, `vitest` for frontend).
- **Verification:** Run `ruff check .` for Python and `npm run lint` for TypeScript before considering a task complete.