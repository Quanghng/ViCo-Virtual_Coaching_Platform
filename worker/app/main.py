"""Media worker entrypoint: consumes media.uploaded, publishes status events.

No HTTP surface, no auth, no database — the broker and the bucket are the
worker's entire contract with the rest of the system.
"""

import asyncio
import logging
import signal
import tempfile
import time
from pathlib import Path

import aio_pika
from aio_pika.abc import AbstractExchange, AbstractIncomingMessage
from pydantic import ValidationError

from app.config import settings
from app.logging_config import asset_id_var, configure_logging
from app.contracts.events import (
    MediaEvent,
    MediaFailedEvent,
    MediaFailedPayload,
    MediaFailureReason,
    MediaProcessingEvent,
    MediaProcessingPayload,
    MediaTranscodedEvent,
    MediaUploadedEvent,
)
from app.processor import MediaProcessor, PermanentFailure, TransientFailure
from app.storage import WorkerStorage

logger = logging.getLogger("worker")

_ATTEMPT_HEADER = "x-attempt"

# The compose healthcheck reads this file's age; there is no HTTP surface to probe.
HEARTBEAT_FILE = Path(tempfile.gettempdir()) / "worker.alive"
_HEARTBEAT_SECONDS = 10


async def _heartbeat(connection) -> None:
    """Touch HEARTBEAT_FILE while the broker connection is up."""
    while True:
        if connection.connected.is_set():
            HEARTBEAT_FILE.touch()
        await asyncio.sleep(_HEARTBEAT_SECONDS)


class MediaWorker:
    def __init__(self) -> None:
        self._processor = MediaProcessor(WorkerStorage())
        self._media_exchange: AbstractExchange | None = None
        self._stopping = asyncio.Event()

    async def _publish(self, event: MediaEvent, attempt: int = 1) -> None:
        assert self._media_exchange is not None
        message = aio_pika.Message(
            body=event.model_dump_json().encode(),
            content_type="application/json",
            delivery_mode=aio_pika.DeliveryMode.PERSISTENT,
            message_id=str(event.event_id),
            correlation_id=str(event.data.asset_id),
            type=event.event_type.value,
            timestamp=event.occurred_at,
            headers={_ATTEMPT_HEADER: attempt},
        )
        await self._media_exchange.publish(
            message, routing_key=event.event_type.value
        )

    async def _on_message(self, message: AbstractIncomingMessage) -> None:
        async with message.process(requeue=False, ignore_processed=True):
            asset_id_var.set(None)  # a reused task context must not leak the last asset
            try:
                event = MediaUploadedEvent.model_validate_json(message.body)
            except ValidationError:
                logger.exception("Dead-lettering malformed media.uploaded event")
                await message.reject(requeue=False)
                return

            payload = event.data
            asset_id_var.set(str(payload.asset_id))
            attempt = int(message.headers.get(_ATTEMPT_HEADER, 1) or 1)
            logger.info(
                "Processing asset %s (attempt %s)", payload.asset_id, attempt
            )

            await self._publish(
                MediaProcessingEvent(
                    data=MediaProcessingPayload(
                        asset_id=payload.asset_id,
                        owner_id=payload.owner_id,
                        attempt=attempt,
                    )
                ),
                attempt=attempt,
            )

            started = time.monotonic()
            try:
                result = await self._processor.process(payload)
            except PermanentFailure as exc:
                logger.warning(
                    "Rejecting asset %s: %s", payload.asset_id, exc.reason.value
                )
                # media.failed (publisher-confirmed) goes out before the dead-letter.
                await self._fail(payload, exc.reason, exc.detail)
                await message.reject(requeue=False)
                return
            except TransientFailure as exc:
                await self._handle_transient(message, event, attempt, str(exc))
                return
            except Exception as exc:
                logger.exception("Unexpected failure for asset %s", payload.asset_id)
                await self._fail(
                    payload,
                    MediaFailureReason.TRANSCODE_FAILED,
                    f"Unexpected worker error: {type(exc).__name__}",
                )
                await message.reject(requeue=False)
                return

            await self._publish(MediaTranscodedEvent(data=result))
            logger.info(
                "Asset %s ready: transcode_seconds=%.1f media_seconds=%.2f",
                payload.asset_id,
                time.monotonic() - started,
                result.duration_seconds,
            )

    async def _handle_transient(
        self,
        message: AbstractIncomingMessage,
        event: MediaUploadedEvent,
        attempt: int,
        detail: str,
    ) -> None:
        payload = event.data
        if attempt >= settings.WORKER_MAX_ATTEMPTS:
            logger.error("Asset %s exhausted retries: %s", payload.asset_id, detail)
            await self._fail(
                payload, MediaFailureReason.RETRIES_EXHAUSTED, detail[:512]
            )
            await message.reject(requeue=False)
            return

        # Sleeping in a prefetch=1 consumer is the backoff; never requeue in place.
        backoff = min(2**attempt, 30)
        logger.warning(
            "Retrying asset %s in %ss: %s", payload.asset_id, backoff, detail
        )
        await asyncio.sleep(backoff)
        await self._publish(
            MediaUploadedEvent(data=payload), attempt=attempt + 1
        )
        await message.ack()

    async def _fail(
        self, payload, reason: MediaFailureReason, detail: str | None
    ) -> None:
        await self._publish(
            MediaFailedEvent(
                data=MediaFailedPayload(
                    asset_id=payload.asset_id,
                    owner_id=payload.owner_id,
                    reason=reason,
                    detail=detail,
                )
            )
        )

    async def run(self) -> None:
        connection = await aio_pika.connect_robust(settings.RABBITMQ_URL)
        async with connection:
            channel = await connection.channel()
            await channel.set_qos(prefetch_count=settings.WORKER_PREFETCH_COUNT)

            dlx = await channel.declare_exchange(
                settings.DEAD_LETTER_EXCHANGE,
                type=aio_pika.ExchangeType.TOPIC,
                durable=True,
            )
            self._media_exchange = await channel.declare_exchange(
                settings.MEDIA_EVENTS_EXCHANGE,
                type=aio_pika.ExchangeType.TOPIC,
                durable=True,
            )

            dlq = await channel.declare_queue(settings.DEAD_LETTER_QUEUE, durable=True)
            await dlq.bind(dlx, routing_key="media.#")

            queue = await channel.declare_queue(
                settings.MEDIA_TRANSCODE_QUEUE,
                durable=True,
                arguments={
                    "x-dead-letter-exchange": settings.DEAD_LETTER_EXCHANGE,
                    "x-dead-letter-routing-key": "media.rejected",
                },
            )
            await queue.bind(self._media_exchange, routing_key="media.uploaded")

            await queue.consume(self._on_message)
            heartbeat = asyncio.create_task(_heartbeat(connection))
            logger.info(
                "Media worker consuming '%s' with prefetch=%s",
                settings.MEDIA_TRANSCODE_QUEUE,
                settings.WORKER_PREFETCH_COUNT,
            )
            await self._stopping.wait()
            heartbeat.cancel()
            logger.info("Shutdown requested; draining in-flight job")

    def request_stop(self) -> None:
        self._stopping.set()


async def main() -> None:
    configure_logging(settings.LOG_LEVEL)
    worker = MediaWorker()

    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, worker.request_stop)
        except NotImplementedError:  # Windows
            signal.signal(sig, lambda *_: worker.request_stop())

    await worker.run()


if __name__ == "__main__":
    asyncio.run(main())
