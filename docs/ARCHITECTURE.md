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
10. A media worker consumes the event and publishes `media.processing`.
11. The worker downloads the media from Object Storage.
12. FFmpeg probes duration, enforces the 60-second limit, and performs transcoding and thumbnail generation.
13. The worker uploads the generated media back to Object Storage.
14. The worker publishes `media.transcoded`, or `media.failed` plus a dead-letter rejection.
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

* `MEMBER`
* `COACH`
* `ADMIN`

Users have relationships to their corresponding profiles and submissions.

Until migration `f3b8c1d5a7e2` these roles were `CLIENT` and `TRAINER`; the phase notes still use the old names.
Access tokens carry a `role` claim, but authorization always reads the role from the database, so a role
change applies to people who are already signed in.

Members and coaches are equals. The interface uses names between people and shows "Member", "Coach" or
"Admin" only where a label is needed, never the raw value. The full wording rule is in `frontend/DESIGN.md`.

---

## 6.2 CoachProfile

One-to-one relationship with `User`.

Contains coach-specific information such as:

* Bio
* Hourly rate
* Specialties

Coach specialties use a many-to-many relationship with `Specialty`.

Implemented so far: `bio`, one free-text `specialization`, `is_approved` and `is_verified`. A row is
created on the coach's first profile edit or approval; no row means unapproved and unverified.
Approval decides whether members can see and choose a coach. Verification only adds a "Verified"
badge and puts the coach first in the list.
Hourly rate and `Specialty` do not exist yet.

### Coach API

* `GET /api/v1/coaches` lists active, approved coaches (ID, name, specialization, bio,
  `is_verified`) for any signed-in user, verified coaches first, then by name. It never returns emails.
* `GET` and `PUT /api/v1/coaches/me` let a coach read and replace their own name,
  specialization and bio, and see their approval and verification state.
* `POST /api/v1/coaches/{id}/approve` is admin-only. A user who is not a coach gives `404`.
* `POST` and `DELETE /api/v1/coaches/{id}/verify` add and remove the verified badge, admin-only.
  A user who is not a coach gives `404`; verifying an unapproved coach gives `409`.
* Submissions return `coach_is_verified`, the coach's current state, next to `coach_name`.

---

## 6.3 MemberProfile

One-to-one relationship with `User`.

Contains member-specific profile information.

---

## 6.4 Submission

Represents a member's submission, assigned to a coach or posted to the feed.

A submission connects:

* Member
* Coach (empty while the clip waits for one)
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

### Initial Submission API

* `POST /api/v1/submissions` accepts `coach_id` and `title`. Only a member can
  create a submission; its member identity comes from authentication. The assigned
  coach must be active, approved and have the `COACH` role; otherwise `422`.
  `coach_id` is required, and `null` posts the clip to the feed.
* Creation inserts a `DRAFT` submission and a dedicated conversation record in
  one transaction. The conversation is a persistence foundation, not a chat API.
* `GET /api/v1/submissions` supports `status`, `limit` (1-100, default 20), and
  `offset`. Members see their own submissions, coaches see assigned submissions,
  and administrators can see all submissions.
* `GET /api/v1/submissions/{id}` returns submission metadata and its source asset
  metadata. Inaccessible and unknown submissions both return `404`.
* `POST /api/v1/media/request-upload` accepts an optional `submission_id`. Only
  that submission's member can attach an upload. A conditional update reserves
  the draft and moves it to `PENDING`; duplicate requests return `409`.
* This initial version allows one source asset per submission and one conversation
  per submission. Existing standalone uploads remain supported with a null
  `submission_id`; existing media is not automatically reassigned.
* Media transitions update the linked submission in the same database transaction.
  Late events cannot overwrite terminal submission states. `REVIEWED` is set
  only by submitting a review; no public endpoint accepts arbitrary state changes.

### Feed

`submissions.is_public` is `NULL` for a clip sent to one coach, which can never be in the feed. For
a clip posted to the feed it is `true`, or `false` once its member makes it private. A clip is in the
feed when `is_public` is true, it is `READY` or `REVIEWED`, and its member is active. It stays there
after a coach claims and reviews it.

* `GET /api/v1/feed` lists feed clips, newest first, for any signed-in user (`limit` 1-50,
  default 20, `offset`, and `waiting=true` for only those without a coach), each with a five-minute signed thumbnail URL.
  `person_id` keeps the clips that member posted or that coach reviewed. On their own list, members also get
  the feed clips they made private (`is_public: false`). `following=true` keeps the clips posted or
  reviewed by people the caller follows, and `sport` those with that tag. A coach's list starts with the
  clips whose review is shared.
* `GET /api/v1/feed/{submission_id}` returns one such clip, for its own page (`/feed/[submissionId]`).
* Any signed-in user can play a feed clip. The submission and its chat stay
  closed to them (`404`), and so does its review unless the member shares it.
* `POST /api/v1/feed/{submission_id}/claim` makes the calling coach the clip's coach. An
  unapproved coach gets `403`. A guarded update lets one coach win; the others get `404`, as for
  any clip that is not in the feed. The conversation gets the coach in the same transaction, and
  a SYSTEM message tells the member.
* `PATCH /api/v1/submissions/{id}` with `is_public` lets the member hide or show their own feed
  clip at any time. A private clip can be opened by its member, its coach and administrators, and
  cannot be claimed. New playback requests fail at once; a segment URL that is already signed works
  until it expires (five minutes at most).
* The same `PATCH` changes the `title` and `sport` of any of the member's own submissions.
* `DELETE /api/v1/submissions/{id}` deletes the member's own submission with its clip, review, chat, comments
  and notifications. Storage goes first, so if it fails the rows stay and the member can try again. While the
  worker prepares the clip it is `409`. An upload that lands after the delete is removed by the storage webhook.
* **Shared reviews:** `is_review_public` on the same `PATCH` lets the member show the review, with its notes
  and drawings, to everyone signed in (`GET /api/v1/reviews/{submission_id}`). It can be set before the
  review is written, and the coach's page says so before they write. It needs a public clip (a check
  constraint), so a clip sent to one coach cannot share its review, and making a clip private also
  turns sharing off.
* `DELETE /api/v1/feed/{submission_id}/claim` lets the coach give back a clip they claimed and have
  not reviewed; anything else is `404`. The submission gets a new conversation, so the next coach
  cannot read the earlier chat, which nobody but its member and administrators can still open.

### Profiles

`GET /api/v1/people/{id}` returns a member's or coach's public profile to any signed-in user, never the
email. Unknown, inactive and admin accounts are `404`, and so is a coach waiting for approval, except to
themselves. `numbers` is `null` until the first review. A member's numbers count only what the feed
shows; a coach's count every review they gave. The clips come from the feed's `person_id` filter.
`is_following` says whether the caller follows this person, `can_thank` whether this coach reviewed a clip of theirs.

* **Before and after:** `PUT /api/v1/users/me/progress` pins two of the member's own public clips, replacing any
  earlier pair; `DELETE` unpins. `GET /api/v1/people/{id}/progress` returns both, before first, or an empty
  list if the caller may not watch one of them.
* **Thanks:** `PUT /api/v1/people/{id}/thanks` leaves one public thank-you (280 characters) per member on a
  coach's profile; writing again replaces it. Only members the coach reviewed can (`403`). `GET` lists the
  caller's own first, then the newest. `DELETE .../thanks/{author_id}` is for the author, the coach and administrators.

### Social features

Everyone signed in can comment, vote and follow. Comments and votes follow the clip: once its member
makes it private, only that member can still reach them here (`404` for everyone else).

* **Comments:** `GET` and `POST /api/v1/feed/{submission_id}/comments`, `DELETE /api/v1/comments/{id}`.
  Pages hold top-level comments, newest first, each with all its replies, oldest first. A reply to a
  reply is `404`. The author, the clip's member and administrators can delete; replies go with their
  comment. An author's `role` is `null` for a coach waiting for approval, so they get no "Coach" label.
* **Helpful votes:** `PUT` and `DELETE` on `/api/v1/feed/{submission_id}/helpful` and
  `/api/v1/comments/{id}/helpful`. One per person, enforced by the primary key; repeating is a no-op.
* **Follows:** `PUT` and `DELETE /api/v1/people/{id}/follow`, for people whose profile the caller can see.
* **Sport tags:** `submissions.sport` is `BADMINTON`, `GYM`, or `NULL` on clips from before the tags.
  Another sport needs a migration, the `Sport` enum and `frontend/lib/sports.ts`.
* **Photos:** the browser crops a photo to a 512px JPEG, which also drops its metadata. `POST
  /api/v1/users/me/avatar` signs a PUT for that exact size (512 KB at most), and `PUT` on the same path
  puts it to use after checking the object exists. Replacing or removing (`DELETE`) deletes the old
  object. Photos are served by signed URLs, like thumbnails. An upload that is never confirmed stays in storage.
* Comments, follows and thanks are limited to `RATE_LIMIT_SOCIAL_PER_USER` an hour each.

---

## 6.5 MediaAsset

Represents a stored media object.

Important fields include:

* `storage_key`
* `status`
* `mime_type`
* `playback_key`
* `thumbnail_key`
* `duration_seconds`
* `failure_reason`
* `failure_detail`
* `processed_at`

`storage_key` must be unique.

Storage keys are partitioned by role:

* `media/{owner_id}/{asset_id}/source.<ext>` — client uploads; the only prefix that triggers the storage webhook.
* `derived/{owner_id}/{asset_id}/...` — worker artifacts (HLS playlist, segments, thumbnail).
* `avatars/{user_id}/{avatar_id}.jpg` — profile photos, uploaded by the browser and never processed (§6.4, "Photos").

A media asset belongs to a submission or review depending on its purpose.

---

## 6.6 Review

Represents coach feedback for a submission.

A review may contain:

* Text feedback
* Audio feedback
* Video feedback
* Timestamped annotations

The assigned coach can edit a submitted review with `PUT /api/v1/reviews/{submission_id}`,
which replaces the feedback and the whole annotation list. The page saves
the notes each time the coach finishes one. An edit adds a SYSTEM chat message, which also refreshes
the member's open page; edits in a row replace that message. Earlier versions are not kept.

---

## 6.7 ReviewAnnotation

Represents a timestamped annotation associated with a review.

Annotations allow coaches to attach feedback to specific points in a video timeline.

An annotation can carry a drawing in `shapes` (JSONB): lines, arrows, angles, circles, rectangles,
freehand strokes and short texts. Points are fractions of the video frame, so a drawing fits any
player size. The browser draws them over the video; no image is made and the clip is never changed.
The format is `AnnotationShape` in `backend/app/schemas/review.py`, limited to 20,000 points per review.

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

## 6.9 Notification

One row tells one user (`user_id`) about one event: who did it (`actor_id`), on which submission, and
whether it was read. Rows are written by the service that handles the event, in the same transaction.

| Type | Who is told |
|---|---|
| `CLIP_READY`, `CLIP_FAILED` | The member |
| `CLIP_RECEIVED` | The coach the clip was sent to, once it can be played |
| `CLIP_CLAIMED`, `CLIP_RELEASED` | The member |
| `REVIEW_SUBMITTED`, `REVIEW_UPDATED` | The member |
| `MESSAGE` | The other person in the chat |
| `COACH_APPROVED`, `COACH_VERIFIED` | The coach |
| `CLIP_COMMENTED` | The clip's member |
| `COMMENT_REPLIED` | The author of the comment |
| `NEW_FOLLOWER` | The person followed, if the follower has a public profile |

* A new event replaces an unread notification of the same type on the same submission, so a burst of
  messages is one entry. Followers each keep their own. Message and comment text is never copied into a notification.
* A coach who gives a clip back loses its notifications along with their access to it.
* `GET /api/v1/notifications` returns the caller's latest 30. `POST /api/v1/notifications/read` takes
  `ids` and ignores those of other users.
* There is no separate SSE event: everything about a submission also sends `message_created`, on which
  the client refetches. It also polls every minute, which is how coach approval, comments and followers arrive.
* Old rows are not deleted yet.

---

## 6.10 Database Indexing

Indexes should reflect actual query patterns.

For example, coach inbox queries should use a composite index such as:

```text
(coach_id, status)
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

Both consumer queues dead-letter into `dlx.events`, and `dlx.media.q` (bound `media.#`)
collects them:

| Source queue | Dead-letter routing key | What lands there |
| --- | --- | --- |
| `media.transcode.q` (worker) | `media.rejected` | malformed `media.uploaded`; permanent or unexpected processing errors and exhausted retries, each **after** a publisher-confirmed `media.failed` |
| `media.status.q` (API) | `media.status.dead` | malformed status events; unhandled errors while applying one |

Transient worker errors are not dead-lettered on the first failure: the worker sleeps
`min(2**attempt, 30)` s, republishes with `x-attempt + 1` and acks, up to
`WORKER_MAX_ATTEMPTS`. A lost DB connection in the API consumer requeues (`nack`,
1 s delay) instead, so that loop runs only while the database is down.

### Dead-letter runbook

Inspect without consuming (messages go back to the queue):

```powershell
docker exec acp_rabbitmq sh -c 'rabbitmqadmin -u "$RABBITMQ_DEFAULT_USER" -p "$RABBITMQ_DEFAULT_PASS" get queue=dlx.media.q ackmode=ack_requeue_true count=20'
```

Or in the management UI (http://localhost:15672) go to Queues → `dlx.media.q` → **Get messages**
with "Nack message requeue true". The `x-death` header names the source queue and
the reason (`rejected`).

Requeue only after fixing the cause. FAILED is terminal (`mark_failed` and the other
guards never leave it), so replaying a `media.uploaded` for an asset that already
failed re-runs the worker but cannot revive the asset. The member must upload again.
Replaying a `media.status.dead` event does apply, as long as the asset is still in
the matching state. To move messages back, enable the shovel plugins once:

```powershell
docker exec acp_rabbitmq rabbitmq-plugins enable rabbitmq_shovel rabbitmq_shovel_management
```

Then on the `dlx.media.q` page, **Move messages** to the source queue from `x-death`
(`media.transcode.q` or `media.status.q`). To drop everything:
`docker exec acp_rabbitmq rabbitmqctl purge_queue dlx.media.q`.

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
    user: User = Depends(RequireRole(UserRole.MEMBER)),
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
* Assigned coach
* Authorized administrator
* Any signed-in user, while the clip is in the feed (§6.4)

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

**Decision (2026-12-10):** production uses **Amazon S3**. Upload events reach the
storage webhook as S3 → SNS → HTTPS, and the API verifies the SNS message
signatures. MinIO with its shared-token webhook remains the local development store.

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

**Decision (2026-12-10):** the CDN is **Amazon CloudFront**, with Origin Access
Control to the private bucket and short-lived CloudFront signed URLs issued by
FastAPI. CloudFront is optional: without it, playback falls back to S3/MinIO presigned URLs.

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
/api/v1/coaches
/api/v1/submissions
/api/v1/feed
/api/v1/media
/api/v1/reviews
/api/v1/conversations
/api/v1/notifications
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

### Next Step

Iterations 1-5 and PLAN.md Phases 1-10a are complete: the pipeline is verified against
real Amazon S3, SNS and CloudFront. The priority is now a public launch as soon as possible with
a finished product (decided 2026-12-22). The application works end to end in local development, so
the current priority is the design of the whole interface (decided 2026-12-29): PLAN.md Phases
D1-D3. D1 is done (`frontend/DESIGN.md`, tokens, shared components, role-based navigation); D2 is done (review workspace, timeline, list and upload; `docs/phase-D2-notes.md`); D3 is paused for the feed. Posting, watching, claiming, giving back and hiding feed clips is
done, and so are in-app notifications (§6.9), the profile page and social features (§6.4); profile editing, then reporting, hiding and blocking come next, then the rest of D3. The design phases change only the presentation layer in `frontend/`, not the
boundaries, API contracts or data hooks described here. After that: Phases 10b-15 in order.
Checkpoint 10 (domain, server and AWS resources, done by a human with `docs/deploy.md`) can be done
during the design phases and must be finished before 10b. Work that doesn't serve the launch waits until after it.

### Current Status (2026-12-30)

The foundation and the initial Submission backend are implemented, including
per-user upload quota enforcement. The current
UI supports submission creation, linked uploads, role-scoped lists, and persisted
detail/status recovery alongside standalone uploads. Iteration 4 has an authorized
playback API with signed playlist/thumbnail URLs and ticket-gated segment redirects,
plus a registration security fix, a submission-detail HLS.js player, and the
backend/frontend review and timestamped annotation workflow, and typed per-submission
chat (`Message` model, `/conversations/{id}/messages`, server-written MEDIA_SUBMISSION,
REVIEW and SYSTEM entries, `message_created` SSE event, chat panel). Chat has
no pagination beyond the first 100 messages.
For manual testing, the Account page (`/profile`) handles sign-up, sign-in, sign-out
and the coach's own profile, and an admin-only `GET /api/v1/users` backs the `/admin` user
board, where admins approve coaches and add or remove their Verified badge. New coaches start unapproved; coaches who existed
before migration `c5a8d2f4b6e1` are approved. At sign-up people choose "I want feedback" (`MEMBER`) or
"I give feedback" (`COACH`). A name is required at sign-up. ADMIN accounts cannot be registered through the API; promote one in SQL.
Public sign-up is protected: login, registration and upload requests are rate limited through
Redis (429 with `Retry-After`; limits are not enforced while Redis is down), and emails are unique
and compared regardless of case (`ix_users_email_lower`). `X-Forwarded-For` is read only when the
request comes from an address in `TRUSTED_PROXY_IPS`. `APP_ENV=production` turns the API docs off
and refuses to start with example secrets, a localhost CORS origin or no trusted proxy.
Production deployment code exists and was verified locally, not yet on a real server:
`docker-compose.prod.yaml` runs everything on one server behind Caddy, the only service that
publishes ports. Migrations run before the API starts, and a `backup` service writes a nightly
PostgreSQL dump to `backups/` in the media bucket with its own IAM user (expires after 30 days).
Deploy, update, rollback and restore: `docs/deploy.md`.
Storage privacy is verified: `media_updated` SSE events no longer carry
`playback_key`/`thumbnail_key`, a unit test keeps storage keys out of every API
response and event schema (the uploader's own `UploadTicket.storage_key` is the
only exception), and an opt-in live test (`VICO_TEST_STORAGE=1`) confirms the MinIO
bucket refuses anonymous access and signed GET URLs expire.
RabbitMQ dead-letter handling is validated: poison messages and failed jobs reach
`dlx.media.q`, and §7 has the inspect/requeue runbook. Worker scaling is validated
with `--scale worker=3` (concurrent uploads spread across workers; a duplicated
`media.uploaded` leaves the asset READY and its byte-identical derived output
unchanged). `/health/ready` checks Postgres, Redis and RabbitMQ (503 when one is
down, verified live by stopping Redis), the worker has a compose healthcheck, and a
backend sweeper marks assets stuck in UPLOADED (default 6 h, includes queue wait) or
TRANSCODING (default 45 min) FAILED with reason `PROCESSING_TIMEOUT` and the usual chat
and SSE events.
Structured logging is in place. Production storage is verified on real S3 (2026-12-19):
uploads reach READY through S3 -> SNS -> the signature-checked webhook, the bucket refuses
anonymous access, signed URLs expire, and a clip was played in a browser. Local development
stays on MinIO; `docker-compose.s3.yaml` plus `.env.s3.local` switch the stack to S3. The
lifecycle rule expiring `media/` objects tagged `vico-orphan=true` is installed but matches
nothing, because no code sets that tag yet. With the `CLOUDFRONT_*` settings set, playback URLs
are CloudFront signed URLs, verified on a real distribution (2026-12-21): playback works in a
browser, and unsigned, expired and direct S3 requests return 403.

Checked implementation items below mean the code exists, not that the complete
deployed flow has passed integration testing. Source inspection confirms the
direct-to-storage boundary. The registration API regression suite has eight
passing cases with a mocked database; broader authorization, media integration,
and infrastructure verification remain outstanding.

Implementation evidence: `backend/app/models/`, `backend/alembic/versions/`,
`backend/app/core/storage.py`, `backend/app/services/media_service.py`,
`backend/app/api/v1/routers/webhooks.py`, `worker/app/`,
`backend/app/consumers/media_status.py`, `backend/app/core/realtime.py`,
`frontend/lib/hooks/`, and `frontend/app/upload/_components/MediaUploader.tsx`.

Submission persistence, participant-authorized APIs, optional upload linkage, and
transactional media/submission state synchronization are implemented. PostgreSQL
integration tests live in `backend/tests/integration/test_submissions.py` and require
an explicitly selected disposable `acp_test_*` database. They cover authorization,
concurrent upload reservation, rollback, lifecycle guards, and migration roundtrips.

The Next.js submission UI uses the existing REST contracts. Members choose from a picker
of active, approved coaches, and submissions show participant names instead of IDs. Queries are scoped by
user ID and refreshed on mount, focus, reconnection, SSE connection, and media
events. Lists poll every five seconds; detail polling stops at terminal states.
Transient failures retain polling; authorization/not-found errors stop it.
Owner-only draft upload controls preserve the one-source reservation contract.
Navigation shows each role only its own links (`frontend/components/SiteNav.tsx`); `/admin` and
`/upload` keep their routes, and the backend still enforces access.
There is no upload retry/reset API for a reserved submission.

Frontend unit/component tests are in `frontend/tests/`; desktop/mobile browser
tests are in `frontend/e2e/`. Browser tests mock API and storage responses and are
not verification of the full media-processing infrastructure.

The end-to-end submission workflow was manually verified in local development
against the real stack (Docker Compose PostgreSQL, MinIO, RabbitMQ, Redis, and the
worker container): member draft creation, a linked direct-to-MinIO upload, the
storage webhook, worker transcoding, and persisted status recovery in the Next.js
UI all completed successfully. The opt-in test `backend/tests/e2e/test_media_pipeline.py`
(`VICO_TEST_E2E=1`, needs the compose stack and uvicorn) now automates it: a presigned
PUT of a committed 2 KB MP4 reaches READY on both the asset and the submission through
the MinIO webhook, RabbitMQ and the worker; `/play`, the signed playlist and thumbnail,
and a segment 307 are fetched for the member and the assigned coach. A non-video
upload reaches FAILED. The test deletes its users, rows and objects.

The backend now implements `GET /api/v1/media/{asset_id}/play` for active owners,
assigned coaches, and administrators. It returns five-minute signed playlist and
thumbnail URLs plus a `segment_url_template` carrying an asset-scoped playback
ticket. Segment requests recheck authorization and redirect to storage with a TTL
bounded by that ticket. Only managed artifact paths are signed; neither manifests
nor media bytes pass through FastAPI. See README's Secure playback section for
the client contract and credential-handling requirements.

The frontend now renders an HLS.js player for ready source assets in submission
details. `useMediaPlayback` keeps access URLs in memory, rewrites managed fragment
requests through the current segment template, and renews tickets before expiry
without recreating the player. Fragment requests and visibility/network recovery
also check ticket freshness. Access failures stop playback; unsupported browsers
do not fall back to native HLS, which cannot consume this segment contract.

Frontend tests cover ticket renewal, stale responses, cleanup, access errors and
ready-only rendering. Desktop/mobile browser tests decode synthetic HLS media from
a local HTTP fixture server through mocked API redirects and verify seeking,
renewal and credential separation. Live browser playback and bucket CORS were verified
manually against S3 from a local frontend; a deployed frontend origin is still untested.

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
* [x] Verify server-side role-based authorization in code; comprehensive role-boundary tests remain outstanding.

No media processing is introduced during this iteration.

---

## Iteration 2 — Storage & Upload Lifecycle

* [x] Configure S3-compatible storage.
* [x] Implement `Submission` (backend persistence, create/list/detail APIs, media-driven lifecycle, and guarded review transition).
* [x] Implement `MediaAsset` (submission relationship implemented; review relationship remains outstanding).
* [x] Implement presigned upload URL generation.
* [x] Implement storage webhook handling.
* [x] Implement MinIO webhook shared-token authentication.
* [x] Verify webhook signatures (SNS SignatureVersion 2, verified live with S3; MinIO notifications carry only the shared token and stay local-only).
* [x] Enforce per-user upload quota (`USER_STORAGE_QUOTA_BYTES`; PostgreSQL integration test covers concurrency and expiry).
* [x] Implement upload status transitions.
* [x] Implement `useMediaUpload()`.
* [x] Implement upload progress UI.
* [x] Verify that media bytes never pass through FastAPI (source inspection, plus the opt-in live test `backend/tests/e2e/test_media_pipeline.py`).

SNS messages are verified cryptographically (signature and topic ARN). MinIO has no
payload signature, so locally the webhook compares a shared token with `hmac.compare_digest`.

Upload quota: `request-upload` returns `413` when the user's non-failed assets plus
the new file would exceed `USER_STORAGE_QUOTA_BYTES` (default 1 GiB). PENDING
assets count only while their presigned URL is still valid. The check locks the
user row, so concurrent requests cannot both pass it.

---

## Iteration 3 — Media Processing & Real-Time Updates

* [x] Implement RabbitMQ integration with `aio-pika`.
* [x] Publish `media.uploaded`.
* [x] Create the standalone media worker.
* [x] Integrate FFmpeg.
* [x] Implement transcoding.
* [x] Implement thumbnail generation.
* [x] Publish `media.transcoded`.
* [x] Implement media failure handling.
* [x] Implement Redis Pub/Sub.
* [x] Implement WebSocket or SSE updates.
* [x] Connect submission status updates to the Next.js UI through persisted reads, polling, and media-event invalidation.

Media-asset status updates are connected to the upload UI via SSE. Submission
state is shown through its GET API with polling and refetch on SSE connection or
media events; submission-specific SSE events are not implemented. There is still no standalone
media-status GET endpoint. Processing success and failure are covered end to end by
the opt-in `backend/tests/e2e/test_media_pipeline.py`; retry/dead-letter and realtime
(SSE) behavior still lack automated live coverage.

---

## Iteration 4 — Reviews, Chat & Security Hardening

* [x] Implement `Review`.
* [x] Implement `ReviewAnnotation`.
* [x] Implement timestamped video annotations.
* [x] Implement typed chat messages.
* [x] Implement `MessageRenderer`.
* [x] Implement secure media playback (backend contract and submission player implemented; live MinIO verification outstanding).
* [x] Connect signed GET URL generation to an authorized playback API, including segment access.
* [x] Block public `ADMIN` registration and add API regression tests (`backend/tests/api/test_auth_registration_api.py`).
* [x] Verify object storage remains private (`backend/tests/integration/test_storage_privacy.py`, `backend/tests/unit/test_no_storage_key_leakage.py`).
* [x] Verify authorization for every protected media asset (PostgreSQL integration tests cover owner/assigned-coach/admin/outsider/inactive cases for playback, segments, uploads, submissions, reviews and conversations).
* [x] Test coach/member/admin authorization boundaries (route sweep: `backend/tests/api/test_authorization_boundaries_api.py` checks every non-public route rejects anonymous/invalid tokens, plus role gates; resource-level cases remain under "Verify authorization for every protected media asset").

---

## Iteration 5 — Production Storage & Delivery

* [x] Replace local MinIO configuration with production object storage (S3 + SNS verified live with the e2e and storage privacy tests; MinIO stays the local store).
* [x] Configure CDN delivery.
* [x] Configure signed media access.
* [x] Validate storage lifecycle policies (rules installed on S3 and MinIO, `derived/` never matched; the `vico-orphan` expiry is inert until code sets the tag).
* [x] Validate worker scaling (live `test_concurrent_uploads_spread_across_workers` and `test_duplicate_delivery_keeps_asset_ready` with `--scale worker=3`; prefetch stays 1, derived keys are deterministic and encodes byte-identical, `_guarded_transition` ignores replays).
* [x] Validate RabbitMQ dead-letter handling (malformed, permanent and retries-exhausted jobs are rejected into `dlx.media.q`, transient ones back off and retry; worker and consumer unit tests plus the live `test_garbage_events_land_in_dead_letter_queue`; runbook in §7).
* [x] Validate failure recovery (`/health` liveness and `/health/ready` readiness over Postgres/Redis/RabbitMQ returning 503 without details, verified live by stopping Redis; worker compose healthcheck on a broker-gated heartbeat file; a lifespan sweeper fails UPLOADED/TRANSCODING assets idle past `MEDIA_STUCK_UPLOADED_AFTER_SECONDS`/`MEDIA_STUCK_TRANSCODING_AFTER_SECONDS` with reason `PROCESSING_TIMEOUT` under a guarded transition, covered by `test_sweeper_fails_stuck_media_and_loses_to_late_events`).
* [x] Validate observability (backend and worker log one JSON object per line via stdlib `logging` with a scrubbing formatter; backend lines carry `request_id` and the response an `X-Request-ID` header, worker lines carry `asset_id`; `test_log_hygiene.py` scans playback and webhook logs for tokens, signed URLs and storage keys. No metrics exporter is a dependency, so none was added: alert on the log fields in `docs/phase-5-notes.md`).

---

## Iteration 6 — Usable Product & Private Pilot

Scope and acceptance checks for Iterations 6 and 7 are in `PLAN.md`.

* [x] Coach approval, coach list and names instead of IDs (Phase 8; PostgreSQL API tests in `test_submissions.py`, Playwright picker test).
* [x] Rate limits and production safety checks for public sign-up (Phase 9; `test_rate_limits_api.py`, and `test_safe_signup.py` on real PostgreSQL and Redis).
* [x] Production deployment code for one server with HTTPS and backups (Phase 10a; verified locally through Caddy, see `docs/phase-10a-notes.md`).
* [x] Design direction, tokens, shared components and role-based navigation (Phase D1; see `frontend/DESIGN.md`).
* [x] Roles renamed to `MEMBER` and `COACH` in the database, API, code and interface (before D2; `test_role_rename_migration.py`).
* [x] Verified coach badge, separate from approval (before D2; migration `b6e2d9a4c1f8`, PostgreSQL API tests in `test_submissions.py`).
* [x] Core journey design: submission list, upload, review workspace, chat (Phase D2; see `docs/phase-D2-notes.md`).
* [x] Feed: post a clip without a coach, watch it, claim it, give it back, make it private (migrations `a7c4e1f9b2d6`, `d3f8b6a1c9e4`, `test_feed.py`).
* [x] In-app notifications: bell, list and toast (migration `e5b9c2d7f1a3`, `test_notifications.py`, `frontend/e2e/notifications.spec.ts`).
* [x] Drawings on review annotations (migration `f7d2a8c4b1e6`, `test_review_shapes.py`, `test_submissions.py`, `frontend/e2e/submissions.spec.ts`).
* [x] Profile page: `/people/[id]`, numbers, clips, names as links, "Send a clip" (`test_people.py`, `frontend/e2e/people.spec.ts`).
* [x] Social features: comments, helpful votes, follows, sport tags, photos (migration `a8e3f5d1c7b2`, `test_social.py`, `frontend/e2e/social.spec.ts`).
* [x] Shared reviews, before and after, thanks (migration `c4d9e2a7f1b8`, `test_social.py`, `frontend/e2e/people.spec.ts`).
* [ ] Profile editing for members and the coach's switch for their numbers (next; see `PLAN.md`, "Profiles").
* [ ] Feed moderation: reporting, hiding and blocking (current priority; required before the public launch).
* [ ] Landing page, onboarding, remaining screens and accessibility (Phase D3; landing page and sign-up done).
* [ ] Live verification and private pilot (Phase 10b).

---

## Iteration 7 — Public Launch

* [ ] Email verification, password reset and review notifications through the notification worker (Phase 11).
* [ ] Upload retry and abandoned-upload cleanup (Phase 12).
* [x] Members edit and delete their own submissions (from Phase 13; `test_feed.py`).
* [ ] Account deletion, data download and legal pages (Phase 13).
* [ ] Pilot fixes, and the Phase 11-13 screens brought to the same design and accessibility level (Phase 14).
* [ ] Security review, load test, restore test and launch (Phase 15).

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
