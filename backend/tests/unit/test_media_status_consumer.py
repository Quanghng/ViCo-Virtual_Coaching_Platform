import asyncio
import uuid
from contextlib import asynccontextmanager
from unittest.mock import AsyncMock

import pytest
from sqlalchemy.exc import OperationalError

from app.consumers import media_status
from app.consumers.media_status import MediaStatusConsumer
from app.schemas.events import MediaProcessingEvent, MediaProcessingPayload


class FakeMessage:
    """Mirrors aio-pika's process(): ack on success, reject on error, unless settled."""

    def __init__(self, body: bytes) -> None:
        self.body = body
        self.outcome: str | None = None

    async def nack(self, requeue: bool) -> None:
        self.outcome = f"nack(requeue={requeue})"

    async def reject(self, requeue: bool) -> None:
        self.outcome = f"reject(requeue={requeue})"

    @asynccontextmanager
    async def process(self, requeue: bool, ignore_processed: bool = False):
        try:
            yield
        except Exception:
            self.outcome = self.outcome or f"reject(requeue={requeue})"
            raise
        else:
            self.outcome = self.outcome or "ack"


def event_body() -> bytes:
    return MediaProcessingEvent(
        data=MediaProcessingPayload(asset_id=uuid.uuid4(), owner_id=uuid.uuid4())
    ).model_dump_json().encode()


def test_db_outage_requeues_instead_of_dead_lettering(monkeypatch):
    class DownSession:
        async def __aenter__(self):
            raise OperationalError("SELECT 1", {}, ConnectionResetError())

        async def __aexit__(self, *exc):
            return False

    monkeypatch.setattr(media_status, "AsyncSessionLocal", DownSession)
    monkeypatch.setattr(media_status, "_DB_RETRY_DELAY_SECONDS", 0)
    realtime = AsyncMock()
    message = FakeMessage(event_body())

    asyncio.run(MediaStatusConsumer(AsyncMock(), realtime)._on_message(message))

    assert message.outcome == "nack(requeue=True)"
    realtime.publish.assert_not_awaited()


def test_poison_message_is_dead_lettered():
    for body in (b"{not json", b'{"event_type": "media.failed", "data": {}}'):
        message = FakeMessage(body)
        asyncio.run(MediaStatusConsumer(AsyncMock(), AsyncMock())._on_message(message))
        assert message.outcome == "reject(requeue=False)"


def test_unhandled_apply_error_is_dead_lettered(monkeypatch):
    class BrokenSession:
        async def __aenter__(self):
            raise ValueError("bug in apply")

        async def __aexit__(self, *exc):
            return False

    monkeypatch.setattr(media_status, "AsyncSessionLocal", BrokenSession)
    message = FakeMessage(event_body())
    with pytest.raises(ValueError):
        asyncio.run(MediaStatusConsumer(AsyncMock(), AsyncMock())._on_message(message))
    assert message.outcome == "reject(requeue=False)"
