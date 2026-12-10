"""Authorization-boundary sweep over the real app's routes (mocked DB, no lifespan)."""

import uuid
from unittest.mock import AsyncMock

import pytest
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import create_access_token
from app.db.session import get_db
from app.main import app
from app.models.user import User, UserRole

# Reachable without a bearer token by design (credentials, webhook token, SSE ticket).
PUBLIC = {
    ("POST", "/api/v1/auth/register"),
    ("POST", "/api/v1/auth/login"),
    ("POST", "/api/v1/webhooks/storage"),
    ("GET", "/api/v1/realtime/stream"),
    ("GET", "/health"),
}


def make_user(role):
    return User(id=uuid.uuid4(), email=f"{role.value}@example.com", role=role, is_active=True)


def headers_for(user):
    token = create_access_token(subject=str(user.id), role=user.role.value)
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def api():
    db = AsyncMock(spec=AsyncSession)

    async def override_db():
        yield db

    app.dependency_overrides[get_db] = override_db
    # No `with`: skips lifespan, so no broker/storage/redis is needed (401/403 happen first).
    yield TestClient(app), db
    app.dependency_overrides.pop(get_db, None)


def _routes():
    for route in app.routes:
        if isinstance(route, APIRoute):
            for method in route.methods - {"HEAD", "OPTIONS"}:
                yield method, route.path


def _fill(path):
    return path.replace("{asset_id}", str(uuid.uuid4())).replace("{segment}", "x.ts") \
        .replace("{submission_id}", str(uuid.uuid4())) \
        .replace("{conversation_id}", str(uuid.uuid4()))


@pytest.mark.parametrize(("method", "path"), sorted(set(_routes()) - PUBLIC))
def test_protected_routes_reject_anonymous_and_garbage_tokens(api, method, path):
    client, _ = api
    url = _fill(path)
    # Segment redirects authenticate with a ticket query param, not a bearer token.
    assert client.request(method, url).status_code in (401, 403, 422)
    bad = client.request(method, url, headers={"Authorization": "Bearer not-a-jwt"})
    assert bad.status_code == 401


@pytest.mark.parametrize(
    ("method", "path", "denied"),
    [
        ("GET", "/api/v1/users", (UserRole.CLIENT, UserRole.TRAINER)),
        ("GET", "/api/v1/users/trainer-area", (UserRole.CLIENT,)),
        ("POST", "/api/v1/submissions", (UserRole.TRAINER, UserRole.ADMIN)),
        ("POST", "/api/v1/media/request-upload", (UserRole.TRAINER,)),
    ],
)
def test_role_gates_return_403(api, method, path, denied):
    client, db = api
    for role in denied:
        user = make_user(role)
        db.scalar.return_value = user
        response = client.request(method, path, headers=headers_for(user), json={})
        assert response.status_code == 403, (method, path, role)


def test_inactive_user_is_rejected(api):
    client, db = api
    user = make_user(UserRole.CLIENT)
    user.is_active = False
    db.scalar.return_value = user
    assert client.get("/api/v1/users/me", headers=headers_for(user)).status_code == 403
