import asyncio
import uuid
from contextlib import asynccontextmanager
from unittest.mock import AsyncMock

import pytest
from app.contracts.events import (
    MediaEventType,
    MediaFailureReason,
    MediaUploadedEvent,
    MediaUploadedPayload,
)
from app.processor import PermanentFailure, TransientFailure

from app import main as main_module
from app.main import MediaWorker


class FakeMessage:
    """Mirrors aio-pika's process(ignore_processed=True): ack unless already settled."""

    def __init__(self, body: bytes, attempt: int = 1) -> None:
        self.body = body
        self.headers = {"x-attempt": attempt}
        self.outcome: str | None = None

    async def ack(self) -> None:
        self.outcome = "ack"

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


def uploaded_body() -> bytes:
    owner, asset = uuid.uuid4(), uuid.uuid4()
    return MediaUploadedEvent(
        data=MediaUploadedPayload(
            asset_id=asset,
            owner_id=owner,
            storage_key=f"media/{owner}/{asset}/source.mp4",
            mime_type="video/mp4",
        )
    ).model_dump_json().encode()


@pytest.fixture
def worker(monkeypatch):
    monkeypatch.setattr(main_module, "WorkerStorage", lambda: AsyncMock())
    monkeypatch.setattr(main_module.asyncio, "sleep", AsyncMock())
    instance = MediaWorker()
    instance._media_exchange = AsyncMock()
    instance._processor = AsyncMock()
    return instance


def published_types(worker):
    return [call.kwargs["routing_key"] for call in worker._media_exchange.publish.await_args_list]


def test_permanent_failure_is_reported_and_acked(worker):
    worker._processor.process.side_effect = PermanentFailure(
        MediaFailureReason.DURATION_EXCEEDED, "Too long"
    )
    message = FakeMessage(uploaded_body())
    asyncio.run(worker._on_message(message))
    assert published_types(worker) == [MediaEventType.PROCESSING.value, MediaEventType.FAILED.value]
    assert message.outcome == "ack"  # not dead-lettered: media.failed already reports it


def test_transient_failure_is_republished_with_next_attempt(worker):
    worker._processor.process.side_effect = TransientFailure("download failed")
    message = FakeMessage(uploaded_body(), attempt=1)
    asyncio.run(worker._on_message(message))
    assert published_types(worker)[-1] == MediaEventType.UPLOADED.value
    retry = worker._media_exchange.publish.await_args.args[0]
    assert retry.headers["x-attempt"] == 2
    assert message.outcome == "ack"


def test_last_transient_attempt_fails_for_good(worker):
    worker._processor.process.side_effect = TransientFailure("download failed")
    message = FakeMessage(uploaded_body(), attempt=main_module.settings.WORKER_MAX_ATTEMPTS)
    asyncio.run(worker._on_message(message))
    assert published_types(worker)[-1] == MediaEventType.FAILED.value
    assert message.outcome == "ack"
