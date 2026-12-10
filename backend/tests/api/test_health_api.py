import asyncio
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi.testclient import TestClient

from app import main
from app.api.deps import get_rabbitmq, get_realtime


@pytest.fixture
def probes(monkeypatch):
    postgres = AsyncMock()
    monkeypatch.setattr(main, "_ping_postgres", postgres)
    realtime = MagicMock()
    realtime.client.ping = AsyncMock(return_value=True)
    broker = MagicMock()
    broker.connection.connected = asyncio.Event()
    broker.connection.connected.set()
    main.app.dependency_overrides[get_realtime] = lambda: realtime
    main.app.dependency_overrides[get_rabbitmq] = lambda: broker
    # No `with`: the lifespan (real Postgres/Redis/RabbitMQ) must not start.
    yield TestClient(main.app), postgres, realtime, broker
    main.app.dependency_overrides.clear()


def test_liveness_needs_no_dependencies():
    assert TestClient(main.app).get("/health").json() == {"status": "ok"}


def test_ready_when_all_dependencies_answer(probes):
    client, *_ = probes
    response = client.get("/health/ready")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


@pytest.mark.parametrize("down", ["postgres", "redis", "rabbitmq"])
def test_not_ready_when_a_dependency_is_down(probes, monkeypatch, down):
    client, postgres, realtime, broker = probes
    secret = "redis://:hunter2@internal-host:6379"
    if down == "postgres":
        postgres.side_effect = OSError(secret)
    elif down == "redis":
        realtime.client.ping.side_effect = ConnectionError(secret)
    else:
        # A reconnecting robust connection never sets the event: the timeout fires.
        broker.connection.connected.clear()
        monkeypatch.setattr(main, "_READY_TIMEOUT_SECONDS", 0.05)

    response = client.get("/health/ready")

    assert response.status_code == 503
    assert response.json() == {"status": "unavailable"}
    assert "hunter2" not in response.text and "internal-host" not in response.text


def test_response_carries_request_id():
    from fastapi.testclient import TestClient

    from app.main import app

    client = TestClient(app)  # no lifespan: /health touches no dependency
    assert client.get("/health", headers={"x-request-id": "abc"}).headers["x-request-id"] == "abc"
    assert len(client.get("/health").headers["x-request-id"]) == 32
