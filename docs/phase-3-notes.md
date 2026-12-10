# Phase 3 — Worker scaling and idempotency (2026-12-10)

## What changed
- No app or worker code changed. The worker already writes to deterministic keys
  (`derived/{owner}/{asset}/hls/seg_NNN.ts`, `index.m3u8`, `thumb.jpg`), and running
  FFmpeg twice on the fixture in the worker container gave byte-identical segments and
  playlists (same md5), so there was nothing to fix.
- `backend/tests/e2e/test_media_pipeline.py`, two live cases:
  - `test_concurrent_uploads_spread_across_workers`: 3 simultaneous uploads all reach
    READY, and `docker compose logs worker` shows more than one container took them.
  - `test_duplicate_delivery_keeps_asset_ready`: after READY, publishes the same
    `media.uploaded` (same body and message id) twice. It polls with single GETs, so a
    brief regression would fail it, checks the asset stays READY until all 3 runs log
    "ready", then checks the `derived/` key set and ETags are unchanged and playback works.
- ARCHITECTURE §17: "Validate worker scaling" ticked, Current Status and Next Step updated.

## Verified
- Attempt 1/3, `docker compose up -d --scale worker=3` + uvicorn:
  `VICO_TEST_E2E=1 pytest tests/e2e -q`: 5 passed. Scaling jobs ran on worker-1, -2 and -3.
  The duplicates ran on worker-1 and worker-3 at the same time (15:05:34), so two
  workers wrote the same keys concurrently.
- worker: 12 passed. Backend `pytest -q` (`VICO_TEST_DATABASE=acp_test_db`): 105 passed,
  6 skipped (5 opt-in e2e, 1 storage). `ruff check .` clean.

## Still open
- A duplicate still costs a full transcode, and it publishes `media.processing` for a READY
  asset. The API guard ignores that, but there's no "already done" short-circuit in the worker.
- Byte-identical output depends on one FFmpeg/x264 build. During a rolling worker upgrade,
  concurrent duplicates could mix segments from two encoder versions. Each segment is still
  a valid standalone HLS segment, but the bytes could differ.
- The worker-spread check reads `docker compose logs`, so the test needs the docker CLI.
