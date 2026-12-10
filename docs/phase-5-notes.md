# Phase 5 — Logging and metrics (2026-12-10)

## What changed
- `backend/app/core/logging.py` and `worker/app/logging_config.py` (mirrored, stdlib only): JSON formatter,
  one object per line: `ts, level, logger, message[, request_id | asset_id][, exc]`.
- Backend: pure-ASGI `RequestIdMiddleware` (honours/echoes `X-Request-ID`), `configure_logging(LOG_LEVEL)`
  at import in `main.py` (uvicorn loggers routed through it). New `LOG_LEVEL` setting + `.env.example`.
- Worker: `asset_id_var` set per message; `configure_logging` replaces `basicConfig`. The "ready" line now
  has `transcode_seconds` (wall time; it previously logged only media duration).
- Leak fixes: the webhook no longer logs storage keys. The formatter also scrubs signed URLs, bearer/JWT
  tokens and `media|derived/<uuid>/…` keys from messages and tracebacks (botocore errors embed URLs).
- Not a guarantee for other code paths: `media_status.py`/`stuck_sweeper.py` log asset IDs only (checked by grep).

## Verified
- Backend 115 passed, 6 skipped (opt-in); ruff clean. Worker 13 passed. `docker compose logs worker` shows JSON.

## Metrics: no exporter dependency, so none added. Alert on these log fields
- Failed assets: `logger=app.consumers.stuck_sweeper` WARNING "Marked stuck asset … FAILED"; worker `level=ERROR`
  "exhausted retries" or WARNING "Rejecting asset".
- DLQ depth: `docker exec acp_rabbitmq rabbitmqctl list_queues name messages` → `dlx.media.q` > 0.
- Transcode time: worker "ready: transcode_seconds=N" (alert on p95 or N > 300).

## Still open
- Uvicorn access logs print request paths (ids only); the formatter scrubs the SSE `?ticket=` value. Turning access logs
  off in production is still reasonable.
