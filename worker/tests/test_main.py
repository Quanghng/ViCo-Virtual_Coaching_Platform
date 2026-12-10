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


DEAD_LETTERED = "reject(requeue=False)"


def test_malformed_payload_is_dead_lettered(worker):
    message = FakeMessage(b'{"event_type": "media.uploaded", "data": "garbage"}')
    asyncio.run(worker._on_message(message))
    assert message.outcome == DEAD_LETTERED
    worker._processor.process.assert_not_awaited()
    worker._media_exchange.publish.assert_not_awaited()


def test_permanent_failure_reports_failed_then_dead_letters(worker):
    worker._processor.process.side_effect = PermanentFailure(
        MediaFailureReason.DURATION_EXCEEDED, "Too long"
    )
    message = FakeMessage(uploaded_body())
    settled_after = []
    original_reject = message.reject

    async def reject(requeue):
        settled_after.extend(published_types(worker))
        await original_reject(requeue)

    message.reject = reject
    asyncio.run(worker._on_message(message))
    assert published_types(worker) == [MediaEventType.PROCESSING.value, MediaEventType.FAILED.value]
    # media.failed was already published when the message was dead-lettered.
    assert settled_after[-1] == MediaEventType.FAILED.value
    assert message.outcome == DEAD_LETTERED


def test_unexpected_error_reports_failed_then_dead_letters(worker):
    worker._processor.process.side_effect = RuntimeError("boom")
    message = FakeMessage(uploaded_body())
    asyncio.run(worker._on_message(message))
    assert published_types(worker)[-1] == MediaEventType.FAILED.value
    assert message.outcome == DEAD_LETTERED


def test_transient_failure_is_republished_with_next_attempt(worker):
    worker._processor.process.side_effect = TransientFailure("download failed")
    message = FakeMessage(uploaded_body(), attempt=1)
    asyncio.run(worker._on_message(message))
    assert published_types(worker)[-1] == MediaEventType.UPLOADED.value
    assert MediaEventType.FAILED.value not in published_types(worker)
    retry = worker._media_exchange.publish.await_args.args[0]
    assert retry.headers["x-attempt"] == 2
    main_module.asyncio.sleep.assert_awaited_once_with(2)  # backoff 2**attempt
    assert message.outcome == "ack"  # not dead-lettered on the first failure


def test_transient_backoff_grows_with_attempt(worker):
    worker._processor.process.side_effect = TransientFailure("download failed")
    asyncio.run(worker._on_message(FakeMessage(uploaded_body(), attempt=2)))
    asyncio.run(worker._on_message(FakeMessage(uploaded_body(), attempt=10**3)))
    # attempt 1000 is past WORKER_MAX_ATTEMPTS: no sleep, straight to failed.
    assert [c.args[0] for c in main_module.asyncio.sleep.await_args_list] == [4]


def test_last_transient_attempt_fails_then_dead_letters(worker):
    worker._processor.process.side_effect = TransientFailure("download failed")
    message = FakeMessage(uploaded_body(), attempt=main_module.settings.WORKER_MAX_ATTEMPTS)
    asyncio.run(worker._on_message(message))
    assert published_types(worker)[-1] == MediaEventType.FAILED.value
    assert message.outcome == DEAD_LETTERED
