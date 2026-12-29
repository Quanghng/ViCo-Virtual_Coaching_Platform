"""Case-insensitive emails on PostgreSQL, and the rate-limit script on the real Redis."""

import asyncio
import subprocess
import uuid

import pytest
import redis.asyncio as redis
from sqlalchemy import delete, func, select, text

from app.api.deps import get_redis
from app.core.config import settings
from app.core.rate_limit import hit
from app.models import User
from tests.integration.test_submissions import (  # noqa: F401
    anyio_backend,
    database_url,
    run_alembic,
    submission_api,
)

pytestmark = pytest.mark.anyio

PASSWORD = "test-password"


def register(client, email):
    return client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": PASSWORD, "full_name": "A"},
    )


def login(client, email):
    return client.post("/api/v1/auth/login", data={"username": email, "password": PASSWORD})


async def test_emails_ignore_case(submission_api):  # noqa: F811
    client, *_ = submission_api
    created = await register(client, "A@x.com")
    assert created.status_code == 201
    assert created.json()["email"] == "A@x.com"
    assert (await register(client, "a@x.com")).status_code == 409
    for email in ("A@x.com", "a@x.com", "a@X.COM"):
        assert (await login(client, email)).status_code == 200


async def test_concurrent_sign_ups_create_one_account(submission_api):  # noqa: F811
    client, sessions, *_ = submission_api
    responses = await asyncio.gather(
        *(register(client, email) for email in ("B@x.com", "b@x.com", "B@X.com"))
    )
    assert sorted(r.status_code for r in responses) == [201, 409, 409]
    async with sessions() as db:
        query = select(func.count()).select_from(User).where(func.lower(User.email) == "b@x.com")
        assert await db.scalar(query) == 1


async def test_migration_stops_on_duplicates(submission_api, database_url, capfd):  # noqa: F811
    _, sessions, *_ = submission_api
    database = database_url.database
    run_alembic(database, "downgrade", "c5a8d2f4b6e1")
    try:
        async with sessions.begin() as db:
            # Raw SQL: the models describe the head schema, not this older one.
            await db.execute(
                text(
                    "INSERT INTO users (id, email, hashed_password, role, is_active) "
                    "VALUES (gen_random_uuid(), :email, 'x', 'CLIENT', true)"
                ),
                [{"email": email} for email in ("Dup@x.com", "dup@x.com")],
            )
        with pytest.raises(subprocess.CalledProcessError):
            run_alembic(database, "upgrade", "head")
        error = capfd.readouterr().err
        assert "1 email(s) belong to several accounts that differ only by case" in error
        assert "Dup@x.com" not in error
        async with sessions() as db:
            assert await db.scalar(
                select(func.count()).select_from(User).where(func.lower(User.email) == "dup@x.com")
            ) == 2
    finally:
        async with sessions.begin() as db:
            await db.execute(delete(User).where(User.email == "Dup@x.com"))
        run_alembic(database, "upgrade", "head")


@pytest.fixture
async def real_redis(submission_api):  # noqa: F811
    # Depends on submission_api only for its opt-in: these tests need the compose stack.
    client = redis.from_url(settings.REDIS_URL, decode_responses=True)
    yield client
    await client.aclose()


async def test_counter_is_atomic_and_expires(real_redis):
    key = f"test:{uuid.uuid4()}"
    waits = await asyncio.gather(*(hit(real_redis, key, 5, 2) for _ in range(20)))
    assert waits.count(None) == 5
    assert all(1 <= wait <= 2 for wait in waits if wait is not None)
    assert 0 < await real_redis.pttl(f"ratelimit:{key}") <= 2000
    await asyncio.sleep(2.1)
    assert not await real_redis.exists(f"ratelimit:{key}")
    assert await hit(real_redis, key, 5, 1) is None


async def test_counter_without_expiry_gets_one(real_redis):
    key = f"test:{uuid.uuid4()}"
    await real_redis.set(f"ratelimit:{key}", 100)
    assert 1 <= await hit(real_redis, key, 5, 2) <= 2


async def test_login_limit_on_real_redis(submission_api, real_redis, monkeypatch):  # noqa: F811
    client, *_ = submission_api
    client._transport.app.dependency_overrides[get_redis] = lambda: real_redis
    client._transport.client = (f"test-{uuid.uuid4()}", 1)
    monkeypatch.setattr(settings, "RATE_LIMIT_LOGIN_PER_IP", 2)
    statuses = [(await login(client, f"{uuid.uuid4()}@x.com")).status_code for _ in range(3)]
    assert statuses == [401, 401, 429]


async def test_unreachable_redis_fails_open():
    dead = redis.from_url("redis://127.0.0.1:1/0")
    assert await hit(dead, "test", 1, 60) is None
    await dead.aclose()
