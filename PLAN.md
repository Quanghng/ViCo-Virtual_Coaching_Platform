# PLAN — road to public launch

**Goal: open ViCo to the public as soon as possible, with a finished product.** Phases 1–7 built and
verified the platform (`docs/ARCHITECTURE.md` §17, Iterations 1–5). Phases 8–15 are the launch path (Iterations 6–7).

**Current priority (decided 2026-12-29): the feed, then the rest of the interface design (Phase D3), before going live with Phase 10b.**

Each phase is sized for **one `/goal` run** and **one review of about 10 minutes**.
Run them in order: later phases use the test harness and health checks from earlier ones.

## Progress

- [x] Phase 1 — Automated end-to-end pipeline test (done 2026-12-10)
- [x] Phase 2 — Dead-letter handling (done 2026-12-10)
- [x] Phase 3 — Worker scaling and idempotency (done 2026-12-10)
- [x] Phase 4 — Health checks and stuck-job recovery (done 2026-12-10)
- [x] Phase 5 — Logging and metrics (done 2026-12-10)
- [x] Phase 6a — Storage lifecycle, S3 config and SNS webhook signatures (code) (done 2026-12-10)
- [x] Phase 6b — Verify against real S3 + SNS (done 2026-12-19)
- [x] Phase 7a — CloudFront delivery (code) (done 2026-12-19)
- [x] Phase 7b — Verify real CloudFront playback (done 2026-12-21)

**Launch path**

- [x] Phase 8 — Trainer discovery and readable names (done 2026-12-22)
- [x] Phase 9 — Safe public sign-up (done 2026-12-22)
- [x] Phase 10a — Production deployment (code) (done 2026-12-29)
- [x] Phase D1 — Design direction and foundations (done 2026-12-29)
- [x] Role rename — `MEMBER` and `COACH` everywhere, before D2 (done 2026-12-29)
- [x] Verified coach badge — separate from approval, before D2 (done 2026-12-29)
- [x] Phase D2 — Core journey design (done 2026-12-29)
- [x] Feed, part 1 — post, watch and claim (done 2026-12-29)
- [ ] Feed, part 2 — reporting, hiding and blocking ← **current priority**
- [ ] Phase D3 — Remaining screens and final polish
- [ ] Phase 10b — Live and private pilot → **M1**
- [ ] Phase 11 — Email: verification, password reset, "review ready"
- [ ] Phase 12 — Upload recovery
- [ ] Phase 13 — User data and legal pages
- [ ] Phase 14 — Product finish → **M2**
- [ ] Phase 15 — Public launch → **M3**

## Rules for every phase

Paste these with each `/goal` (they repeat CLAUDE.md, but `/goal` runs are long):

- Read `docs/ARCHITECTURE.md` §17 and the files listed under the phase first. Do only the phase's scope. Ideas that don't serve the public launch go to "After launch", not into the phase.
- Media bytes never pass through FastAPI. FFmpeg stays in `worker/`. Buckets stay private.
- Every schema change needs an Alembic migration. New env vars go in `config.py` and `.env.example`.
- Run the phase's "Done when" commands and paste their real output. Don't call a skipped test a pass.
- Tick the roadmap item in §17 and update "Current Status" and "Next Step".
- When every "Done when" item passes, change the phase's line under **Progress** in this file from `- [ ]` to `- [x]`, and add the date, e.g. `- [x] Phase 1 — … (done 2026-12-11)`. Change nothing else in PLAN.md. A BLOCKED phase stays unticked.
- Leave the changes uncommitted, then write `docs/phase-N-notes.md` (≤ 30 lines): what changed, how it was verified, and what's still open.
- **HUMAN CHECKPOINT:** when a phase reaches one, write its checklist into `docs/phase-N-notes.md`, print the same checklist, and **stop**. The goal is met at that point. Don't create, change or delete cloud resources yourself (no write calls with the AWS CLI or SDK), don't mock the real resource to get past the checkpoint, and never ask for secrets in chat: I put them in `.env`. The work continues only in the matching "b" phase, whose goal line contains my confirmation.
- **Retry budget:** a retry is one more full run of the "Done when" commands after a failed run. Each phase's **Max retries** line sets the maximum, and its goal line repeats it. A missing checkpoint item found by the read-only checks in 6b/7b costs no retry. If the budget runs out, stop: don't weaken, skip or delete a test to get green. Write `docs/phase-N-notes.md` with the failing output, what was tried, and the suspected cause, and say the phase is BLOCKED.

## Baseline (2026-12-10, before Phase 1)

All suites are green, so any red in a phase comes from that phase:
- backend: `pytest -q` with `VICO_TEST_DATABASE=acp_test_db` gives 104 passed, 1 skipped. `ruff check .` is clean (`backend/ruff.toml` allows FastAPI's `Depends` defaults).
- worker: 9 passed (command in CLAUDE.md).
- frontend: `npm test` 58 passed, `npm run lint` and `npx tsc --noEmit` clean.
- `docker compose up -d --scale worker=3` needs no compose changes (the worker has no `container_name` or ports).

Production provider (decided 2026-12-10): **AWS S3 + CloudFront**. S3 sends upload events through SNS, which signs its messages, and CloudFront has native signed URLs. MinIO stays the local dev store.

---

## Phase 1 — Automated end-to-end pipeline test

Closes the "automated integration coverage outstanding" notes in Iterations 2 and 3.

**Scope**
- Add an opt-in test, `backend/tests/e2e/test_media_pipeline.py`, gated on `VICO_TEST_E2E=1`. It follows the `VICO_TEST_STORAGE` pattern and runs against the real compose stack.
- The test registers a client, creates a submission, calls `request-upload`, PUTs a tiny generated MP4 to the presigned URL, then waits up to 60 s for the asset to reach READY and the submission to update. It finishes by calling `/play` and fetching the signed playlist URL.
- Add a negative case: upload a file that isn't a video and expect the asset to reach FAILED.
- Write the test fixture with FFmpeg inside the worker container, or commit a tiny MP4 file of 10 KB or less. Don't add FFmpeg to the backend.

**Out of scope:** CI wiring, and any changes to app code (unless the test finds a bug: fix it and explain the fix in the notes).

**Max retries:** 4. This is the first live harness, and webhook, worker and polling timing can be flaky.

**Done when:**
- With `docker compose up -d` and uvicorn running, `$env:VICO_TEST_E2E='1'; .venv\Scripts\python.exe -m pytest tests/e2e -q` passes both cases.
- The default `pytest -q` still passes, with the e2e tests skipped.

**Review:** Is the test truly opt-in? Does it clean up its user and objects? Does the timeout fail with a clear message?

---

## Phase 2 — Dead-letter handling

Iteration 5: "Validate RabbitMQ dead-letter handling".

**Scope**
- Read `worker/app/main.py`, `worker/app/processor.py`, `backend/app/consumers/media_status.py` and `backend/app/core/broker.py`.
- Tests (in `worker/tests/` and backend unit tests) checking that:
  - a malformed payload and a permanent processing error are both rejected without requeue and land on the DLX;
  - a transient error retries with backoff and does not dead-letter on the first failure;
  - a poison message in the backend status consumer reaches the DLQ.
- Extend the Phase 1 e2e suite with a live check: publish garbage to `media.events`, then assert that it appears in `dlx.media.q`.
- Add a short runbook section in `docs/ARCHITECTURE.md` §7: how to inspect the DLQ and how to requeue from it (with the RabbitMQ management UI or `rabbitmqadmin`, not new code).

**Out of scope:** a DLQ replay service or an admin UI.

**Max retries:** 3. Mostly unit tests, plus one live DLQ case.

**Done when:**
- The worker tests pass.
- Backend `pytest -q` passes.
- The live DLQ e2e case passes.

**Review:** Can anything loop forever (requeue=True on permanent errors)? Is a failed asset marked FAILED before its message is dead-lettered?

---

## Phase 3 — Worker scaling and idempotency

Iteration 5: "Validate worker scaling".

**Scope**
- E2E test: upload 3 or more clips at once and assert that they all reach READY. The worker logs should show more than one worker taking jobs.
- Duplicate delivery: publishing the same `media.uploaded` twice must not corrupt derived output or regress the asset status. The test asserts this, relying on `_guarded_transition`. Fix the worker if its output paths aren't deterministic.

**Out of scope:** autoscaling, Kubernetes.

**Max retries:** 3. Live concurrency, but it builds on the Phase 1 harness.

**Done when:**
- The scaling e2e case passes with `--scale worker=3`.
- The duplicate-delivery e2e case passes with `--scale worker=3`.
- The worker tests pass.

**Review:** Is `prefetch_count` still 1? Could two workers writing the same `derived/` key leave mixed output?

---

## Phase 4 — Health checks and stuck-job recovery

Iteration 5: "Validate observability and failure recovery" (first half).

**Scope**
- Split `/health` into liveness and readiness: `/health` stays a cheap check, and a new `/health/ready` checks Postgres, Redis and RabbitMQ with short timeouts. Return 503 when a dependency is down, and don't leak details.
- Add a worker healthcheck in compose (for example, the process is alive and connected to the broker). This uses no HTTP server, because the worker gets no endpoints.
- Stuck assets: anything in UPLOADED/TRANSCODING longer than `MEDIA_STUCK_AFTER_SECONDS` gets marked FAILED with a reason. Use a guarded transition so the linked submission syncs, and emit the same SSE/chat events as a normal failure. Run the sweep as a periodic task in the backend lifespan, next to the consumer.
- Tests: API tests for readiness, and a PostgreSQL integration test for the sweeper (compare timestamps in SQL).

**Out of scope:** metrics and tracing (Phase 5), and automatic re-publishing of stuck jobs.

**Max retries:** 4. The sweeper races with late events, and the integration DB tests are involved.

**Done when:**
- Backend `pytest -q` passes, including the integration tests with `VICO_TEST_DATABASE`.
- Stopping Redis makes `/health/ready` return 503 (output pasted).
- Starting Redis again brings back 200 (output pasted).

**Review:** Does the sweeper race with a late `media.transcoded`? The guarded `WHERE status IN (...)` must make the late event a no-op, or the sweep must lose cleanly. Is the threshold longer than the worst-case transcode?

---

## Phase 5 — Logging and metrics

Iteration 5: "Validate observability and failure recovery" (second half).

**Scope**
- Structured JSON logs in the backend and worker, using stdlib `logging` with a formatter rather than a new framework, unless one is already installed. Carry a request ID in the backend and the asset ID in the worker.
- Make sure no log line contains a signed URL, token or storage key (signed URLs must never be logged). Add a unit test that scans captured logs from the playback and upload paths.
- Metrics: only if an exporter is already a dependency. Otherwise, document the log fields to alert on (failed assets, DLQ depth, how long transcodes take) and skip adding a dependency.

**Max retries:** 2. Local unit tests only.

**Done when:**
- All backend tests pass.
- All worker tests pass.
- `docker compose logs worker` shows JSON lines.

**Review:** Is any secret or signed URL logged? Did the change add a dependency?

---

## Phase 6a — Storage lifecycle, S3 config and SNS webhook signatures (code)

Iteration 5: "Validate storage lifecycle policies" and "Replace local MinIO configuration with production object storage", plus Iteration 2: "Verify webhook signatures". Phase 6a writes and tests the code; Phase 6b verifies it against real AWS.

**Scope**
- Lifecycle rules: expire orphaned `media/` objects whose PENDING upload never completed, and abort incomplete multipart uploads. Don't expire `derived/` output: it's needed for as long as the submission exists. Apply the rules to MinIO with `mc ilm` in the `minio_init` step. Put the matching S3 lifecycle configuration in `docs/aws/s3-lifecycle.json`.
- Production config: `.env.production.example` for S3 (`S3_USE_PATH_STYLE=false`, region, no custom endpoint or the regional one). Document the bucket's Block Public Access setting, and the CORS rule for presigned PUT from the frontend origin. Change `StorageClient` only if S3 actually needs it.
- SNS webhook: the bucket publishes `s3:ObjectCreated:*` for the `media/` prefix to an SNS topic with an HTTPS subscription to `/api/v1/webhooks/storage`. In `webhooks.py`:
  - verify the SNS signature (SignatureVersion 2/SHA256; the cert URL must be `https://sns.<region>.amazonaws.com/...`; cache the cert);
  - confirm `SubscriptionConfirmation` only for the configured `SNS_TOPIC_ARN`;
  - unwrap `Notification.Message` into the existing S3 event parsing.
  Keep MinIO's shared-token path for local dev, choosing the mode from the request (the `x-amz-sns-message-type` header).
- Add `cryptography` to `backend/requirements.txt`. It's needed here and in Phase 7. No other new dependencies.
- Tests: valid, tampered, wrong-topic, foreign-cert-host and missing-signature SNS messages; SNS unwrapping feeds `mark_uploaded`. MinIO token tests stay green.

- Put every AWS policy the checkpoint needs as a file in `docs/aws/`: bucket policy, CORS, SNS topic access policy, and the IAM policy for the backend's and worker's keys (least privilege: only the bucket and the actions the code uses). Leave `<placeholders>` for account IDs and ARNs.

**Out of scope:** creating any AWS resource (see the checkpoint). Don't tick §17 yet; 6b does.

**Max retries:** 4. `mc ilm`, the SNS signature format and a new dependency are all new ground.

**Done when:**
- `mc ilm rule ls local/acp-media` shows the rules.
- Backend `pytest -q` (with `VICO_TEST_DATABASE`) passes, including the new SNS tests.
- `ruff check .` is clean.
- Checkpoint 6 is written to `docs/phase-6-notes.md` and printed.

### 🛑 Checkpoint 6 — you, in the AWS console (≈ 30 min)

The agent writes this checklist into `docs/phase-6-notes.md`, filled in with the real file names, and stops. Do all of it, then run the Phase 6b goal line.

1. Create the S3 bucket in your region, with Block Public Access fully on. Apply `docs/aws/s3-cors.json` and `docs/aws/s3-lifecycle.json`.
2. Create an IAM user (or role) for the backend and the worker with `docs/aws/iam-policy.json`. Put its keys and the bucket name in `.env`, following `.env.production.example`.
3. Make the local backend reachable over public HTTPS for SNS, for example `cloudflared tunnel --url http://localhost:8000` or `ngrok http 8000`.
4. Create an SNS topic with `docs/aws/sns-topic-policy.json`, and set `SNS_TOPIC_ARN` in `.env`. Add an HTTPS subscription to `https://<tunnel>/api/v1/webhooks/storage`. With the backend running, the subscription should switch to **Confirmed**.
5. Add a bucket event notification: `s3:ObjectCreated:*`, prefix `media/`, sent to that topic.

**Review (6a):** Could a lifecycle rule delete live sources or derived output? Are the IAM and bucket policies least-privilege? Is the SNS cert-host check strict (no `startswith`-style bypass)?

---

## Phase 6b — Verify against real S3 + SNS (after Checkpoint 6)

**Scope**
- First, read-only checks that Checkpoint 6 is done. If the AWS CLI is configured, use `aws s3api get-public-access-block`, `get-bucket-cors`, `get-bucket-lifecycle-configuration`, `get-bucket-notification-configuration` and `aws sns list-subscriptions-by-topic`; otherwise ask me to paste their output. If anything is missing, stop and list what's missing. That costs no retry.
- Run the Phase 1 e2e test against S3: switch `.env` to the S3 settings and point the worker at S3 too. The upload should reach READY through SNS. Fix only small config or code gaps.
- Check privacy live: an anonymous GET on a real object returns 403, and a presigned URL expires.
- Tick the Phase 6 items in §17 and switch `.env` back to MinIO when done.

**Max retries:** 2. Failures here are usually AWS configuration, which needs you, not more retries.

**Done when:**
- The read-only AWS checks show Checkpoint 6 is done.
- The e2e test passes against S3, with the upload reaching READY through SNS (output pasted).
- An anonymous GET on a real object returns 403 (output pasted).
- A presigned URL stops working after it expires (output pasted).
- `.env` is back on MinIO.

**Review (6b):** Did anything get changed in AWS by the agent? (It shouldn't have.) Is `.env` back on MinIO?

---

## Phase 7a — CloudFront delivery (code)

Iteration 5: "Configure CDN delivery" and "Configure signed media access". Requires 6b to be done.

**Scope**
- Add optional settings: `CLOUDFRONT_DOMAIN`, `CLOUDFRONT_KEY_PAIR_ID` and `CLOUDFRONT_PRIVATE_KEY` (PEM from env or a secret file, never logged). When they're set, the playlist, thumbnail and segment redirect URLs are CloudFront signed URLs (canned policy, short expiry), built with `botocore.signers.CloudFrontSigner` and `cryptography`. When they're unset, keep today's S3 presigned behaviour, so local MinIO is unchanged.
- Put the distribution setup in `docs/aws/`: the bucket policy that allows only this distribution through Origin Access Control, and the distribution settings (OAC, trusted key group, restricted viewer access, HTTPS only).
- Keep the segment ticket flow unchanged. Only the redirect target changes.
- Tests: unit tests for the CDN signer (expiry, path scoping) and an API test for the redirect target in both modes. Re-run the frontend playback tests.

**Out of scope:** creating any AWS resource. Don't tick §17 yet; 7b does.

**Max retries:** 3. The signer is new, and the backend, frontend and Playwright suites all have to pass.

**Done when:**
- Backend `pytest -q` passes.
- `npm test` passes.
- `npm run test:e2e` passes (Playwright needs `npm run dev` running).
- Checkpoint 7 is written to `docs/phase-7-notes.md` and printed.

### 🛑 Checkpoint 7 — you, in the AWS console (≈ 20 min)

The agent writes this checklist into `docs/phase-7-notes.md` and stops. Do all of it, then run the Phase 7b goal line.

1. Generate an RSA key pair locally (`openssl genrsa -out cf_private.pem 2048`, then `openssl rsa -pubout -in cf_private.pem -out cf_public.pem`). Upload the **public** key to CloudFront and add it to a new key group.
2. Create a CloudFront distribution with the S3 bucket as its origin, using Origin Access Control and the settings in `docs/aws/`. Restrict viewer access to the key group.
3. Replace the bucket policy with `docs/aws/s3-bucket-policy-cloudfront.json`, filled in.
4. Put `CLOUDFRONT_DOMAIN`, `CLOUDFRONT_KEY_PAIR_ID` and the private key path in `.env`. Keep `cf_private.pem` out of git.

**Review (7a):** Does a CloudFront-signed URL grant only one asset's paths, and does it expire? Is there any unsigned path from the CDN to the bucket? Is the private key ever logged?

---

## Phase 7b — Verify real CloudFront playback (after Checkpoint 7)

**Scope**
- First, read-only checks that Checkpoint 7 is done (`aws cloudfront get-distribution-config` and `aws s3api get-bucket-policy`, or ask me to paste them). If anything is missing, stop and list it. That costs no retry.
- With `.env` on S3 + CloudFront, upload a clip end to end, call `/play`, and fetch the playlist, one segment and the thumbnail through CloudFront.
- Check privacy live: an unsigned CloudFront URL returns 403, an expired signed URL returns 403, and a direct S3 GET returns 403.
- Ask me to watch one video in the browser and confirm it plays. Wait for my answer.
- Tick the Phase 7 items in §17, switch `.env` back to MinIO, and update "Next Step" to point at the backlog below. Iteration 5 is then complete.

**Max retries:** 2. Same reason as 6b.

**Done when:**
- The read-only AWS checks show Checkpoint 7 is done.
- The signed fetches of the playlist, one segment and the thumbnail through CloudFront succeed (output pasted).
- An unsigned CloudFront URL returns 403 (output pasted).
- An expired signed URL returns 403 (output pasted).
- A direct S3 GET returns 403 (output pasted).
- I've confirmed playback in the browser.
- `.env` is back on MinIO.

**Review (7b):** Same as 6b, plus: did I really confirm playback?

---

# Road to public launch (Phases 8–15)

Goal (decided 2026-12-22): open ViCo to the public as soon as possible, with a finished product rather than a demo.

**How to choose work:** a task belongs before launch only if, without it, a new user can't complete sign up → choose a coach → upload → get a review → chat, or launching would be unsafe or unlawful. Everything else goes to "After launch". The design phases D1–D3 are the one agreed exception. No new infrastructure beyond what a phase lists.

| Milestone | Reached after | Meaning |
|---|---|---|
| **M1 — Private pilot** | Phase 10b | ViCo is online; 1 coach and 3–5 members use it with real clips |
| **M2 — Feature complete** | Phase 14 | Nothing a public user needs is missing |
| **M3 — Public launch** | Phase 15 | Sign-up is announced publicly |

Pilot feedback goes into Phase 14 if it blocks or confuses users, otherwise into "After launch".

## Phase 8 — Trainer discovery and readable names

Today a client must paste a trainer's UUID, and pages show IDs instead of people.

**Scope**
- Trainer approval: a migration adds the approval state. Trainers who already exist become approved, new ones start unapproved. An admin approves them from the `/admin` board through an admin-only endpoint.
- `GET /api/v1/trainers`: active, approved trainers with name, specialization and bio. Never emails. Creating a submission for an unapproved trainer is refused.
- Trainers can edit their own name, specialization and bio on the Account page. A name is required for new sign-ups.
- The submission form uses a trainer picker, and submission pages show names instead of IDs.

**Out of scope:** search, filters, ratings, photos, availability.

**Max retries:** 2.

**Done when:**
- API tests cover: only an admin can approve, unapproved and inactive trainers are neither listed nor selectable, no email in the trainer list.
- The integration tests pass with `VICO_TEST_DATABASE=acp_test_db`, including the migration.
- `npm test`, lint, `tsc` and Playwright pass, with a Playwright test that creates a submission through the picker.

## Phase 9 — Safe public sign-up

Must be done before the API is reachable from the internet.

**Scope**
- Rate limits on login, registration and upload requests, using the existing Redis. They return 429 with `Retry-After`, and the frontend shows a clear message.
- Client IPs are read from the proxy header only when the request comes from our own proxy.
- Emails are compared case-insensitively. A migration adds the unique index, and stops with a clear message if duplicates exist.
- Production mode: API docs off, and startup fails on example secrets or a localhost CORS origin.

**Out of scope:** CAPTCHA, two-factor login, social login.

**Max retries:** 2.

**Done when:** tests cover the limits, a spoofed proxy header, `A@x.com` against `a@x.com`, and the production startup checks. The backend and frontend suites pass.

## Phase 10a — Production deployment (code)

One server running Docker Compose. S3, SNS and CloudFront stay as verified in Phases 6–7.

**Scope**
- `backend/Dockerfile` and `frontend/Dockerfile`, non-root. A production Compose file with the API, frontend, worker, Postgres, Redis, RabbitMQ and a Caddy reverse proxy with automatic HTTPS. Only Caddy publishes ports.
- The site and API share one domain (`/api` goes to the backend). SSE must stream through the proxy.
- Migrations run once per deploy, before the API starts. Services restart after a reboot.
- A nightly Postgres backup to a private S3 location that expires after 30 days, and a tested restore command.
- `docs/deploy.md`: first deploy, update, rollback, restore.
- The IAM, CORS and bucket files in `docs/aws/` updated for the production domain and a separate production bucket.

**Out of scope:** Kubernetes, multiple servers, blue/green deploys, metrics dashboards, creating any cloud resource.

**Max retries:** 3.

**Done when:** the production stack starts locally from a clean checkout, `/health/ready` returns 200 through Caddy, an SSE event arrives through Caddy, only Caddy publishes ports, and a backup restores into an empty database (output pasted).

### 🛑 Checkpoint 10 — you (≈ 1 h)

1. Get a domain and a Linux server with Docker (start with 2 vCPU and 4 GB RAM; transcoding uses the most), and point the domain at it.
2. Create the production bucket, SNS topic, CloudFront distribution and IAM user, as in Checkpoints 6 and 7.
3. Put the production settings on the server. Use new secrets, not the local ones.
4. Follow `docs/deploy.md` for the first deploy, then subscribe the webhook URL to the SNS topic.

## Design phases D1–D3 (current priority)

Decided 2026-12-29: ViCo works end to end in local development, so the whole interface is designed and polished **before** going live. These phases take over the visual work that was in Phase 14. Checkpoint 10 (domain, server, AWS) is a human task and can be done meanwhile.

**Rules for D1–D3** (on top of the rules for every phase)
- Only `frontend/` changes, plus docs. No changes to `backend/`, `worker/`, API contracts or the database. Two approved exceptions (2026-12-29), each done as a separate change before D2: the role rename from `CLIENT`/`TRAINER` to `MEMBER`/`COACH`, and the verified coach badge (`is_verified`, set by an admin on `/admin`).
- `frontend/lib/` (API client, auth, hooks) stays as it is. In particular, `useMediaPlayback` and `useMediaUpload` keep their behaviour. A screen that seems to need a change there is reported, not worked around.
- The existing Vitest and Playwright tests are the safety net: labels, roles and button names they use stay the same. If a wording or navigation change makes a test edit necessary, change only that selector and list it in the notes. Never drop an assertion.
- Native `<select>`, `<input>` and `<video>` stay, restyled. No component library or animation library; Tailwind 4 and `lucide-react` are enough.
- The design stays category-neutral (decided 2026-12-29): badminton comes first, then gym, other sports, maybe yoga or cooking. No motif, icon or wording from one category in the shared interface. Separate designs per category come later.
- Wording follows `frontend/DESIGN.md`: members and coaches are equals, names rather than roles between people, never a raw role value.
- Colours, type, spacing and radii come from tokens in `app/globals.css`, never one-off values in a component.

### Phase D1 — Design direction and foundations

**Scope**
- `frontend/DESIGN.md` (about one page): audience, tone, palette, type scale, spacing, component rules, light and dark themes (decided 2026-12-29: both, following the system setting; the more striking one is the main theme for the landing page and screenshots).
- Two or three visual directions, each shown on the submission detail screen, at phone and desktop width.
- 🛑 **HUMAN CHECKPOINT:** I pick one direction. Nothing in the app is restyled before that.
- Tokens in `globals.css` (this also fixes the body font, which is Arial although Geist is loaded) and a few shared components in `frontend/components/`, only those used at least twice: button, field, status badge, card, message for empty/error states.
- App shell: navigation per role (no "Users" link for non-admins, no "Standalone upload"; the routes stay), signed-in state, phone layout.

**Max retries:** 2.

**Done when:** I've chosen the direction, `DESIGN.md` describes it, the shell uses it, and `npm test`, lint, `tsc`, `npm run build` and Playwright pass.

### Phase D2 — Core journey

**Scope**
- Submission detail as a review workspace: the video is the main element, with review and chat beside it on desktop and below it on a phone.
- Reviewing without typing seconds: the coach fills an annotation's time from the player's current position, and clicking an annotation's time seeks the video. Times read as `0:02.5`. The API still receives seconds.
- The timeline: a time ruler under the video with a marker per note, as chosen in D1. Markers sit on one row, and a label that would overlap the previous one moves down a row.
- Submission list: thumbnail-free cards or rows with clear status, and the new-submission form with a readable coach choice.
- Upload: clear drop/select area, progress and processing steps in plain language, camera recording from a phone through the native file input.
- Loading, empty and error states on each of these screens.

**Out of scope:** upload retry (Phase 12), thumbnails in lists (the API doesn't return them there), new endpoints.

**Max retries:** 2.

**Done when:** the suites above pass, new tests cover filling the time from the player and seeking from an annotation, and I've approved phone and desktop screenshots for member and coach.

### Phase D3 — Remaining screens and final polish

**Paused 2026-12-29 for the feed phase.** Done and approved: landing page, sign-in and sign-up (branch `feat/d3-remaining-screens`). Left: first steps, account, coach profile, admin board, not-found page, page titles and favicon, accessibility with axe, the consistency pass, the live journey, and `docs/phase-D3-notes.md`. For those notes: `ProfileAdmin.test.tsx` gained a `next/navigation` stub because sign-in now redirects to the submissions; no assertion changed.

**Scope**
- Public landing page saying what ViCo is, with sign-up for members and coaches. Signed-in users still land on their submissions.
- Sign-in and sign-up, account, coach profile, admin board, not-found page, page titles and favicon.
- First steps for new members and coaches, including a coach waiting for approval.
- Accessibility: keyboard use, labels, contrast, focus, reduced motion. An automated check (axe) in Playwright.
- One consistency pass over every screen against `DESIGN.md`.

**Max retries:** 2.

**Done when:** the suites pass, axe finds no serious issue on any screen at phone and desktop sizes, one real clip goes through the whole journey on the local stack, and I've approved the screens.

## Feed phase (current priority, before the rest of Phase D3)

Decided 2026-12-29. ViCo leans toward a social network: a member can post a clip without choosing a coach, and coaches pick what to give feedback on.

- The member chooses per clip: post it to the feed, or send it to one coach. Clips sent to a coach stay private, and so do all existing clips.
- Every signed-in user can watch the clips in the feed.
- One coach claims a feed clip and becomes its coach. Review, chat and timeline then work as they do now.
- Needs: a migration (submission and conversation without a coach), new visibility and playback rules, a feed endpoint, a guarded claim so two coaches can't both win, and an `ARCHITECTURE.md` update.
- **Part 1 is done:** everything above. The rules are in `docs/ARCHITECTURE.md` §6.4 "Feed".
- **Part 2, left:** because members see each other's clips, it also needs reporting, hiding and blocking before the public launch.
- Decided 2026-12-29: a clip stays public after a coach claims and reviews it, and its member can make it private (or public again) at any time. A coach can give back a clip they claimed and have not reviewed. Both are done.
- The chat is not public, and neither is the feedback unless the member shares it. Members can delete a submission from "My submissions".

### Profiles (design approved 2026-12-30, step 1 of 3 done)

Mockup: https://claude.ai/artifact/E2qq2N2VF6oRdtvZ11xhxH. The badminton colours it uses are already applied to the whole app.

- **Backend:** `GET /api/v1/people/{id}` for signed-in users: name, role, joined date, the member's level and goals or the coach's specialization, bio and badge, and the numbers. Never the email. Unknown, inactive and admin accounts return 404, and so do coaches waiting for approval, except to themselves. `GET /api/v1/feed` gains a filter for one person's clips: posted by a member, or reviewed by a coach.
- **Numbers:** left out until the first review. A coach can turn "reviews given" and "people helped" off (new column, on by default); the API then leaves them out, not only the page.
- **Own profile:** also lists the clips the member made private, marked as private. Clips sent straight to a coach stay under Submissions.
- **Editing:** members edit name, level and goals (columns exist); the coach form gains the numbers setting.
- **Links:** names in the feed and on submissions lead to `/people/[id]`. "Send a clip" opens the new submission form with that coach selected, and shows only for approved coaches.
- **Reporting:** a person or a clip, with a reason and optional details (new table, rate limited), and a list for administrators.
- **Not in this version:** blocking (still required before the public launch, see Part 2). Shared reviews, before and after pins and thanks were added on 2026-12-30 too. Comments, helpful votes, follows, sport tags and photos were added on 2026-12-30 (`docs/ARCHITECTURE.md` §6.4, "Social features"), so reporting must cover comments, photos and thanks too. Decided: the member chooses per clip whether a review is public and the coach is told before writing; everyone signed in can comment, with coaches' comments labelled.

**Order:** 1. profile page, numbers and links (done); 2. editing, with the switch for a coach's numbers; 3. reporting. Each comes with its migration and tests.

## Phase 10b — Live and private pilot (after Checkpoint 10 and Phase D3)

**Scope**
- Check the live site: HTTPS, health, upload, processing, playback, review, chat, live updates, and that services come back after a reboot.
- An external uptime check on `/health/ready` that alerts you.
- `docs/pilot.md`: how to invite people, reset a password by hand, and collect feedback.

**Max retries:** 2.

**Done when:** you've completed the whole journey on the live domain with one member and one coach account, from a phone and a computer. **M1 reached: start the pilot, and keep going with Phase 11 while it runs.**

## Phase 11 — Email: verification, password reset, "review ready"

**Scope**
- The notification worker from §8.2, consuming `notify.events` and sending through SMTP settings, so the provider can be changed. Local development uses a mail catcher. This replaces B5.
- Email verification. Unverified users can sign in but can't create submissions or upload. Existing accounts count as verified.
- Password reset with a single-use link that expires. The response never reveals whether an account exists, and a reset ends existing sessions.
- A "your review is ready" email to the member and a "new submission" email to the coach.
- Tokens are stored hashed and never logged.

**Out of scope:** marketing email, push notifications, per-event preferences.

**Max retries:** 3. **Human step:** choose the email provider and set up its DNS records (SPF, DKIM).

**Done when:** tests cover expired, reused and unknown tokens, and duplicate events don't send twice. All four emails arrive in the local mail catcher, and one arrives in a real inbox from production.

## Phase 12 — Upload recovery

A failed upload is a dead end today. This is B2.

**Scope**
- The owner can retry a FAILED or expired upload on the same submission, under a guarded transition. Late events from the old attempt are ignored.
- The upload form checks type, size and clip length first, and failure reasons are shown in plain language with a next step.
- Uploads that never became a submission's clip are cleaned up, which closes the inert `vico-orphan` rule gap.

**Max retries:** 3 (guarded state transitions).

**Done when:** integration tests cover retry, a late event from the first attempt, two retries at once, and quota after a retry. The live pipeline test passes, including fail → retry → READY.

## Phase 13 — User data and legal pages

Clips show identifiable people, so users must be able to remove them.

**Scope**
- Done early: members can delete a submission: rows, source clip and derived files. Still open: users can delete their account, and an admin can deactivate one.
- Storage deletion is retried until it succeeds, so a storage error never leaves clips behind silently.
- Users can download their own account data.
- Privacy policy and terms pages, linked at sign-up, with the acceptance recorded.

**Out of scope:** a cookie banner, unless non-essential cookies are added.

**Max retries:** 3. **Human step:** review the legal texts, or have a professional do it. The agent only writes a draft.

**Done when:** integration tests show that deletion removes every row and object, one user can't delete another's data, and a failed storage delete is retried. A deleted clip can no longer be played.

## Phase 14 — Product finish

Uses the pilot feedback. This phase changes the interface, not the architecture.

**Scope**
- The visual style, landing page, navigation, first steps and accessibility basics are done in Phases D1–D3.
- The screens added by Phases 11–13 (email verification, password reset, upload retry, deletion, legal pages) follow `frontend/DESIGN.md` and pass the same accessibility check.
- The blocking issues from the pilot.

**Out of scope:** a mobile app.

**Max retries:** 2.

**Done when:** Playwright covers the full member and coach journeys at phone and desktop sizes, an automated accessibility check finds no serious issues, and you've approved the screens. **M2 reached.**

## Phase 15 — Public launch

**Scope**
- A security review of the whole app, fixing everything serious.
- A small load test on production for the expected first users: API latency and queue time for uploads sent together.
- A backup restored from production, and the alerts tested.
- A support contact on the site, and a one-page incident guide.

**Max retries:** 2.

### 🛑 Checkpoint 15 — you

Someone who has never seen ViCo completes the whole journey without help. Then you decide to launch.

**Done when:** no serious security finding is open, the restore and alert tests pass (output pasted), and Checkpoint 15 is done. **M3 reached.**

---

## After launch (choose by user demand)

- **B1 — Chat pagination:** cursor pagination for `/conversations/{id}/messages` beyond 100 messages, plus "load older" in `ChatPanel`. Do this earlier if a pilot conversation gets close to 100 messages.
- **B4 — `submission_updated` SSE event:** reduces polling, as §9 suggests.
- **Payments:** decide after the pilot whether coaches or ViCo charge, and how.
- Coach search and ratings, voice or video feedback, a mobile app, more servers.

B2, B3 and B5 are now Phases 12, 8 and 11.

## Suggested `/goal` lines

More retries go to phases with live-stack timing (broker, worker, polling) or with unknowns from an external provider. Fewer go to phases with unit tests only. Each line uses the phase's **Max retries**.

Paste one line per run:

```
/goal Phase 1 of PLAN.md is done: its "Done when" commands pass with real output pasted, §17 is updated, and docs/phase-1-notes.md exists. Its Progress box in PLAN.md is ticked. Follow "Rules for every phase". Max 4 retries, then stop and report BLOCKED.
/goal Phase 2 of PLAN.md is done: its "Done when" commands pass with real output pasted, §17 is updated, and docs/phase-2-notes.md exists. Its Progress box in PLAN.md is ticked. Follow "Rules for every phase". Max 3 retries, then stop and report BLOCKED.
/goal Phase 3 of PLAN.md is done: its "Done when" commands pass with real output pasted, §17 is updated, and docs/phase-3-notes.md exists. Its Progress box in PLAN.md is ticked. Follow "Rules for every phase". Max 3 retries, then stop and report BLOCKED.
/goal Phase 4 of PLAN.md is done: its "Done when" commands pass with real output pasted, §17 is updated, and docs/phase-4-notes.md exists. Its Progress box in PLAN.md is ticked. Follow "Rules for every phase". Max 4 retries, then stop and report BLOCKED.
/goal Phase 5 of PLAN.md is done: its "Done when" commands pass with real output pasted, §17 is updated, and docs/phase-5-notes.md exists. Its Progress box in PLAN.md is ticked. Follow "Rules for every phase". Max 2 retries, then stop and report BLOCKED.
/goal Phase 6a of PLAN.md is done: its "Done when" commands pass with real output pasted, and Checkpoint 6 is written to docs/phase-6-notes.md and printed. Then STOP and wait for me. Create no AWS resources. Its Progress box in PLAN.md is ticked. Follow "Rules for every phase". Max 4 retries, then stop and report BLOCKED.
```
🛑 Do Checkpoint 6 in the AWS console. Run the next line only when it's done:
```
/goal I confirm Checkpoint 6 is done. Phase 6b of PLAN.md is done: the read-only AWS checks pass, its "Done when" checks pass with real output pasted, §17 is updated, .env is back on MinIO, and docs/phase-6-notes.md is updated. If a checkpoint item is missing, stop and list it. Its Progress box in PLAN.md is ticked. Follow "Rules for every phase". Max 2 retries, then stop and report BLOCKED.
/goal Phase 7a of PLAN.md is done: its "Done when" commands pass with real output pasted, and Checkpoint 7 is written to docs/phase-7-notes.md and printed. Then STOP and wait for me. Create no AWS resources. Its Progress box in PLAN.md is ticked. Follow "Rules for every phase". Max 3 retries, then stop and report BLOCKED.
```
🛑 Do Checkpoint 7 in the AWS console. Run the next line only when it's done:
```
/goal I confirm Checkpoint 7 is done. Phase 7b of PLAN.md is done: the read-only AWS checks pass, its "Done when" checks pass with real output pasted, I have confirmed browser playback, §17 is updated, .env is back on MinIO, and docs/phase-7-notes.md is updated. If a checkpoint item is missing, stop and list it. Its Progress box in PLAN.md is ticked. Follow "Rules for every phase". Max 2 retries, then stop and report BLOCKED.
```

**Phases 8–15** use one line. Fill in the phase number and its **Max retries**:
```
/goal Phase <N> of PLAN.md is done: its "Done when" checks pass with real output pasted, §17 is updated, and docs/phase-<N>-notes.md exists. If the phase has a checkpoint or human step, its checklist is written and printed, then STOP and wait for me. Its Progress box in PLAN.md is ticked. Follow "Rules for every phase". Max <R> retries, then stop and report BLOCKED.
```
For 10b, start the line with "I confirm Checkpoint 10 is done."

Review each phase (`git diff` plus the notes file), commit it, then start the next.
