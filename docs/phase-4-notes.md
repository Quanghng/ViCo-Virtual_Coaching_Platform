# Phase 4 — Health checks and stuck-job recovery (2026-12-10)

## What changed
- `backend/app/main.py`: `/health` unchanged (liveness). New `/health/ready` probes Postgres
  (own engine connection), Redis (`PING`) and RabbitMQ (robust connection's `connected` event),
  2 s timeout each, concurrently. 200 `{"status":"ok"}` or 503 `{"status":"unavailable"}`; the
  failing check is logged, never returned. Public, like `/health` (added to the route-sweep allowlist).
- `media_service.fail_stuck` + `consumers/stuck_sweeper.py`: every `MEDIA_STUCK_SWEEP_INTERVAL_SECONDS`
  (60) a lifespan task fails assets idle in UPLOADED past `MEDIA_STUCK_UPLOADED_AFTER_SECONDS` (6 h)
  or TRANSCODING past `MEDIA_STUCK_TRANSCODING_AFTER_SECONDS` (45 min) with reason
  `PROCESSING_TIMEOUT` (migration `b3d7e9f1a2c4`). One guarded UPDATE per asset rechecks status and age,
  syncs the submission, writes the SYSTEM chat entry, then publishes `media_updated`/`message_created`.
- Worker touches `/tmp/worker.alive` every 10 s while connected; compose healthcheck fails past 30 s.

## Verified (Attempt 1/4 failed on the route-sweep allowlist; Attempt 2/4 green)
- Backend `pytest -q` with `VICO_TEST_DATABASE=acp_test_db`: 111 passed, 6 skipped (opt-in e2e/storage).
  `ruff check .` clean. Worker: 12 passed.
- Live: `/health/ready` 200 → `docker stop acp_redis` → 503 `{"status":"unavailable"}` (0.54 s), `/health`
  still 200 → `docker start acp_redis` → 200.
- Worker: `(healthy)` after rebuild, `(unhealthy)` with RabbitMQ stopped 90 s, `(healthy)` after restart.

## Race with a late `media.transcoded`
- Sweep first: asset is FAILED, `mark_ready`'s guard (UPLOADED/TRANSCODING) makes the event a no-op.
- Event first: asset is READY, the sweep's per-row guard skips it. Both orders are in the integration test.
- TRANSCODING limit 45 min vs worst case ≈ 3 × (60 s probe + 300 s FFmpeg + 60 s thumb) + backoff ≈ 21 min;
  retries don't refresh `updated_at`. UPLOADED gets 6 h because it includes RabbitMQ queue wait.

## Still open
- A backlog over 6 h still fails queued assets, and the failure is final until B2 (upload retry) exists.
- Plain compose doesn't restart an unhealthy container; the healthcheck only reports.
