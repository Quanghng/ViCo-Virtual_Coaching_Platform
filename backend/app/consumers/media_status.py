"""Consumes worker status events, updates Postgres, fans out over Redis."""

import asyncio
import logging

import aio_pika
from aio_pika.abc import AbstractIncomingMessage, AbstractQueue
from pydantic import ValidationError
from sqlalchemy.exc import InterfaceError, OperationalError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.broker import RabbitMQBroker
from app.core.config import settings
from app.core.realtime import RealtimePublisher
from app.db.session import AsyncSessionLocal
from app.models.media_asset import MediaAsset
from app.schemas.events import (
    MediaFailedEvent,
    MediaProcessingEvent,
    MediaStatusEvent,
    MediaTranscodedEvent,
    media_status_event_adapter,
)
from app.schemas.realtime import media_updated_event
from app.services import media_service, message_service

logger = logging.getLogger(__name__)

# Slows the requeue loop while the database is down.
_DB_RETRY_DELAY_SECONDS = 1.0


class MediaStatusConsumer:
    """Competing consumer: one API instance applies the write, Redis fans out."""

    def __init__(self, broker: RabbitMQBroker, realtime: RealtimePublisher) -> None:
        self._broker = broker
        self._realtime = realtime
        self._channel: aio_pika.abc.AbstractChannel | None = None
        self._queue: AbstractQueue | None = None
        self._consumer_tag: str | None = None

    async def start(self) -> None:
        self._channel = await self._broker.connection.channel()
        await self._channel.set_qos(prefetch_count=settings.MEDIA_STATUS_PREFETCH_COUNT)

        dlq = await self._channel.declare_queue(
            settings.DEAD_LETTER_QUEUE, durable=True
        )
        await dlq.bind(self._broker.dlx_exchange, routing_key="media.#")

        self._queue = await self._channel.declare_queue(
            settings.MEDIA_STATUS_QUEUE,
            durable=True,
            arguments={
                "x-dead-letter-exchange": settings.DEAD_LETTER_EXCHANGE,
                "x-dead-letter-routing-key": "media.status.dead",
            },
        )
        for routing_key in ("media.processing", "media.transcoded", "media.failed"):
            await self._queue.bind(self._broker.media_exchange, routing_key=routing_key)

        self._consumer_tag = await self._queue.consume(self._on_message)
        logger.info("Consuming media status events from '%s'", settings.MEDIA_STATUS_QUEUE)

    async def stop(self) -> None:
        if self._queue is not None and self._consumer_tag is not None:
            await self._queue.cancel(self._consumer_tag)
        if self._channel is not None and not self._channel.is_closed:
            await self._channel.close()
        logger.info("Media status consumer stopped")

    async def _on_message(self, message: AbstractIncomingMessage) -> None:
        # Unhandled errors reject without requeue, so poison messages hit the DLX.
        async with message.process(requeue=False, ignore_processed=True):
            try:
                event = media_status_event_adapter.validate_json(message.body)
            except ValidationError:
                logger.exception("Dead-lettering malformed media status event")
                await message.reject(requeue=False)
                return

            try:
                async with AsyncSessionLocal() as db:
                    asset = await self._apply(db, event)
                    chat_message = (
                        await message_service.announce_media(db, asset)
                        if asset is not None
                        else None
                    )
                    await db.commit()
            except (OperationalError, InterfaceError, OSError):
                # Lost DB connection: retry later instead of dead-lettering a
                # valid event, which would leave the asset stuck for good.
                logger.warning(
                    "DB unavailable for %s; requeueing", event.data.asset_id, exc_info=True
                )
                await asyncio.sleep(_DB_RETRY_DELAY_SECONDS)
                await message.nack(requeue=True)
                return

            if asset is None:
                logger.info(
                    "Ignored %s for asset %s (guard rejected replay)",
                    event.event_type.value,
                    event.data.asset_id,
                )
                return

            await self._realtime.publish(asset.owner_id, media_updated_event(asset))
            if chat_message is not None:
                await message_service.notify(self._realtime, chat_message)

    async def _apply(
        self, db: AsyncSession, event: MediaStatusEvent
    ) -> MediaAsset | None:
        if isinstance(event, MediaProcessingEvent):
            return await media_service.mark_transcoding(db, asset_id=event.data.asset_id)
        if isinstance(event, MediaTranscodedEvent):
            return await media_service.mark_ready(
                db,
                asset_id=event.data.asset_id,
                playback_key=event.data.playback_key,
                thumbnail_key=event.data.thumbnail_key,
                duration_seconds=event.data.duration_seconds,
            )
        if isinstance(event, MediaFailedEvent):
            return await media_service.mark_failed(
                db,
                asset_id=event.data.asset_id,
                reason=event.data.reason,
                detail=event.data.detail,
            )
        return None
