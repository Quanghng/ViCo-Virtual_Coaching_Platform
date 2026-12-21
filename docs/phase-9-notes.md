# Phase 9 — Safe public sign-up

## Changed
- Rate limits (`app/core/rate_limit.py`): one Lua script counts and sets the expiry, so a counter cannot outlive its
  window. Fixed windows. Login: 30 per IP and 70 per email per 15 min. Sign-up: 20 per IP per hour. Uploads: 30 per user per hour.
- The email limit is above twice the IP limit, so one IP cannot lock someone out. Several IPs together still can, for up to
  15 min; that is the price of stopping distributed guessing. IPv6 clients are counted per /64. Emails are hashed in Redis.
- **Redis down: requests are allowed** and a warning is logged. Closed would turn a Redis outage into a sign-in outage.
  Passwords and the PostgreSQL upload quota still protect accounts and storage, and `/health/ready` reports 503.
- `TRUSTED_PROXY_IPS`: only these addresses may set the client IP through `X-Forwarded-For`.
- Migration `d2f6a1c9e3b7`: unique index on `lower(email)`; it stops, changing nothing, if duplicates exist.
  Concurrent sign-ups with one email now get 409 instead of 500.
- `APP_ENV=production`: no `/docs`, `/redoc` or `/openapi.json`. Startup (and Alembic) refuses empty or example secrets,
  localhost or `*` CORS origins, and a missing or catch-all `TRUSTED_PROXY_IPS`.
- Frontend: "Too many attempts. Try again in N minutes." for sign-in, sign-up and uploads. The realtime 429 does not
  conflict: it reaches only `EventSource`, which hides the status and reconnects with backoff.
- The e2e fixture clears `ratelimit:*` keys, so repeated runs pass on the production defaults.

## Verified (2026-12-22, no retries used)
- Backend with `VICO_TEST_DATABASE=acp_test_db`: 187 passed, 6 skipped (opt-in live tests). `ruff` and `alembic check` clean.
- Frontend: `npm test` 67 passed, lint and `tsc` clean, Playwright 6 passed.
- Live on `acp_test_db`: e2e 4 passed, twice in a row; `test_concurrent_uploads_spread_across_workers` not run (needs 3 workers).
  Wrong logins got 429 with `Retry-After` after 30; with Redis stopped, login still answered in 16 ms.
- `acp_db`: migration applied, users and row counts unchanged.

## Open (Phase 10a)
- Give the proxy a fixed address or subnet for `TRUSTED_PROXY_IPS`, and run uvicorn with `--no-proxy-headers`: by default
  uvicorn itself also believes this header from 127.0.0.1.
- The local `.env` uses example secrets, so production needs its own values.
