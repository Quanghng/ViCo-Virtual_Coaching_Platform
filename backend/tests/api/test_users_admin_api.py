import uuid
from unittest.mock import AsyncMock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.routers.users import router
from app.core.security import create_access_token
from app.db.session import get_db
from app.models.user import User, UserRole


def make_user(role):
    return User(
        id=uuid.uuid4(),
        email=f"{role.value.lower()}@example.com",
        full_name=None,
        role=role,
        is_active=True,
    )


@pytest.fixture
def users_api():
    db = AsyncMock(spec=AsyncSession)

    async def override_db():
        yield db

    app = FastAPI()
    app.include_router(router, prefix="/api/v1")
    app.dependency_overrides[get_db] = override_db
    with TestClient(app) as client:
        yield client, db


def headers_for(user):
    token = create_access_token(subject=str(user.id), role=user.role.value)
    return {"Authorization": f"Bearer {token}"}


def test_list_users_is_admin_only(users_api):
    client, db = users_api
    admin, client_user = make_user(UserRole.ADMIN), make_user(UserRole.CLIENT)

    assert client.get("/api/v1/users").status_code == 401

    for role in (UserRole.CLIENT, UserRole.TRAINER):
        db.scalar.return_value = make_user(role)
        user = db.scalar.return_value
        assert client.get("/api/v1/users", headers=headers_for(user)).status_code == 403

    db.scalar.return_value = admin
    db.scalars.return_value = [admin, client_user]
    response = client.get("/api/v1/users", headers=headers_for(admin))
    assert response.status_code == 200
    assert [u["role"] for u in response.json()] == ["ADMIN", "CLIENT"]
    assert "hashed_password" not in response.text
