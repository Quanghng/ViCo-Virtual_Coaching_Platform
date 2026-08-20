import logging

import aio_pika
from aio_pika.abc import (
    AbstractChannel,
    AbstractExchange,
    AbstractRobustConnection,
)

from app.core.config import settings

logger = logging.getLogger(__name__)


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

    async def close(self) -> None:
        """Close the connection if it is open."""
        if getattr(self, "connection", None) is not None and not self.connection.is_closed:
            await self.connection.close()
            logger.info("RabbitMQ connection closed")
