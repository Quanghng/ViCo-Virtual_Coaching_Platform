# Architecture

## 1. Overview

This document describes the target architecture, system boundaries, core architectural decisions, and implementation principles for the application.

The system consists of:

* **Next.js** frontend using the App Router
* **FastAPI** backend providing REST APIs, authentication, and real-time updates
* **PostgreSQL** for persistent application data
* **SQLAlchemy 2.0 Async** as the ORM
* **Alembic** for database migrations
* **RabbitMQ** for asynchronous domain and media-processing events
* **Redis** for real-time event distribution
* **Object Storage** compatible with S3 (MinIO locally, S3/R2/etc. in production)
* **Python media workers** for FFmpeg-based processing
* **CDN** for secure media delivery

The architecture separates the **control plane** from the **data plane**.

### Control Plane

FastAPI is responsible for:

* Authentication and authorization
* Business logic and orchestration
* Database operations
* Presigned URL generation
* Storage webhook handling
* Publishing and consuming domain events
* Real-time client notifications

### Data Plane

Object Storage and media workers are responsible for handling large media payloads.

**Media bytes must never pass through the FastAPI event loop.**

Large uploads follow:

`Browser → Object Storage`

rather than:

`Browser → FastAPI → Object Storage`

This prevents large uploads from consuming API resources and allows the API to remain focused on control-plane operations.

---

# 2. Architectural Decisions

## 2.1 API Paradigm

The application uses:

* **FastAPI REST** for request/response APIs
* **WebSockets or SSE** for server-to-client real-time updates

GraphQL and the previous NestJS API architecture are no longer used.

REST endpoints should be versioned under:

`/api/v1/...`

---

## 2.2 Backend

The backend uses:

* FastAPI
* SQLAlchemy 2.0 Async
* Alembic
* PostgreSQL
* aio-pika
* Redis
* S3-compatible object storage

FastAPI acts primarily as the application's control plane.

Business logic should remain independent from HTTP-specific concerns wherever practical.

---

## 2.3 Database

PostgreSQL is the primary persistent datastore.

SQLAlchemy 2.0 Async is used for database access.

Alembic is the only mechanism used for schema migrations.

Database schema changes must be accompanied by an Alembic migration.

---

## 2.4 Message Broker

RabbitMQ is used for asynchronous processing and domain events.

The Python application uses `aio-pika` for asynchronous RabbitMQ integration.

RabbitMQ should be used when work does not need to block the HTTP request lifecycle, particularly:

* Media processing
* Notifications
* Background jobs
* Domain events

---

## 2.5 Frontend

The frontend uses:

* Next.js
* App Router
* React
* React Query
* TypeScript

Client-side server state should primarily be managed through React Query.

Large media uploads must use direct-to-object-storage uploads through presigned URLs.

---

# 3. System Architecture

```mermaid
flowchart TD
    subgraph Browser["Next.js Client"]
        U["Upload UI / Hooks"]
        C["Chat / Realtime UI"]
        P["Media Player"]
    end

    subgraph Edge["CDN / Edge"]
        CDN["Signed Media Delivery"]
    end

    subgraph API["FastAPI Control Plane"]
        REST["REST API"]
        AUTH["Authentication / RBAC"]
        RT["WebSockets / SSE"]
        DB["SQLAlchemy"]
        PUB["aio-pika Publisher"]
        STORAGE["Storage Integration"]
    end

    subgraph Infrastructure["Infrastructure"]
        OS[("S3 / MinIO / R2")]
        PG[("PostgreSQL")]
        RMQ{{"RabbitMQ"}}
        REDIS[("Redis Pub/Sub")]
    end

    subgraph Workers["Worker Containers"]
        W["Media Worker"]
        F["FFmpeg"]
    end

    U -->|"Request upload"| REST
    REST -->|"Presigned URL"| U
    U -->|"Direct upload"| OS

    OS -->|"ObjectCreated webhook"| REST
    REST -->|"media.uploaded"| RMQ

    RMQ --> W
    W --> F
    W -->|"Read / write media"| OS
    W -->|"media.transcoded"| RMQ

    RMQ --> API
    API --> PG
    API --> REDIS
    REDIS --> RT
    RT --> C

    API -->|"Signed playback URL"| P
    CDN --> P
```

---

# 4. Media Architecture

## 4.1 Cardinal Rule

**Media bytes must never pass through FastAPI.**

FastAPI handles metadata, authorization, orchestration, and signed URLs.

Object Storage handles the actual media payload.

For example, a 500 MB upload follows:

```text
Browser
   │
   │ PUT using presigned URL
   ▼
Object Storage
```

It must not follow:

```text
Browser
   │
   ▼
FastAPI
   │
   ▼
Object Storage
```

This boundary is an architectural constraint.

---

## 4.2 Upload Lifecycle

The upload lifecycle is:

1. The Next.js client requests an upload URL.
2. FastAPI validates:

   * Authentication
   * User role
   * MIME type
   * File size
   * Quota
3. FastAPI creates a `MediaAsset` record with `PENDING` status.
4. FastAPI generates a presigned upload URL.
5. The browser uploads the file directly to Object Storage.
6. Object Storage sends an `ObjectCreated` webhook to FastAPI.
7. FastAPI validates the webhook signature.
8. FastAPI changes the asset status to `UPLOADED`.
9. FastAPI publishes a `media.uploaded` event to RabbitMQ.
10. A media worker consumes the event.
11. The worker downloads the media from Object Storage.
12. FFmpeg performs transcoding and thumbnail generation.
13. The worker uploads the generated media back to Object Storage.
14. The worker publishes `media.transcoded`.
15. FastAPI updates the database.
16. Redis distributes the status update to connected clients.
17. Next.js receives the real-time update.

---

# 5. Media Processing

Media processing is performed outside the FastAPI application.

The media worker is a separate container/process responsible for:

* Downloading source media
* FFmpeg transcoding
* H.264/HLS generation
* Thumbnail generation
* Uploading processed media
* Publishing processing events
* Reporting failures

The worker must not contain HTTP API responsibilities.

This separation allows media processing to scale independently from the API.

---

# 6. Database Architecture

## 6.1 Core Models

### User

Represents an authenticated application user.

Important fields include:

* `id`
* `role`

Supported roles:

* `CLIENT`
* `TRAINER`
* `ADMIN`

Users have relationships to their corresponding profiles and submissions.

---

## 6.2 TrainerProfile

One-to-one relationship with `User`.

Contains trainer-specific information such as:

* Bio
* Hourly rate
* Specialties

Trainer specialties use a many-to-many relationship with `Specialty`.

---

## 6.3 ClientProfile

One-to-one relationship with `User`.

Contains client-specific profile information.

---

## 6.4 Submission

Represents a client submission assigned to a trainer.

A submission connects:

* Client
* Trainer
* Conversation

Submission lifecycle:

```text
DRAFT
  ↓
PENDING
  ↓
UPLOADED
  ↓
TRANSCODING
  ↓
READY
  ↓
REVIEWED
```

A `FAILED` state is available for unsuccessful processing.

---

## 6.5 MediaAsset

Represents a stored media object.

Important fields include:

* `storage_key`
* `status`
* `mime_type`
* `playback_key`
* `thumbnail_key`

`storage_key` must be unique.

A media asset belongs to a submission or review depending on its purpose.

---

## 6.6 Review

Represents trainer feedback for a submission.

A review may contain:

* Text feedback
* Audio feedback
* Video feedback
* Timestamped annotations

---

## 6.7 ReviewAnnotation

Represents a timestamped annotation associated with a review.

Annotations allow trainers to attach feedback to specific points in a video timeline.

---

## 6.8 Message

Messages support multiple message types.

Supported types:

```text
TEXT
SYSTEM
MEDIA_SUBMISSION
REVIEW
```

`content` is nullable because not all message types are text-based.

The frontend uses the message type to determine how the message should be rendered.

---

## 6.9 Database Indexing

Indexes should reflect actual query patterns.

For example, trainer inbox queries should use a composite index such as:

```text
(trainer_id, status)
```

Conversation timelines should have appropriate indexes on their conversation and ordering fields.

Indexes should be added when justified by query patterns rather than indiscriminately.

---

# 7. Messaging Architecture

RabbitMQ is the asynchronous messaging backbone.

## 7.1 Exchanges

### `media.events`

Responsible for media lifecycle events.

Examples:

```text
media.uploaded
media.transcoded
media.failed
```

### `notify.events`

Responsible for user-facing notification events.

Examples:

```text
notification.email
notification.push
```

### `dlx.events`

Dead-letter exchange for failed or rejected jobs.

---

# 8. Worker Architecture

## 8.1 Media Worker

The media worker consumes media-processing jobs.

Example queue:

```text
media.transcode
```

The queue is bound to the appropriate media event routing key.

FFmpeg jobs are resource-intensive, so consumers should use:

```text
prefetch_count = 1
```

This prevents a worker from accepting multiple expensive FFmpeg jobs simultaneously.

Horizontal scaling is achieved by running additional worker containers.

```text
RabbitMQ
    │
    ├── Media Worker 1
    ├── Media Worker 2
    ├── Media Worker 3
    └── ...
```

---

## 8.2 Notification Workers

Notification workers handle lightweight asynchronous tasks such as:

* Email notifications
* Push notifications
* "Review ready" notifications

These workers should remain separate from CPU-intensive media workers.

---

# 9. Real-Time Architecture

Real-time updates are delivered to Next.js clients using WebSockets or SSE.

Redis Pub/Sub is used to distribute events between FastAPI instances.

Example flow:

```text
Media Worker
     │
     ▼
 RabbitMQ
     │
     ▼
 FastAPI
     │
     ▼
 Redis Pub/Sub
     │
     ▼
WebSocket / SSE
     │
     ▼
 Next.js Client
```

This allows multiple FastAPI instances to share real-time events.

Real-time messages should represent application events rather than expose internal infrastructure details.

For example:

```text
submission_updated
```

rather than exposing raw RabbitMQ events directly to the browser.

---

# 10. Frontend Architecture

## 10.1 Data Fetching

React Query is responsible for server-state management.

API access should be centralized rather than scattered throughout UI components.

Components should generally consume query/mutation hooks instead of implementing API requests directly.

---

## 10.2 Media Upload

Large uploads use a dedicated `useMediaUpload()` hook.

The lifecycle is:

```text
useMediaUpload()
      │
      ├── Request presigned URL
      │
      ├── Upload directly to Object Storage
      │
      ├── Report upload progress
      │
      └── Wait for realtime processing status
```

The frontend should never upload large media files through the FastAPI API.

---

## 10.3 Chat

Chat messages use a TypeScript discriminated union.

Example message types:

```text
TEXT
SYSTEM
MEDIA_SUBMISSION
REVIEW
```

A centralized `MessageRenderer` determines the appropriate UI.

```text
MessageRenderer
├── TEXT
├── SYSTEM
├── MEDIA_SUBMISSION
└── REVIEW
```

This keeps message-specific rendering logic isolated from the main chat component.

---

# 11. Authentication & Authorization

Authentication and authorization are implemented using FastAPI dependency injection.

The architecture replaces the previous NestJS Guards and `@Roles()` approach.

Conceptually:

```text
Request
  │
  ▼
JWT Authentication
  │
  ▼
get_current_user
  │
  ▼
RequireRole(...)
  │
  ▼
Endpoint
```

A role-checking dependency should be reusable across endpoints.

Example:

```python
@app.post("/submissions")
async def create_submission(
    user: User = Depends(RequireRole(Role.CLIENT)),
    db: AsyncSession = Depends(get_db),
):
    ...
```

Authorization decisions should be enforced server-side.

The frontend may hide unauthorized UI, but the backend remains the source of truth for permissions.

---

# 12. Media Security

Object Storage buckets must remain private.

Clients should never receive permanent public URLs to protected media.

For playback:

1. Client requests access to a media asset.
2. FastAPI authenticates the user.
3. FastAPI verifies authorization.
4. FastAPI generates a short-lived signed GET URL.
5. Client uses the signed URL to retrieve the media.

Example endpoint:

```text
GET /api/v1/media/{asset_id}/play
```

Authorization should verify that the current user has a legitimate relationship with the asset, such as:

* Asset owner
* Assigned trainer
* Authorized administrator

Signed URLs should have a short expiration period.

---

# 13. Storage Architecture

Object Storage must be S3-compatible.

### Local Development

Use:

```text
MinIO
```

### Production

The storage implementation should support replacing MinIO with a production provider such as:

* Amazon S3
* Cloudflare R2
* Another S3-compatible provider

The application should interact with storage through an abstraction so that changing providers does not require rewriting business logic.

---

# 14. CDN Architecture

Media playback should be delivered through a CDN where appropriate.

The CDN is responsible for efficient media delivery while FastAPI remains responsible for authorization and issuing signed access.

Conceptually:

```text
User
 │
 ▼
FastAPI
 │
 │ authorize
 ▼
Signed URL
 │
 ▼
CDN
 │
 ▼
Private Object Storage
```

The API should not proxy media playback.

---

# 15. API Structure

All APIs should be versioned:

```text
/api/v1/...
```

Suggested high-level domains:

```text
/api/v1/auth
/api/v1/users
/api/v1/trainers
/api/v1/submissions
/api/v1/media
/api/v1/reviews
/api/v1/conversations
/api/v1/webhooks
```

Endpoints should remain organized around business domains rather than infrastructure implementation details.

---

# 16. Architectural Boundaries

The following boundaries are considered architectural constraints.

### FastAPI

Responsible for:

* Authentication
* Authorization
* Business orchestration
* Database operations
* Presigned URL generation
* Event publishing
* Real-time connection management

FastAPI must **not**:

* Proxy large media uploads
* Perform CPU-intensive FFmpeg processing
* Become the media-processing worker

### Media Worker

Responsible for:

* Media downloads
* FFmpeg processing
* Thumbnail generation
* Media uploads
* Media-processing events

The media worker must **not**:

* Implement API endpoints
* Handle user authentication
* Own application business workflows

### Next.js

Responsible for:

* UI
* User interaction
* Client-side state
* API consumption
* Upload progress
* Media playback
* Real-time event handling

Next.js must **not**:

* Bypass backend authorization
* Contain authoritative RBAC logic
* Implement business rules that must be enforced server-side

### RabbitMQ

Responsible for:

* Asynchronous processing
* Event delivery
* Decoupling workers from the API

RabbitMQ must not become the application's source of truth for persistent business state.

PostgreSQL remains the source of truth for application state.

---

# 17. Implementation Roadmap

The following roadmap describes the recommended implementation order.

## Iteration 1 — Foundation

* [x] Set up PostgreSQL, Redis, RabbitMQ, and MinIO in Docker Compose.
* [x] Implement SQLAlchemy models for users and profiles.
* [x] Implement user roles.
* [x] Configure Alembic.
* [x] Create initial database migrations.
* [x] Implement JWT authentication.
* [x] Implement `get_current_user`.
* [x] Implement reusable role-checking dependencies.
* [x] Build initial Next.js profile pages.
* [x] Verify server-side role-based authorization.

No media processing is introduced during this iteration.

---

## Iteration 2 — Storage & Upload Lifecycle

* [ ] Configure S3-compatible storage.
* [ ] Implement `Submission`.
* [ ] Implement `MediaAsset`.
* [ ] Implement presigned upload URL generation.
* [ ] Implement storage webhook handling.
* [ ] Verify webhook signatures.
* [ ] Implement upload status transitions.
* [ ] Implement `useMediaUpload()`.
* [ ] Implement upload progress UI.
* [ ] Verify that media bytes never pass through FastAPI.

---

## Iteration 3 — Media Processing & Real-Time Updates

* [ ] Implement RabbitMQ integration with `aio-pika`.
* [ ] Publish `media.uploaded`.
* [ ] Create the standalone media worker.
* [ ] Integrate FFmpeg.
* [ ] Implement transcoding.
* [ ] Implement thumbnail generation.
* [ ] Publish `media.transcoded`.
* [ ] Implement media failure handling.
* [ ] Implement Redis Pub/Sub.
* [ ] Implement WebSocket or SSE updates.
* [ ] Connect submission status updates to the Next.js UI.

---

## Iteration 4 — Reviews, Chat & Security Hardening

* [ ] Implement `Review`.
* [ ] Implement `ReviewAnnotation`.
* [ ] Implement timestamped video annotations.
* [ ] Implement typed chat messages.
* [ ] Implement `MessageRenderer`.
* [ ] Implement secure media playback.
* [ ] Implement signed GET URLs.
* [ ] Verify object storage remains private.
* [ ] Verify authorization for every protected media asset.
* [ ] Test trainer/client/admin authorization boundaries.

---

## Iteration 5 — Production Storage & Delivery

* [ ] Replace local MinIO configuration with production object storage.
* [ ] Configure CDN delivery.
* [ ] Configure signed media access.
* [ ] Validate storage lifecycle policies.
* [ ] Validate worker scaling.
* [ ] Validate RabbitMQ dead-letter handling.
* [ ] Validate observability and failure recovery.

---

# 18. Architectural Principles

The following principles should guide future development.

1. **Control plane and data plane remain separate.**
2. **FastAPI never proxies large media payloads.**
3. **PostgreSQL is the source of truth for persistent application state.**
4. **RabbitMQ handles asynchronous work and events, not persistent business state.**
5. **Media processing runs outside the API process.**
6. **Object Storage buckets remain private.**
7. **Authorization is enforced by the backend.**
8. **Workers scale independently from the API.**
9. **Infrastructure implementations should remain replaceable where practical.**
10. **Database schema changes require Alembic migrations.**
11. **Architectural boundaries should be preserved even when implementing seemingly convenient shortcuts.**
12. **Prefer existing architectural patterns over introducing new patterns for individual features.**

---

# 19. Technology Summary

| Area                 | Technology                   |
| -------------------- | ---------------------------- |
| Frontend             | Next.js + React + TypeScript |
| Frontend State       | React Query                  |
| Backend              | FastAPI                      |
| Database             | PostgreSQL                   |
| ORM                  | SQLAlchemy 2.0 Async         |
| Migrations           | Alembic                      |
| Message Broker       | RabbitMQ                     |
| RabbitMQ Client      | aio-pika                     |
| Cache / Pub/Sub      | Redis                        |
| Object Storage       | MinIO / S3 / R2              |
| Media Processing     | FFmpeg                       |
| Realtime             | WebSockets / SSE             |
| CDN                  | CloudFront / Cloudflare CDN  |
| Authentication       | JWT + FastAPI Dependencies   |
| Local Infrastructure | Docker Compose               |

---

# 20. Relationship to AI Coding Agents

This document is an architectural reference for AI coding agents and developers.

Before making significant architectural changes, an AI agent should read this document and preserve the boundaries defined here.

In particular, agents should not:

* Route large media uploads through FastAPI.
* Put FFmpeg processing inside API request handlers.
* Bypass backend authorization.
* Introduce direct database access from frontend code.
* Create a second messaging mechanism without architectural justification.
* Modify database schemas without Alembic migrations.
* Introduce new infrastructure dependencies without considering the existing architecture.

When a requested feature conflicts with an architectural principle, the agent should identify the conflict before implementing the change.

The architecture document should be updated when a deliberate architectural decision changes.
