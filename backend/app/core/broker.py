import logging

import aio_pika
from aio_pika.abc import (
    AbstractChannel,
    AbstractExchange,
    AbstractRobustConnection,
)

from app.core.config import settings
from app.schemas.events import (
    MediaFailedEvent,
    MediaProcessingEvent,
    MediaTranscodedEvent,
    MediaUploadedEvent,
)

logger = logging.getLogger(__name__)

MediaEvent = (
    MediaUploadedEvent | MediaProcessingEvent | MediaTranscodedEvent | MediaFailedEvent
)


class RabbitMQBroker:
    """Owns the robust RabbitMQ connection and the core topology."""

    connection: AbstractRobustConnection
    channel: AbstractChannel
    media_exchange: AbstractExchange
    dlx_exchange: AbstractExchange

    async def connect(self) -> None:
        """Open a robust connection and assert the durable exchanges."""
        self.connection = await aio_pika.connect_robust(settings.RABBITMQ_URL)
        self.channel = await self.connection.channel()

        # Dead-letter exchange is declared first so producers can route to it.
        self.dlx_exchange = await self.channel.declare_exchange(
            settings.DEAD_LETTER_EXCHANGE,
            type=aio_pika.ExchangeType.TOPIC,
            durable=True,
        )
        self.media_exchange = await self.channel.declare_exchange(
            settings.MEDIA_EVENTS_EXCHANGE,
            type=aio_pika.ExchangeType.TOPIC,
            durable=True,
        )
        logger.info(
            "RabbitMQ connected; asserted exchanges '%s' and '%s'",
            settings.MEDIA_EVENTS_EXCHANGE,
            settings.DEAD_LETTER_EXCHANGE,
        )

    async def publish_media_event(self, event: MediaEvent) -> None:
        """Publish a durable media lifecycle event keyed by its event type."""
        message = aio_pika.Message(
            body=event.model_dump_json().encode(),
            content_type="application/json",
            delivery_mode=aio_pika.DeliveryMode.PERSISTENT,
            message_id=str(event.event_id),
            correlation_id=str(event.data.asset_id),
            type=event.event_type.value,
            timestamp=event.occurred_at,
        )
        await self.media_exchange.publish(message, routing_key=event.event_type.value)
        logger.info(
            "Published %s for asset %s", event.event_type.value, event.data.asset_id
        )

    async def close(self) -> None:
        """Close the connection if it is open."""
        if getattr(self, "connection", None) is not None and not self.connection.is_closed:
            await self.connection.close()
            logger.info("RabbitMQ connection closed")
