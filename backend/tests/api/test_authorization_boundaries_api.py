"""Authorization-boundary sweep over the real app's routes (mocked DB, no lifespan)."""

import uuid
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_realtime, get_storage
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
    # Orchestrator probe; answers only ok/unavailable (see test_health_api.py).
    ("GET", "/health/ready"),
    # Authenticated by a playback ticket; see test_segment_redirect_requires_valid_ticket.
    ("GET", "/api/v1/media/{asset_id}/play/segments/{segment}"),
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

    storage = AsyncMock()
    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_storage] = lambda: storage
    app.dependency_overrides[get_realtime] = lambda: AsyncMock()
    # No `with`: skips lifespan, so no broker/storage/redis is needed (401/403 happen first).
    yield TestClient(app), db
    app.dependency_overrides.clear()


def _routes():
    # OpenAPI, not app.routes: FastAPI 0.141 nests included routers in private types.
    for path, methods in app.openapi()["paths"].items():
        for method in methods:
            yield method.upper(), path


def _fill(path):
    return path.replace("{asset_id}", str(uuid.uuid4())).replace("{segment}", "x.ts") \
        .replace("{submission_id}", str(uuid.uuid4())) \
        .replace("{conversation_id}", str(uuid.uuid4())) \
        .replace("{coach_id}", str(uuid.uuid4())) \
        .replace("{person_id}", str(uuid.uuid4())) \
        .replace("{comment_id}", str(uuid.uuid4())) \
        .replace("{author_id}", str(uuid.uuid4()))


ROUTES = sorted(set(_routes()) - PUBLIC)


def test_sweep_sees_every_router():
    assert len(ROUTES) >= 13
    assert ("GET", "/api/v1/conversations/{conversation_id}/messages") in ROUTES


@pytest.mark.parametrize(("method", "path"), ROUTES)
def test_protected_routes_reject_anonymous_and_garbage_tokens(api, method, path):
    client, _ = api
    url = _fill(path)
    assert client.request(method, url).status_code == 401
    bad = client.request(method, url, headers={"Authorization": "Bearer not-a-jwt"})
    assert bad.status_code == 401


@pytest.mark.parametrize(
    ("method", "path", "denied"),
    [
        ("GET", "/api/v1/users", (UserRole.MEMBER, UserRole.COACH)),
        ("GET", "/api/v1/users/coach-area", (UserRole.MEMBER,)),
        ("POST", "/api/v1/coaches/{coach_id}/approve", (UserRole.MEMBER, UserRole.COACH)),
        ("POST", "/api/v1/coaches/{coach_id}/verify", (UserRole.MEMBER, UserRole.COACH)),
        ("DELETE", "/api/v1/coaches/{coach_id}/verify", (UserRole.MEMBER, UserRole.COACH)),
        ("GET", "/api/v1/coaches/me", (UserRole.MEMBER, UserRole.ADMIN)),
        ("PUT", "/api/v1/coaches/me", (UserRole.MEMBER, UserRole.ADMIN)),
        ("POST", "/api/v1/submissions", (UserRole.COACH, UserRole.ADMIN)),
        ("POST", "/api/v1/media/request-upload", (UserRole.COACH,)),
        ("PATCH", "/api/v1/submissions/{submission_id}", (UserRole.COACH, UserRole.ADMIN)),
        ("POST", "/api/v1/feed/{submission_id}/claim", (UserRole.MEMBER, UserRole.ADMIN)),
        ("DELETE", "/api/v1/feed/{submission_id}/claim", (UserRole.MEMBER, UserRole.ADMIN)),
    ],
)
def test_role_gates_return_403(api, method, path, denied):
    client, db = api
    for role in denied:
        user = make_user(role)
        db.scalar.return_value = user
        response = client.request(method, _fill(path), headers=headers_for(user), json={})
        assert response.status_code == 403, (method, path, role)


def test_inactive_user_is_rejected(api):
    client, db = api
    user = make_user(UserRole.MEMBER)
    user.is_active = False
    db.scalar.return_value = user
    assert client.get("/api/v1/users/me", headers=headers_for(user)).status_code == 403


def test_segment_redirect_requires_valid_ticket(api):
    client, _ = api
    url = f"/api/v1/media/{uuid.uuid4()}/play/segments/seg_000.ts"
    user = make_user(UserRole.ADMIN)
    # A bearer token alone never grants a segment; only a playback ticket does.
    assert client.get(url, headers=headers_for(user), follow_redirects=False).status_code == 422
    response = client.get(f"{url}?ticket=forged", follow_redirects=False)
    assert response.status_code == 401
    assert "location" not in response.headers
