# ViCo — Virtual Coach

> An event-driven, full-stack coaching platform that connects coaches, instructors, and experts with practitioners across any sport, hobby, or physical discipline — golf, martial arts, dance, gymnastics, skateboarding, weightlifting, and more.

Users record and upload short, focused video clips (30–60 seconds) of their movement, form, or technique. Coaches review the exact movement, leave **timestamped video annotations**, and respond with precise text, audio, or media feedback.

---

## Project Overview

ViCo keeps submissions intentionally brief so coaches can review the exact moment that matters and give precise, actionable feedback. The platform is built for **massive scalability**: the backend never touches raw media bytes. Instead, the browser uploads directly to object storage, and all heavy processing (transcoding, validation, thumbnails) is offloaded to isolated background workers.

The result is an API that stays fast and lean under load, while media processing scales independently.

---

## Core Architecture

ViCo enforces a strict separation between the **control plane** and the **data plane**.

### The Cardinal Rule

> **Media bytes must never pass through the FastAPI event loop.**

A large upload follows `Browser → Object Storage` — never `Browser → FastAPI → Object Storage`. This keeps API resources dedicated to orchestration and authorization instead of shuttling bytes.

### Control Plane — FastAPI

Responsible for the "brains" of the system, but never the payload:

- Authentication and role-based authorization (RBAC)
- Business logic and orchestration
- Database operations (PostgreSQL via SQLAlchemy Async)
- Presigned URL generation
- Storage webhook handling
- Publishing and consuming domain events (RabbitMQ)
- Real-time client notifications (WebSockets/SSE + Redis Pub/Sub)

### Data Plane — Object Storage + Media Workers

Responsible for the heavy lifting:

- Direct-to-storage uploads and private media at rest
- FFmpeg transcoding, HLS packaging, and thumbnail generation
- Reading/writing large media artifacts

```mermaid
flowchart TD
    subgraph Browser["Next.js Client"]
        U["Upload UI / Hooks"]
        C["Chat / Realtime UI"]
        P["Media Player"]
    end

    subgraph API["FastAPI — Control Plane"]
        REST["REST API /api/v1"]
        AUTH["Auth / RBAC"]
        RT["WebSockets / SSE"]
        PUB["aio-pika Publisher"]
    end

    subgraph Infra["Infrastructure"]
        OS[("MinIO / S3 / R2")]
        PG[("PostgreSQL")]
        RMQ{{"RabbitMQ"}}
        REDIS[("Redis Pub/Sub")]
    end

    subgraph Workers["Isolated Worker Containers"]
        W["Media Worker"]
        F["FFmpeg"]
    end

    U -->|"1. Request presigned URL"| REST
    REST -->|"2. Presigned PUT URL"| U
    U -->|"3. Direct upload (data plane)"| OS
    OS -->|"4. ObjectCreated webhook"| REST
    REST -->|"5. media.uploaded"| RMQ
    RMQ --> W
    W --> F
    W -->|"Read/write media"| OS
    W -->|"6. media.transcoded"| RMQ
    RMQ --> API
    API --> PG
    API --> REDIS
    REDIS --> RT
    RT --> C
    API -->|"Short-lived signed GET URL"| P
```

> For the full architectural reference, boundaries, and roadmap, see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## Tech Stack

| Area | Technology |
| --- | --- |
| **Frontend** | Next.js (App Router), React, TypeScript, Tailwind CSS |
| **Frontend Data** | Axios, TanStack React Query |
| **Playback** | Video.js / HLS.js |
| **Backend (Control-Plane)** | Python, FastAPI, SQLAlchemy 2.0 (Async), Pydantic v2 |
| **Migrations** | Alembic |
| **Database** | PostgreSQL 15 |
| **Cache / Realtime** | Redis 7 (WebSocket Pub/Sub & caching) |
| **Message Broker** | RabbitMQ 3 (topic exchanges + dead-letter queues) via `aio-pika` |
| **Storage (Data-Plane)** | MinIO (local) · AWS S3 / Cloudflare R2 (production) |
| **Media Worker** | Isolated Python container running FFmpeg via async subprocess |
| **Auth** | JWT + FastAPI dependency injection |
| **Local Infra** | Docker Compose |

---

## Key Features

- **Role-Based Access Control (RBAC)** — JWT authentication with strict `CLIENT`, `TRAINER`/`COACH`, and `ADMIN` roles enforced via FastAPI dependency injection (`RequireRole(...)`).
- **Discipline-Agnostic Profiles** — Coaches set bios, hourly rates, specialties (e.g. "PGA Golf Pro", "B-Boying", "Olympic Weightlifting"), and availability. Clients track skill levels and goals.
- **Direct-to-Storage Uploads** — Secure multipart uploads straight to object storage with UI progress bars; optimized for short, high-framerate movement capture.
- **Async Video Transcoding & Validation** — Background FFmpeg workers enforce the 60-second maximum, package HLS streams, and extract thumbnails without blocking the API.
- **Real-Time Chat & Submissions** — Unified messaging with discriminated message types: `TEXT`, `SYSTEM`, `MEDIA_SUBMISSION`, `REVIEW`.
- **Timestamped Kinematic Reviews** — Coaches attach timeline-specific annotations to the video (e.g. "At 0:04, rotate your hips earlier") plus picture-in-picture or audio replies.
- **Secure CDN Playback** — Buckets stay strictly private; the API mints short-lived (5-minute) signed GET URLs or signed cookies exclusively for authorized users.
- **Decoupled Notifications** — System alerts and push notifications flow through separate RabbitMQ queues (`notify.email`, `notify.push`).

---

## Local Development Setup

### Prerequisites

- Docker Desktop
- Python 3.12+
- Node.js 20+

### 1. Start the infrastructure (Docker Compose)

From the repository root:

```bash
docker compose up -d
```

This launches four services on a shared internal network with health checks and persistent volumes:

| Service | Container | Ports (host:container) | Purpose |
| --- | --- | --- | --- |
| PostgreSQL 15 | `acp_postgres` | `5432:5432` | Primary datastore |
| Redis 7 | `acp_redis` | `6379:6379` | Cache + Pub/Sub |
| MinIO | `acp_minio` | `9000:9000` (API), `9001:9001` (Console) | S3-compatible storage |
| RabbitMQ 3 | `acp_rabbitmq` | `5672:5672` (AMQP), `15672:15672` (Management UI) | Message broker |

- MinIO console: http://localhost:9001
- RabbitMQ management: http://localhost:15672

### 2. Environment variables

Copy the example file and adjust as needed:

```bash
cp .env.example .env
```

Key variables (dev defaults shown — **replace all secrets for production**):

```dotenv
# PostgreSQL
POSTGRES_USER=acp_user
POSTGRES_PASSWORD=acp_password
POSTGRES_DB=acp_db
POSTGRES_HOST=localhost
POSTGRES_PORT=5432

# Redis
REDIS_PASSWORD=acp_redis_password
REDIS_PORT=6379

# MinIO (S3-compatible)
MINIO_ROOT_USER=acp_minio_admin
MINIO_ROOT_PASSWORD=acp_minio_password
MINIO_API_PORT=9000
MINIO_CONSOLE_PORT=9001

# RabbitMQ
RABBITMQ_DEFAULT_USER=acp_rabbit_user
RABBITMQ_DEFAULT_PASS=acp_rabbit_password
RABBITMQ_HOST=localhost
RABBITMQ_PORT=5672
RABBITMQ_MANAGEMENT_PORT=15672

# Backend / Auth
JWT_SECRET_KEY=dev-insecure-change-me-please-use-a-32byte-min-secret
JWT_ALGORITHM=HS256
ACCESS_TOKEN_EXPIRE_MINUTES=30
```

> Generate a production JWT secret with:
> `python -c "import secrets; print(secrets.token_urlsafe(48))"`

The frontend reads its API base URL from `frontend/.env.local`:

```dotenv
NEXT_PUBLIC_API_URL=http://localhost:8000
```

### 3. Backend (FastAPI)

```bash
cd backend
python -m venv .venv
.\.venv\Scripts\activate          # Windows PowerShell
# source .venv/bin/activate       # macOS / Linux

pip install -r requirements.txt
alembic upgrade head              # apply database migrations
uvicorn app.main:app --reload
```

- API: http://localhost:8000
- Interactive docs (Swagger): http://localhost:8000/docs

### 4. Frontend (Next.js)

```bash
cd frontend
npm install
npm run dev
```

- App: http://localhost:3000

### 5. Media Worker (isolated FFmpeg consumer)

```bash
cd worker
# follow the worker README for its virtualenv + FFmpeg requirements
```

### Verification

```bash
# Backend lint
cd backend && ruff check .

# Frontend lint + types
cd frontend && npm run lint && npx tsc --noEmit
```

---

## API & Event Flow

### REST API surface

All endpoints are versioned under `/api/v1`:

```text
/api/v1/auth            # register, login (JWT)
/api/v1/users           # current user, profile
/api/v1/trainers        # coach discovery & profiles
/api/v1/submissions     # client movement submissions
/api/v1/media           # presigned upload/playback URLs
/api/v1/reviews         # trainer feedback & annotations
/api/v1/conversations   # chat threads
/api/v1/webhooks        # storage ObjectCreated callbacks
```

### End-to-end media flow

1. **Request** — Next.js requests a presigned `PUT` URL from FastAPI.
2. **Upload** — The browser uploads the short clip **directly to MinIO/S3** via Axios, bypassing the backend.
3. **Webhook** — Storage emits an `ObjectCreated` webhook to FastAPI, which verifies its signature.
4. **Queue** — FastAPI publishes `media.uploaded` to the `media.events` topic exchange.
5. **Process & validate** — The isolated FFmpeg worker consumes the event, downloads the source, and probes the duration. If it exceeds the 1-minute limit the job is rejected (routed to `dlx.events`); otherwise it transcodes to HLS (`.m3u8`/`.ts`), generates a thumbnail, uploads artifacts back to storage, and publishes `media.transcoded`.
6. **Real-time sync** — FastAPI consumes the transcode event, updates PostgreSQL, publishes to Redis Pub/Sub, and broadcasts a WebSocket message so the Next.js UI updates instantly.

### RabbitMQ topology

| Exchange | Type | Purpose | Example routing keys |
| --- | --- | --- | --- |
| `media.events` | topic (durable) | Media lifecycle | `media.uploaded`, `media.transcoded`, `media.failed` |
| `notify.events` | topic (durable) | User notifications | `notification.email`, `notification.push` |
| `dlx.events` | topic (durable) | Dead-letter for failed/rejected jobs | — |

Media workers use `prefetch_count = 1` so a single worker never accepts multiple expensive FFmpeg jobs at once. Horizontal scaling is achieved by running additional worker containers.

### Submission lifecycle

```text
DRAFT → PENDING → UPLOADED → TRANSCODING → READY → REVIEWED
                                    │
                                    └──▶ FAILED
```

### Secure playback

Buckets remain private. To play media, the client requests access, FastAPI authenticates and authorizes the user (owner, assigned trainer, or admin), then mints a **short-lived (5-minute) signed GET URL** — the API never proxies the media stream itself.

---

## Repository Structure

```text
video-analyze-platform/
├── docker-compose.yaml     # PostgreSQL, Redis, MinIO, RabbitMQ
├── .env / .env.example     # shared infrastructure config
├── backend/                # FastAPI control plane (app/, alembic/)
├── frontend/               # Next.js App Router client
├── worker/                 # Isolated FFmpeg media worker
└── docs/
    └── ARCHITECTURE.md      # full architectural reference
```

---

## Architectural Principles

1. Control plane and data plane remain separate.
2. FastAPI never proxies large media payloads.
3. PostgreSQL is the source of truth for persistent application state.
4. RabbitMQ handles asynchronous work and events, not persistent business state.
5. Media processing runs outside the API process.
6. Object storage buckets remain private.
7. Authorization is enforced by the backend.
8. Workers scale independently from the API.
9. Infrastructure implementations remain replaceable where practical.
10. Database schema changes require Alembic migrations.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the complete set of boundaries and the implementation roadmap.
