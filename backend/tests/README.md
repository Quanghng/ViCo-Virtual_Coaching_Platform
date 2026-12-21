# Backend Tests

Run from `backend/` using the backend virtual environment. Install `pytest` and
`ruff` alongside `requirements.txt` if they are not already available.

```powershell
python -m pytest tests -q
ruff check .
```

## Submission PostgreSQL Tests

The submission integration tests use real PostgreSQL, JWT authentication, and
the application routers/services. Storage signing is mocked; RabbitMQ, Redis,
FFmpeg, and browser uploads are not exercised.

Create a disposable database using the same PostgreSQL credentials configured
for the backend. Its name must start with `acp_test_` and must differ from
`POSTGRES_DB`. Never point these tests at development or production data.

```powershell
$env:VICO_TEST_DATABASE = "acp_test_submissions"
python -m pytest tests/integration/test_submissions.py -q
```

The tests apply migrations, downgrade to `c7e91d4b02af`, upgrade again, and clear
application tables in that test database before every case. They skip when
`VICO_TEST_DATABASE` is unset. Connection settings otherwise come from the normal
backend environment; override `POSTGRES_HOST`/`POSTGRES_PORT` for the test process
if Docker is reachable through a different endpoint. When running inside the
Compose network, use host `postgres` and port `5432`.

`tests/integration/test_safe_signup.py` uses the same database, plus the configured Redis
for the rate-limit counters (random `ratelimit:test:*` keys that expire in seconds).

`tests/integration/test_storage_privacy.py` runs against the configured object
storage (local MinIO from Compose) and skips unless `VICO_TEST_STORAGE=1`. It checks
that anonymous read/list/write is refused and that signed GET URLs work and expire.

`tests/e2e/test_media_pipeline.py` drives the whole upload → webhook → worker →
playback pipeline and skips unless `VICO_TEST_E2E=1`. It needs `docker compose up -d`
and the API running (`VICO_E2E_API_URL`, default `http://localhost:8000`). It uses the
dev database and bucket and deletes the users, rows and objects it creates. It also clears
the `ratelimit:*` counters in Redis, so repeated runs do not hit the sign-up limits.
`fixtures/tiny.mp4` (2 KB) was generated with FFmpeg inside the worker container.

Drop the disposable database after verification. Development schema upgrades are
separate from the test migration checks.