"""Redis-backed realtime fan-out.

RabbitMQ delivers a status event to exactly one API instance; Redis Pub/Sub
then fans it out to every instance holding an SSE connection for that user.
"""

import logging
import secrets
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

import redis.asyncio as redis
from redis.asyncio.client import PubSub

from app.core.config import settings
from app.schemas.realtime import ClientEvent

logger = logging.getLogger(__name__)

_TICKET_PREFIX = "rt:ticket:"


def user_channel(user_id: uuid.UUID) -> str:
    return f"rt:user:{user_id}"


class RealtimePublisher:
    """Owns the Redis connection pool used for pub/sub and stream tickets."""

    def __init__(self) -> None:
        self._redis: redis.Redis | None = None

    async def connect(self) -> None:
        # shortcut: one Redis connection per open SSE stream (no pool cap, a cap
        # fails every stream past it); move to one shared subscriber per process
        # when streams per instance reach the thousands.
        self._redis = redis.from_url(
            settings.REDIS_URL,
            decode_responses=True,
            health_check_interval=30,
        )
        await self._redis.ping()
        logger.info("Redis connected at %s:%s", settings.REDIS_HOST, settings.REDIS_PORT)

    async def close(self) -> None:
        if self._redis is not None:
            await self._redis.aclose()
            self._redis = None
            logger.info("Redis connection closed")

    @property
    def client(self) -> redis.Redis:
        if self._redis is None:
            raise RuntimeError("Redis client is not connected")
        return self._redis

    async def publish(self, user_id: uuid.UUID, event: ClientEvent) -> None:
        """Best effort: a lost UI notification must never block the pipeline."""
        try:
            await self.client.publish(user_channel(user_id), event.model_dump_json())
        except (redis.RedisError, OSError):
            logger.warning("Realtime publish failed for user %s", user_id, exc_info=True)

    @asynccontextmanager
    async def subscribe(self, user_id: uuid.UUID) -> AsyncIterator[PubSub]:
        pubsub = self.client.pubsub(ignore_subscribe_messages=True)
        channel = user_channel(user_id)
        await pubsub.subscribe(channel)
        try:
            yield pubsub
        finally:
            try:
                await pubsub.unsubscribe(channel)
            finally:
                await pubsub.aclose()

    async def issue_ticket(self, user_id: uuid.UUID) -> str:
        """Mint a single-use stream credential; EventSource cannot send headers."""
        ticket = secrets.token_urlsafe(32)
        await self.client.setex(
            f"{_TICKET_PREFIX}{ticket}",
            settings.REALTIME_TICKET_TTL_SECONDS,
            str(user_id),
        )
        return ticket

    async def redeem_ticket(self, ticket: str) -> uuid.UUID | None:
        raw = await self.client.getdel(f"{_TICKET_PREFIX}{ticket}")
        if raw is None:
            return None
        try:
            return uuid.UUID(raw)
        except ValueError:
            return None
