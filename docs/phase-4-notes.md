# Phase 4 — Health checks and stuck-job recovery (2026-12-10)

## What changed
- `backend/app/main.py`: `/health` unchanged (liveness). New `/health/ready` probes Postgres
  (own engine connection), Redis (`PING`) and RabbitMQ (robust connection's `connected` event),
  2 s timeout each, concurrently. 200 `{"status":"ok"}` or 503 `{"status":"unavailable"}`; the
  failing check is logged, never returned. Public, like `/health` (added to the route-sweep allowlist).
- `media_service.fail_stuck` + `consumers/stuck_sweeper.py`: every `MEDIA_STUCK_SWEEP_INTERVAL_SECONDS`
  (60) a lifespan task fails UPLOADED/TRANSCODING assets whose `updated_at` is older than
  `MEDIA_STUCK_AFTER_SECONDS` (3600). One guarded UPDATE per asset rechecks status and age in SQL,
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
- Threshold 1 h vs worst case ≈ 3 attempts × (60 s probe + 300 s FFmpeg + 60 s thumbnail) + backoff ≈ 21 min.
  The clock is `updated_at`, which the worker's retries don't refresh, so the full run must fit.

## Still open
- Reuses `TRANSCODE_FAILED` with detail "Processing timed out" (a new enum value needs a migration and a UI label).
- Queue wait counts toward the threshold: a backlog over 1 h fails assets still queued (raise the setting).
- Plain compose doesn't restart an unhealthy container; the healthcheck only reports.
