import uuid
from unittest.mock import AsyncMock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_redis
from app.api.v1.routers.auth import router
from app.db.session import get_db


@pytest.fixture
def registration_client(fake_redis):
    db = AsyncMock(spec=AsyncSession)
    db.scalar.return_value = None

    async def refresh_user(user):
        user.id = uuid.uuid4()
        user.is_active = True

    db.refresh.side_effect = refresh_user

    async def override_get_db():
        yield db

    app = FastAPI()
    app.include_router(router, prefix="/api/v1")
    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_redis] = lambda: fake_redis
    with TestClient(app) as client:
        yield client, db


@pytest.mark.parametrize("role", ["ADMIN", "admin", "SUPERUSER", None])
def test_public_registration_rejects_disallowed_roles(registration_client, role):
    client, db = registration_client

    response = client.post(
        "/api/v1/auth/register",
        json={"email": "new@example.com", "password": "test-password", "full_name": "New", "role": role},
    )

    assert response.status_code == 422
    assert any(error["loc"] == ["body", "role"] for error in response.json()["detail"])
    db.scalar.assert_not_awaited()
    db.add.assert_not_called()
    db.flush.assert_not_awaited()


@pytest.mark.parametrize(
    ("role_fields", "expected_role"),
    [({}, "CLIENT"), ({"role": "CLIENT"}, "CLIENT"), ({"role": "TRAINER"}, "TRAINER")],
)
def test_public_registration_preserves_allowed_roles(
    registration_client, role_fields, expected_role
):
    client, db = registration_client

    response = client.post(
        "/api/v1/auth/register",
        json={
            "email": "new@example.com",
            "password": "test-password",
            "full_name": " New User ",
            **role_fields,
        },
    )

    assert response.status_code == 201
    assert response.json()["role"] == expected_role
    assert response.json()["full_name"] == "New User"
    assert "hashed_password" not in response.json()
    db.add.assert_called_once()
    assert db.add.call_args.args[0].role.value == expected_role
    db.flush.assert_awaited_once()


@pytest.mark.parametrize("name", [{}, {"full_name": None}, {"full_name": "  "}])
def test_registration_requires_a_name(registration_client, name):
    client, db = registration_client

    response = client.post(
        "/api/v1/auth/register",
        json={"email": "new@example.com", "password": "test-password", **name},
    )

    assert response.status_code == 422
    assert [e["loc"] for e in response.json()["detail"]] == [["body", "full_name"]]
    db.add.assert_not_called()


def test_registration_openapi_excludes_admin(registration_client):
    client, _ = registration_client

    schemas = client.get("/openapi.json").json()["components"]["schemas"]

    assert schemas["UserCreate"]["properties"]["role"]["enum"] == ["CLIENT", "TRAINER"]
    assert "ADMIN" in schemas["UserRole"]["enum"]
