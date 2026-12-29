"""Rate limits over HTTP, client IPs behind a proxy, and production startup (no live services)."""

import json
import os
import subprocess
import sys
import uuid
from pathlib import Path
from unittest.mock import AsyncMock

import pytest
import redis.asyncio as redis
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, get_redis, get_storage
from app.api.v1.routers import auth, media
from app.core.config import Settings, settings
from app.core.rate_limit import ip_key
from app.db.session import get_db
from app.models.user import User, UserRole

BACKEND = Path(__file__).resolve().parents[2]


@pytest.fixture
def api(fake_redis):
    db = AsyncMock(spec=AsyncSession)
    db.scalar.return_value = None  # no such user: login answers 401

    async def override_db():
        yield db

    app = FastAPI()
    app.include_router(auth.router)
    app.include_router(media.router)
    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_redis] = lambda: fake_redis
    app.dependency_overrides[get_storage] = lambda: AsyncMock()
    yield app, db, fake_redis


def login(client, email="a@example.com"):
    return client.post("/auth/login", data={"username": email, "password": "wrong-password"})


def assert_limited(response, window):
    assert response.status_code == 429
    assert response.headers["retry-after"] == str(window)


def test_login_limit_per_ip(api, monkeypatch):
    app, db, _ = api
    monkeypatch.setattr(settings, "RATE_LIMIT_LOGIN_PER_IP", 2)
    client = TestClient(app)
    assert [login(client, f"u{i}@example.com").status_code for i in range(2)] == [401, 401]
    db.scalar.reset_mock()
    assert_limited(login(client, "u3@example.com"), 900)
    db.scalar.assert_not_awaited()  # refused before any lookup or bcrypt work
    assert login(TestClient(app, client=("203.0.113.9", 1))).status_code == 401


def test_login_limit_per_email_spans_ips_and_case(api, monkeypatch):
    app, _, fake = api
    monkeypatch.setattr(settings, "RATE_LIMIT_LOGIN_PER_EMAIL", 2)
    for i, email in enumerate(("a@example.com", "A@Example.com")):
        assert login(TestClient(app, client=(f"203.0.113.{i}", 1)), email).status_code == 401
    other_ip = TestClient(app, client=("203.0.113.9", 1))
    assert_limited(login(other_ip), 900)
    assert login(other_ip, "b@example.com").status_code == 401
    assert "example.com" not in str(fake.counts)


def test_one_ip_cannot_lock_an_account(api):
    app, *_ = api
    attacker = TestClient(app, client=("203.0.113.1", 1))
    # Two IP windows can overlap one email window.
    for _ in range(2):
        while login(attacker, "victim@example.com").status_code != 429:
            pass
        api[2].counts.pop("ratelimit:login-ip:203.0.113.1")
    owner = TestClient(app, client=("203.0.113.2", 1))
    assert login(owner, "victim@example.com").status_code == 401


def test_register_limit(api, monkeypatch):
    app, db, _ = api
    db.scalar.return_value = User()  # "already registered" also counts: it reveals emails
    monkeypatch.setattr(settings, "RATE_LIMIT_REGISTER_PER_IP", 2)
    body = {"email": "a@example.com", "password": "test-password", "full_name": "A"}
    client = TestClient(app)
    assert client.post("/auth/register", json={**body, "password": "x"}).status_code == 422
    assert [client.post("/auth/register", json=body).status_code for _ in range(2)] == [409, 409]
    assert_limited(client.post("/auth/register", json=body), 3600)


def test_upload_limit_is_per_user(api, monkeypatch):
    app, *_ = api
    monkeypatch.setattr(settings, "RATE_LIMIT_UPLOADS_PER_USER", 1)
    client = TestClient(app)
    body = {"filename": "x.txt", "mime_type": "text/plain", "size_bytes": 1}

    def request_as(user):
        app.dependency_overrides[get_current_user] = lambda: user
        return client.post("/media/request-upload", json=body)

    first, second = (User(id=uuid.uuid4(), role=UserRole.MEMBER, is_active=True) for _ in range(2))
    assert request_as(first).status_code == 415
    assert_limited(request_as(first), 3600)
    assert request_as(second).status_code == 415


@pytest.mark.parametrize("error", [redis.ConnectionError("secret-host"), TimeoutError()])
def test_redis_outage_does_not_block_sign_in(api, monkeypatch, caplog, error):
    app, _, fake = api
    monkeypatch.setattr(settings, "RATE_LIMIT_LOGIN_PER_IP", 1)
    monkeypatch.setattr(fake, "eval", AsyncMock(side_effect=error))
    client = TestClient(app)
    assert [login(client).status_code for _ in range(3)] == [401] * 3
    assert "Rate limit not enforced" in caplog.text and "secret-host" not in caplog.text


@pytest.mark.parametrize(
    ("host", "key"),
    [
        ("203.0.113.7", "203.0.113.7"),
        ("::ffff:203.0.113.7", "203.0.113.7"),
        ("2001:db8:1:2:3:4:5:6", "2001:db8:1:2::/64"),
        ("2001:db8:1:2::9", "2001:db8:1:2::/64"),
        ("testclient", "testclient"),
        (None, "unknown"),
    ],
)
def test_ip_key(host, key):
    assert ip_key(host) == key


PRODUCTION = {
    "APP_ENV": "production",
    "JWT_SECRET_KEY": "j" * 48,
    "STORAGE_WEBHOOK_TOKEN": "w" * 48,
    "POSTGRES_PASSWORD": "real-postgres-value",
    "REDIS_PASSWORD": "real-redis-value",
    "RABBITMQ_DEFAULT_PASS": "real-rabbit-value",
    "S3_SECRET_ACCESS_KEY": "real-s3-value",
    "CORS_ORIGINS": '["https://vico.example"]',
    "TRUSTED_PROXY_IPS": "172.30.0.0/24",
}

# Runs in its own process because app.main reads the settings once, on import.
_PROBE = """
import json
from unittest.mock import AsyncMock
from fastapi.testclient import TestClient
from app.api.deps import get_redis
from app.db.session import get_db
from app.main import app
from tests.conftest import FakeRedis

fake, db = FakeRedis(), AsyncMock()
db.scalar.return_value = None
app.dependency_overrides[get_redis] = lambda: fake
app.dependency_overrides[get_db] = lambda: db

def seen_ip(peer, forwarded):
    fake.counts.clear()
    TestClient(app, client=(peer, 1)).post("/api/v1/auth/login",
        data={"username": "a@x.com", "password": "p"}, headers={"X-Forwarded-For": forwarded})
    return next(k for k in fake.counts if "login-ip" in k).split(":", 2)[2]

client = TestClient(app)
print(json.dumps({
    "docs": [client.get(p).status_code for p in ("/docs", "/redoc", "/openapi.json")],
    "health": client.get("/health").status_code,
    "stranger": seen_ip("198.51.100.1", "203.0.113.5"),
    "proxy": seen_ip("172.30.0.2", "203.0.113.5"),
    "proxy_spoofed": seen_ip("172.30.0.2", "1.2.3.4, 203.0.113.5"),
    "exposed": client.get("/health", headers={"Origin": json.loads(__import__("os").environ["CORS_ORIGINS"])[0]})
        .headers.get("access-control-expose-headers"),
}))
"""


def run_python(code, **env):
    return subprocess.run(
        [sys.executable, "-c", code],
        cwd=BACKEND,
        env={**os.environ, **PRODUCTION, **env},
        capture_output=True,
        text=True,
        check=False,
    )


def test_production_app_hides_docs_and_ignores_spoofed_proxy_headers():
    result = run_python(_PROBE)
    assert result.returncode == 0, result.stderr
    assert json.loads(result.stdout.splitlines()[-1]) == {
        "docs": [404, 404, 404],
        "health": 200,
        "stranger": "198.51.100.1",  # not our proxy: its header is ignored
        "proxy": "203.0.113.5",
        "proxy_spoofed": "203.0.113.5",  # the client's own prefix is ignored
        "exposed": "Retry-After",
    }


def test_development_app_keeps_docs():
    result = run_python(_PROBE, APP_ENV="development", TRUSTED_PROXY_IPS="")
    assert result.returncode == 0, result.stderr
    seen = json.loads(result.stdout.splitlines()[-1])
    assert seen["docs"] == [200, 200, 200]
    assert seen["proxy"] == "172.30.0.2"  # nothing is trusted by default


@pytest.mark.parametrize(
    ("name", "value"),
    [
        ("JWT_SECRET_KEY", "dev-insecure-change-me-please-use-a-32byte-min-secret"),  # README
        ("POSTGRES_PASSWORD", "acp_password"),
        ("POSTGRES_PASSWORD", ""),
        ("REDIS_PASSWORD", "acp_redis_password"),
        ("RABBITMQ_DEFAULT_PASS", "acp_rabbit_password"),
        ("S3_SECRET_ACCESS_KEY", "acp_minio_password"),
        ("CORS_ORIGINS", '["https://vico.example", "http://localhost:3000"]'),
        ("CORS_ORIGINS", '["http://127.0.0.1:3000"]'),
        ("CORS_ORIGINS", '["*"]'),
        ("TRUSTED_PROXY_IPS", ""),
        ("TRUSTED_PROXY_IPS", "*"),
        ("TRUSTED_PROXY_IPS", "0.0.0.0/0"),
        ("TRUSTED_PROXY_IPS", "caddy"),
    ],
)
def test_production_refuses_unsafe_settings(monkeypatch, name, value):
    for key, good in PRODUCTION.items():
        monkeypatch.setenv(key, good)
    Settings(_env_file=None)
    monkeypatch.setenv(name, value)
    with pytest.raises(ValidationError, match=name) as error:
        Settings(_env_file=None)
    assert "real-" not in str(error.value) and "jjj" not in str(error.value)
    monkeypatch.setenv("APP_ENV", "development")
    Settings(_env_file=None)


def test_production_refuses_missing_secrets_and_unknown_modes(monkeypatch):
    for key, good in PRODUCTION.items():
        monkeypatch.setenv(key, good)
    monkeypatch.delenv("REDIS_PASSWORD")
    with pytest.raises(ValidationError, match="REDIS_PASSWORD"):
        Settings(_env_file=None)
    monkeypatch.setenv("APP_ENV", "prod")
    with pytest.raises(ValidationError, match="APP_ENV"):
        Settings(_env_file=None)


def test_app_does_not_start_with_example_secrets():
    result = run_python("import app.main", POSTGRES_PASSWORD="acp_password")
    assert result.returncode != 0
    assert "POSTGRES_PASSWORD is empty or an example value" in result.stderr
    assert "real-redis-value" not in result.stderr
