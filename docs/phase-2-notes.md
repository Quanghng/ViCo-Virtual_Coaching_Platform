# Phase 2 — Dead-letter handling (2026-12-10)

## What changed
- `worker/app/main.py`: malformed `media.uploaded` is now rejected with `requeue=False`, and so are
  permanent errors, unexpected errors and exhausted transient retries. Before this change they were acked and the
  DLQ stayed empty, which contradicted ARCHITECTURE §4.2 step 14. Every failure path still publishes
  `media.failed` first (on a publisher-confirmed channel), so the asset is marked FAILED by
  the API whether or not anyone looks at the DLQ.
- `backend/app/consumers/media_status.py`: malformed status events are rejected into the DLX
  instead of being acked and dropped. Unhandled apply errors were already rejected.
- Tests: `worker/tests/test_main.py` (malformed, permanent with ordering, unexpected, transient
  backoff 2 s/4 s without dead-lettering, retries exhausted); `backend/tests/unit/test_media_status_consumer.py`
  (poison JSON and schema-invalid events, unhandled apply error); live
  `test_garbage_events_land_in_dead_letter_queue` in `backend/tests/e2e/test_media_pipeline.py`,
  which checks `x-death` queue + DLX routing key for both consumers and acks only its own messages.
- ARCHITECTURE §7: dead-letter table and runbook (rabbitmqadmin inspect, shovel "Move messages", purge).

## Verified
- worker: 12 passed. backend `pytest -q` with `VICO_TEST_DATABASE=acp_test_db`: 105 passed, 4 skipped
  (3 opt-in e2e, 1 storage). `ruff check .` clean in backend.
- `VICO_TEST_E2E=1 pytest tests/e2e`: 3 passed on attempt 2/3. Attempt 1 failed with a test bug: the backend
  Settings has no `MEDIA_TRANSCODE_QUEUE`.

## Still open
- `test_non_video_upload_fails` now leaves one dead-lettered `media.uploaded` in `dlx.media.q`
  per run (its asset is deleted). Purge with the runbook command when it gets noisy.
- Replaying a dead-lettered `media.uploaded` can't revive a FAILED asset (terminal by design).
- `worker` ruff has 2 import-order findings that were there before this phase.
- The live test does not cover a transient storage failure (that would need MinIO fault injection).
