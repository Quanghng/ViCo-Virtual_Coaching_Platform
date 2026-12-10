# Phase 1 — Automated end-to-end pipeline test

## What changed
- `backend/tests/e2e/test_media_pipeline.py`: opt-in (`VICO_TEST_E2E=1`, else skipped) live test against the compose stack and a running API (`VICO_E2E_API_URL`, default `http://localhost:8000`).
  - Happy path: register client + trainer, create a submission, `request-upload`, PUT the fixture to the presigned URL, poll `GET /submissions/{id}` until submission and asset are both READY (60 s), call `/play` as client and trainer, then fetch the signed playlist (`#EXTM3U`), one segment through the API's 307 redirect, and the thumbnail (JPEG magic bytes).
  - Negative: upload text bytes declared as `video/mp4` and expect submission and asset to reach FAILED.
  - Fixture teardown deletes the test's `media/{owner}/` and `derived/{owner}/` objects and its assets, submissions, conversations (messages cascade) and users, even when the test fails.
  - On timeout, it fails with the last (submission, asset) status and a hint to check the worker and the webhook endpoint.
- `backend/tests/e2e/fixtures/tiny.mp4`: 2172 bytes, 1 s 64x64 testsrc made with FFmpeg inside the worker container. The backend gets no FFmpeg.
- `backend/tests/README.md` documents the opt-in. ARCHITECTURE §17 is updated: Next Step, Current Status, and the Iteration 2/3 notes on automated coverage.
- No app code changed, because the test found no bugs.

## Verification (2026-12-10, `docker compose up -d` + `uvicorn app.main:app`)
```
> $env:VICO_TEST_E2E='1'; .venv\Scripts\python.exe -m pytest tests/e2e -q
..                                                                       [100%]
2 passed in 25.62s

> $env:VICO_TEST_DATABASE='acp_test_db'; .venv\Scripts\python.exe -m pytest -q -rs   (VICO_TEST_E2E unset)
SKIPPED [1] tests\e2e\test_media_pipeline.py:153: Set VICO_TEST_E2E=1 to run against the live compose stack and API
SKIPPED [1] tests\e2e\test_media_pipeline.py:184: Set VICO_TEST_E2E=1 to run against the live compose stack and API
104 passed, 3 skipped, 1 warning in 28.44s

(ruff check .: All checks passed!)
```
After the e2e run, the dev DB and bucket held no rows or objects from it. One older user, `e2e-1401808384@example.com` (2026-08-25), comes from earlier manual testing and was left alone.

## Still open
- It uses the dev DB and bucket (not isolated ones), and its cleanup listing goes through the private `S3StorageClient._client`.
- It doesn't cover SSE events, retries or the DLQ (Phase 2), or concurrency (Phase 3). CI wiring is out of scope.
